import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {chromium,firefox} from '/opt/codex/cua_node/lib/node_modules/playwright/index.mjs';
const html='<!doctype html><html><head><style>html,body,#map{margin:0;width:100%;height:100%;position:relative}</style><link rel="stylesheet" href="/maplibre.css"><script src="/maplibre.js"></script></head><body><div id="map"></div></body></html>';
let publication='siteA';const served=[],data=JSON.parse(await readFile('release-results.json'));const digest=b=>createHash('sha256').update(b).digest('hex');
const server=createServer(async(req,res)=>{
 try{
  if(req.url==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
  if(req.url==='/canonical-bindings.json'){const a=JSON.parse(await readFile('fixtures/genA/case.json')).receipt,b=JSON.parse(await readFile('fixtures/genB/data/case.json')).receipt;return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({A:{stationSha256:a.stationSha256,assembly:a.assembly},B:{stationSha256:b.stationSha256,assembly:b.assembly}}));}
  if(req.url==='/receipts.json')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({A:data.A,B:data.B}));
  let path=req.url.slice(1),rooted=false;
  if(path==='case.json')path='fixtures/genA/case.json';
  if(path==='maplibre.js'||path==='maplibre.css')path='current/styles/vendor/'+path;
  if(path.startsWith('data/station-projections/')){
   const rel=path.slice('data/station-projections/'.length);
   if(!/^(?:manifests\/[a-f0-9]{64}\.json|indexes\/[a-f0-9]{64}\.json|members\/[a-f0-9]{64}\/3\/[0-7]\/[0-7]\.bundle\.gz)$/.test(rel))throw Error('bad member path');
   path=join('fixtures/test-run',publication,path);rooted=true;
  }
  if(path==='browser-bundle.js'||path==='fixtures/genA/case.json'||path.startsWith('current/styles/vendor/')||rooted){
   const b=await readFile(path);
   if(rooted)served.push({publication,url:req.url,sha256:digest(b),bytes:b.length});
   res.writeHead(200,{'content-type':path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':path.endsWith('.json')?'application/json':'application/octet-stream','cache-control':'no-store'}).end(b);return;
  }
  res.writeHead(404).end();
 }catch(e){res.writeHead(e.code==='ENOENT'?404:500).end(String(e));}
});
await mkdir('screens',{recursive:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port+'/';const results={cases:[],outside:[],versions:{}};
const mode=process.env.FIXTURE_BROWSER||'chromium';
const browsers=mode==='firefox'?{firefox:await firefox.launch({executablePath:resolve('../atlas-firefox-test/browsers/firefox-1497/firefox/firefox'),headless:true,timeout:30000,firefoxUserPrefs:{'webgl.disabled':true,'gfx.webrender.software':true}})}:{chromium:await chromium.launch({executablePath:resolve('cft/chrome-headless-shell-linux64/chrome-headless-shell'),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']})};
async function settled(p,id){await p.waitForFunction(id=>{const s=fixture.read();return s.loaded&&s.hits.some(f=>f.id===id)&&s.projected.length>0},id,{timeout:12000});await p.waitForTimeout(300);return p.evaluate(()=>fixture.read());}
try{
 for(const [browserName,browser] of Object.entries(browsers)){
   results.versions[browserName]=browser.version();
   const ctx=await browser.newContext({viewport:{width:640,height:480},deviceScaleFactor:1,serviceWorkers:'block'});
   await ctx.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():(results.outside.push(route.request().url()),route.abort()));
   for(const renderer of browserName==='chromium'?['webgl','canvas']:['canvas'])for(const station of ['tavan','tolgoit']){
    publication='siteB';const currentReceipt=data.A;
    for(const detailPrecision of [false,true]){
     const name=station, p=await ctx.newPage();
     const begin=served.length;await p.goto(origin);await p.addScriptTag({url:origin+'browser-bundle.js',type:'module'});await p.waitForFunction(()=>typeof mountFixture==='function');
     await p.evaluate(o=>mountFixture(o),{name,arm:'candidate',renderer,zoom:17.3,generation:'A',detailPrecision,diagnosticHighZoom:true});
     const id=station==='tavan'?'node-10073768618':'node-1317293828',s=await settled(p,id);
     const error=Math.min(...s.projected.map(v=>Math.hypot(v[0]-s.real[0],v[1]-s.real[1])));
     const stem=['detail',browserName,renderer,station,detailPrecision?'fine':'max11'].join('-');
     const canvas=p.locator(renderer==='webgl'?'canvas.maplibregl-canvas':'canvas.atlas-flat-preview');
     await canvas.screenshot({path:'screens/'+stem+'.png'});
     if(detailPrecision){assert(error<.15);assert(s.requests.some(x=>x[0]==='stationprojectiontiles'&&x[1]>=17));}
     else {assert(error>1);assert(s.requests.filter(x=>x[0]==='stationprojectiontiles').every(x=>x[1]<=11));}
     assert(s.hits[0].visualApplied===true);
     const memberReads=served.slice(begin).filter(x=>x.url.includes('/members/'));assert.equal(new Set(memberReads.map(x=>x.url)).size,1);
     results.cases.push({browserName,renderer,station,detailPrecision,error,s,memberReads});
     console.log(JSON.stringify({browserName,renderer,station,detailPrecision,error,memberReads:memberReads.length,zoom:17.3}));
     await p.evaluate(()=>fixture.close());await p.close();
    }
   }
   await ctx.close();
 }
 assert.equal(results.outside.length,0);
}catch(e){results.error=e.stack;console.error(e)}
finally{await writeFile('mounted-detail-'+mode+'-result.json',JSON.stringify(results,null,2));for(const b of Object.values(browsers))await b.close();server.close();}
if(results.error)process.exitCode=1;
