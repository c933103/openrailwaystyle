// Native Chromium WebGL + HTTPS worker regression; no external requests.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createServer} from 'node:https';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {connect} from 'node:net';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createPreviewServer} from './serve.mjs';

const root=new URL('../styles/',import.meta.url);
const html=(await readFile(new URL('index.html',root),'utf8'));
const version=html.match(/src="app\.mjs\?v=([\w.-]+)"/)[1];
const style=JSON.parse(await readFile(new URL('world.style.json',root),'utf8'));
style.layers=[...style.layers.map(layer=>['terrain-contours','terrain-contour-labels'].includes(layer.id)?layer:({...layer,metadata:{...layer.metadata,'atlas:semantics-version':1,'atlas:views':['fixture-off']}})),
  {id:'offline-fixture-background',type:'background',paint:{'background-color':'#102a35'}}];
const certDir=await mkdtemp(join(tmpdir(),'atlas-local-tls-'));
const key=join(certDir,'key.pem'),cert=join(certDir,'cert.pem');
const assetPattern=/\/vendor\/maplibre-gl-[\w.-]+\.(?:js|css)$/;
const preview=createPreviewServer().listeners('request')[0];
const requests=[], failures=[], pageErrors=[];
let browser,server;
try {
  execFileSync('openssl',['req','-x509','-nodes','-days','1','-newkey','rsa:2048','-keyout',key,'-out',cert,
    '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost'],{stdio:'ignore'});
  server=createServer({key:await readFile(key),cert:await readFile(cert)},(req,res)=>{
    const path=new URL(req.url,'https://127.0.0.1').pathname;
    requests.push(path);
    res.setHeader('cache-control','no-store');
    if(path==='/'||path==='/index.html') {res.writeHead(200,{'content-type':'text/html'}).end(html);return;}
    if(path==='/world.style.json') {res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(style));return;}
    preview(req,res);
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  const origin='https://127.0.0.1:'+server.address().port;
  const pub=execFileSync('openssl',['x509','-in',cert,'-pubkey','-noout']); const der=execFileSync('openssl',['pkey','-pubin','-outform','DER'],{input:pub}); const pin=execFileSync('openssl',['dgst','-sha256','-binary'],{input:der}).toString('base64');
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH,args:['--ignore-certificate-errors-spki-list='+pin,'--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:850,height:560}});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
  await context.addInitScript(()=>{
    const native=HTMLCanvasElement.prototype.getContext;
    window.glAttempts=0;
    HTMLCanvasElement.prototype.getContext=function(kind,...args){
      if(kind.startsWith('webgl'))window.glAttempts++;
      return native.call(this,kind,...args);
    };
  });
  let page=await context.newPage();
  page.on('pageerror',error=>{pageErrors.push(error.message);console.error(error.message);});
  page.on('requestfailed',request=>{const url=new URL(request.url());failures.push({path:url.pathname,error:request.failure()?.errorText});});
  await page.goto(origin+'?relief=0#11/0.12/0.12');
  let canvas=page.locator('canvas.maplibregl-canvas');
  await canvas.waitFor({timeout:10000}).catch(async error=>{console.error(await page.locator('#map-status').textContent(),requests.slice(-20));throw error;});
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),null,{timeout:15000}).catch(async error=>{
    console.error('Worker state:',await page.evaluate(async()=>({secure:isSecureContext,
      registrations:(await navigator.serviceWorker.getRegistrations()).map(r=>[r.installing?.state,r.waiting?.state,r.active?.state]),
      caches:await caches.keys()})),requests.slice(-20));
    throw error;
  });
  assert.equal(await page.evaluate(()=>localStorage.getItem('atlas_disable_webgl')),null);
  assert.ok(await page.evaluate(()=>window.glAttempts)>0);
  await page.waitForFunction(async()=>{for(const n of await caches.keys()){
    if(n.startsWith('atlas-shell-')){const c=await caches.open(n);if(await c.match(new URL('vendor/maplibre-gl-5.24.0-atlas.14.js',location.href))&&await c.match(new URL('vendor/maplibre-gl-5.24.0.css',location.href)))return true;}}return false;},null,{timeout:20000});
  const cached=await page.evaluate(async()=>{
    const keys=new Set();
    for(const name of await caches.keys()){
      if(name.startsWith('atlas-shell-'))for(const r of await (await caches.open(name)).keys())
        keys.add(new URL(r.url).pathname+new URL(r.url).search);
    }
    return [...keys];
  });
  for(const path of ['app.mjs','vendor/flat-browser.js','vendor/flat-controls.css','world.style.json','vendor/pmtiles-4.2.1.js','vendor/maplibre-contour.js','vendor/dem-worker.js'])
    assert.ok(cached.includes('/'+path+'?v='+version),path+' has its exact version in Cache Storage');
  assert.ok(cached.some(path=>assetPattern.test(path.split('?')[0])));
  assert.ok(requests.some(path=>assetPattern.test(path)),'real WebGL libraries requested');
  const workerBefore=await page.evaluate(async()=>{
    const registration=await navigator.serviceWorker.getRegistration();
    const shell=await caches.match(new URL('./',location.href));
    return {controlled:Boolean(navigator.serviceWorker.controller),active:registration?.active?.state,
      cachedPageVersion:shell?(await shell.text()).match(/src="app\.mjs\?v=([\w.-]+)"/)?.[1]:null};
  });
  const before=requests.length;
  // Turn off the origin itself. Firefox's DevTools offline emulation can
  // also deny top-level navigation before the Service Worker sees it.
  const listening=server, port=listening.address().port;
  await new Promise((done,fail)=>{
    listening.close(error=>error?fail(error):done());listening.closeAllConnections();
  });
  server=null;
  await assert.rejects(new Promise((resolve,reject)=>{
    const socket=connect(port,'127.0.0.1');
    socket.once('connect',()=>{socket.destroy();resolve();});
    socket.once('error',reject);
  }),{code:'ECONNREFUSED'},'verify the origin cannot be reached');
  try{
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('canvas.maplibregl-canvas').waitFor();
  }catch(error){
    const after=await page.evaluate(()=>({
      localOrigin:location.origin===new URL(document.baseURI).origin&&isSecureContext,
      controller:Boolean(navigator.serviceWorker?.controller), ready:document.readyState,
      rendererStatus:document.getElementById('map-status')?.textContent?.trim(),
      appStarted:document.body?.dataset.appStarted??null,
      appScript:document.querySelector('script[type=module][src]')?.getAttribute('src')??null,
    })).catch(()=>null);
    console.error('Offline WebGL diagnostic',JSON.stringify({workerBefore,after,
      pageErrors:pageErrors.slice(-8),failed:failures.slice(-20),fixtureRequests:requests.slice(-16)}));
    throw error; // Retain the original mandatory offline acceptance failure.
  }
  assert.ok(await page.evaluate(()=>window.glAttempts)>0);
  await page.close();
  page=await context.newPage();
  await page.goto(origin+'?relief=0#11/0.12/0.12');
  canvas=page.locator('canvas.maplibregl-canvas');
  await canvas.waitFor();
  assert.ok(await page.evaluate(()=>window.glAttempts)>0);
  assert.equal(await page.evaluate(()=>Boolean(navigator.serviceWorker.controller)),true);
  assert.equal(await page.locator('canvas.atlas-flat-preview').count(),0);
  const screenshot=await canvas.screenshot();
  const painted=await page.evaluate(async raw=>{
    const bytes=Uint8Array.from(atob(raw),x=>x.charCodeAt(0));const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
    const ctx=document.createElement('canvas').getContext('2d');ctx.canvas.width=bitmap.width;ctx.canvas.height=bitmap.height;ctx.drawImage(bitmap,0,0);bitmap.close();
    const {width,height}=ctx.canvas,data=ctx.getImageData(0,0,width,height).data;
    let backgroundPixels=0;for(let i=0;i<data.length;i+=4)if(data[i]===16&&data[i+1]===42&&data[i+2]===53)backgroundPixels++;
    return {backgroundPixels,width,height};
  },screenshot.toString('base64'));
  assert.ok(painted.backgroundPixels>1000,'WebGL actually painted background');
  console.log('Actual WebGL screenshot',JSON.stringify({...painted,sha256:createHash('sha256').update(screenshot).digest('hex')}));
  const expectedContour=await readFile(new URL('vendor/maplibre-contour.js',root));
  const offlineRelief=await page.evaluate(async v=>{const u=new URL('vendor/maplibre-contour.js?v='+v,location.href);const r=await fetch(u);const bytes=await r.arrayBuffer();const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));return {ok:r.ok,bytes:bytes.byteLength,sha256:[...hash].map(x=>x.toString(16).padStart(2,'0')).join(''),controlled:Boolean(navigator.serviceWorker.controller)};},version);
  assert.deepEqual(offlineRelief,{ok:true,bytes:expectedContour.length,sha256:createHash('sha256').update(expectedContour).digest('hex'),controlled:true});
  console.log('Exact optional contour library survives origin loss',JSON.stringify(offlineRelief));
  if(!(await page.locator('#settings-open').isVisible()))await page.locator('#controls-open').click();
  await page.locator('#settings-open').click();
  assert.equal(await page.locator('#disable-webgl').isChecked(),false);
  assert.equal(await page.locator('#relief').isChecked(),false);
  await page.locator('#relief').check();
  await page.locator('#settings-close').click();
  await page.waitForFunction(()=>Boolean(window.mlcontour),null,{timeout:10000});
  assert.equal(await page.locator('canvas.maplibregl-canvas').count(),1);
  assert.equal(await page.locator('canvas.atlas-flat-preview').count(),0);
  assert.ok(await page.evaluate(()=>Boolean(navigator.serviceWorker.controller)));
  assert.equal(requests.length,before,'offline reopen & relief enable did not reach HTTPS server');
  console.log('Chromium HTTPS: native WebGL offline reopen and optional relief library through actual Service Worker passed; no DEM coverage claim.');
} finally {
  await browser?.close();
  if(server)await new Promise(done=>server.close(done));
  await rm(certDir,{recursive:true,force:true});
}
