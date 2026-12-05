// Test-only exact first-party shell replay; external data blocked by both
// a loopback deny proxy and Chromium's resolver, no Playwright routes/CDP
// cache toggling, and no service worker. Not a rail data correctness test.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {chromium} from 'playwright';
const digest=b=>createHash('sha256').update(b).digest('hex');
const root=resolve('styles'), log=[], denied=[];
const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.geojson':'application/geo+json','.png':'image/png','.woff2':'font/woff2'};
let phase='none';
const shell=async(req,res)=>{
 try{
  const u=new URL(req.url,origin);
  const name=u.pathname==='/'?'/index.html':decodeURIComponent(u.pathname);
  const file=resolve(root,'.'+name);
  assert.ok(file.startsWith(root+sep));
  const s=await stat(file); if(!s.isFile())throw Error('Unavailable local fixture');
  const data=await readFile(file),mime=types[extname(file)]??'application/octet-stream';
  const gzip=Boolean(req.headers['accept-encoding']?.includes('gzip')&&/^(text\/|application\/(geo\+)?json)/.test(mime)&&data.length>300);
  const b=gzip?gzipSync(data):data,etag='"'+digest(b)+'"';
  const cacheControl=u.pathname.startsWith('/data/')?'no-store':'public, max-age=600';
  const status=req.headers['if-none-match']===etag?304:200;
  log.push({phase,path:u.pathname,query:u.search,status,body:status===304?0:b.length,encoding:gzip?'gzip':'identity'});
  res.writeHead(status,{'Content-Type':mime,'Content-Length':b.length,
    'Cache-Control':cacheControl,'ETag':etag,'Vary':'Accept-Encoding',...(gzip?{'Content-Encoding':'gzip'}:{})});
  res.end(status===304||req.method==='HEAD'?undefined:b);
 }catch{log.push({phase,path:req.url,status:404,body:0});res.writeHead(404,{'Cache-Control':'no-store'}).end();}
};
const site=createServer(shell),proxy=createServer((req,res)=>{denied.push(req.method+' '+req.url);res.writeHead(502).end();});
proxy.on('connect',(req,socket)=>{denied.push('CONNECT '+req.url);socket.end('HTTP/1.1 502 Blocked by fixture\r\nConnection: close\r\n\r\n');});
const listen=s=>new Promise((ok,no)=>{s.once('error',no);s.listen(0,'127.0.0.1',ok);});
await listen(site);await listen(proxy);
const origin='http://127.0.0.1:'+site.address().port;
const base=origin+'/?background=map&relief=0&stations=1&transport=0&destinations=0&constraints=0#12.3/35.6812/139.7671';
const exact=['index.html','app.mjs','world.style.json','sw.js','vendor/maplibre-gl-5.24.0-atlas.5.js'];
console.log(JSON.stringify({baseCommit:'aa8409ee81b37f35a273cacb5fffff6ea5464be0',files:Object.fromEntries(await Promise.all(exact.map(async p=>[p,digest(await readFile(root+'/'+p))]))),policy:'600s fixture freshness; fresh Navigation; no Playwright request interception; no service worker; HTTP shell only'}));
let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.ATLAS_CHROMIUM_PATH,args:[
  '--proxy-server=http://127.0.0.1:'+proxy.address().port,'--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
  '--disable-background-networking','--disable-extensions','--disable-sync','--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist'
 ]});
 const watched=new Set(['/','/app.mjs','/world.style.json','/vendor/maplibre-gl-5.24.0-atlas.5.js','/vendor/flat-browser.js','/app.css']);
 for(const flat of [false,true]){
  const mk=async()=>{
   const ctx=await browser.newContext({viewport:{width:900,height:700},deviceScaleFactor:1,serviceWorkers:'block',reducedMotion:'reduce'});
   await ctx.addInitScript(flat=>{
    if(flat)localStorage.setItem('atlas_disable_webgl','1');
    window.shellPerf={longs:[],raf:[],paints:0};
    performance.setResourceTimingBufferSize(1500);
    if(PerformanceObserver.supportedEntryTypes.includes('longtask'))
      new PerformanceObserver(list=>{shellPerf.longs.push(...list.getEntries().map(e=>e.duration));}).observe({type:'longtask',buffered:true});
    const clear=CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect=function(...a){if(this.canvas.matches('canvas.atlas-flat-preview'))shellPerf.paints++;return clear.apply(this,a);};
    const step=t=>{if(shellPerf.raf.length<1500)shellPerf.raf.push(t);requestAnimationFrame(step);};requestAnimationFrame(step);
   },flat);
   return ctx;
  };
  let context=await mk();
  try{
   for(const state of ['cold','warm-new-page','fresh-context-control']){
    if(state==='fresh-context-control'){await context.close();context=await mk();}
    phase=(flat?'Canvas':'WebGL')+':'+state;
    const page=await context.newPage(),err=[];
    page.on('pageerror',e=>err.push(e.message.slice(0,160)));
    const begin=log.length, blockedBefore=denied.length;
    await page.goto(base,{waitUntil:'domcontentloaded',timeout:25000});
    const css=flat?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas';
    await page.waitForSelector(css,{timeout:26000});
    if(flat)await page.waitForFunction(()=>shellPerf.paints>0,null,{timeout:10000});
    else await page.evaluate(async()=>{const m=(await import(document.querySelector('script[type=module]').src)).map;if(!m)throw new Error('Missing WebGL renderer'); if(!m.isStyleLoaded())await Promise.race([new Promise(r=>m.once('style.load',r)),new Promise(r=>setTimeout(r,5000))]);});
    const ready=await page.evaluate(()=>performance.now());
    await page.waitForTimeout(1000);
    const stats=await page.evaluate((css)=>{
      const o=location.origin,c=document.querySelector(css);
      const entries=[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')].filter(e=>e.name.startsWith(o+'/'));
      return {canvas:[c.width,c.height],canvasPaints:shellPerf.paints,swControlled:!!navigator.serviceWorker?.controller,longTasks:shellPerf.longs,
       resources:entries.map(e=>({path:new URL(e.name).pathname,transfer:e.transferSize,encoded:e.encodedBodySize,decoded:e.decodedBodySize,duration:e.duration}))};
    },css);
    assert.ok(stats.canvas.every(x=>x>0));assert.equal(stats.swControlled,false);
    const rs=stats.resources.filter(x=>watched.has(x.path));
    const w=log.slice(begin).filter(q=>watched.has(q.path));
    assert.ok(rs.some(r=>r.path==='/app.mjs'&&r.decoded>0));
    for(const url of ['/app.mjs','/world.style.json',flat?'/vendor/flat-browser.js':'/vendor/maplibre-gl-5.24.0-atlas.5.js']){
      assert.equal(w.some(q=>q.status===200&&q.path===url),state!=='warm-new-page','unexpected HTTP network use for '+url+' in '+phase);
      assert.ok(rs.some(q=>q.path===url&&q.decoded>0),'asset absent from browser timing: '+url);
    }
    console.log(JSON.stringify({phase,readyMs:Math.round(ready),canvas:stats.canvas,canvasPaints:stats.canvasPaints,swControlled:stats.swControlled,
      longTasks:stats.longTasks.length,maxLongMs:Math.max(0,...stats.longTasks),firstPartyTransBytes:stats.resources.reduce((s,r)=>s+r.transfer,0),
      networkCalls:log.length-begin,knownShellResponses:w,knownShellTiming:rs,proxyBlocked:denied.length-blockedBefore,errors:err}));
    await page.close();
   }
  }finally{await context.close();}
 }
}finally{await browser?.close();site.close();proxy.close();}
