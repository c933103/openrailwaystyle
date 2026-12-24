import {launchBrowser} from './browser.mjs';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import vtPbf from 'vt-pbf';
import assert from 'node:assert/strict';
import {flatCamera} from '../styles/flat-camera.mjs';
import {planFlatSourceTiles} from '../styles/flat-source-plan.mjs';
// Run from a built repository checkout, passing the exact earlier reader
// retained from the reference branch and a fresh output directory.
// Optional FIREFOX_EXECUTABLE selects an already-installed Firefox binary.
const previous=resolve(process.argv[2]),root=resolve(process.argv[3]??'browser-review/mainline-canvas-demand');
await mkdir(root,{recursive:true});
const sha=x=>createHash('sha256').update(x).digest('hex');
const gen='a'.repeat(24), layer='atlas_mainline_overview';
const def=()=>{let release;const promise=new Promise(r=>release=r);return {release,promise}};
const plan=(lng,detail=2)=>planFlatSourceTiles(flatCamera({center:[lng,20],zoom:3.4,width:640,height:450}),{type:'vector',minzoom:0,maxzoom:6,tileSize:512},512,detail).map(t=>t.key);
const A=plan(-90),B=plan(-50),C=plan(30),all=[...new Set(['0/0/0',...A,...B,...C])];
const tiles=new Map(all.map(key=>[key,gzipSync(vtPbf.fromGeojsonVt({[layer]:{features:[
 {type:2,tags:{id:key,classification:'main',rank:1},geometry:[[[0,1000],[4096,1000]],[[0,2100],[4096,2100]],[[0,3200],[4096,3200]]]},
]}},{version:2,extent:4096}))]));
const index=JSON.stringify({schema:1,complete:true,generation:gen,tiles:[...tiles].map(([key,b])=>({key,bytes:b.length,sha256:sha(b)}))});
const manifest=JSON.stringify({schema:1,complete:true,generation:gen,minzoom:0,maxzoom:6,wayCount:tiles.size,license:'ODbL-1.0',oldestSource:'2026-11-25T00:00:00Z',newestSource:'2026-11-25T00:00:00Z',sources:Array(8).fill({source:'fixture'}),indexSha256:sha(index)});
const runs=new Map();
const html=`<!doctype html><meta charset=utf-8><style>html,body,#map{margin:0;width:100%;height:100%;overflow:hidden}#map{position:relative}</style><div id=map></div><script type=module>
const arm=new URLSearchParams(location.search).get('arm'), {createReferenceReader}=await import('/'+arm+'.mjs'),{mountFlatMap}=await import('/flat-browser.js'),{createSharedTileProtocols}=await import('/shared-tile-protocols.mjs');
const reference=createReferenceReader({root:new URL('/data/'+arm+'/',location.href)}),protocols=createSharedTileProtocols();
const demand=[];let status,legend=[],frames=0;
protocols.addProtocol('failrail',()=>{throw Error('explicit original thematic provider metadata outage')});
protocols.addProtocol('mainlinetiles', async (p,c)=>{const key=p.url.slice('mainlinetiles://'.length);demand.push({key,signal:c.signal});return {data:await reference.tile(key,c.signal)}});
const style={version:8,sources:{primary:{type:'vector',url:'failrail://manifest'},railReference:{type:'vector',tiles:['mainlinetiles://{z}/{x}/{y}'],tileSize:512,minzoom:0,maxzoom:6}},layers:[
{id:'background',type:'background',paint:{'background-color':'#ffffff'}},
{id:'primary-rail',type:'line',source:'primary','source-layer':'rail',paint:{'line-color':'#000000','line-width':2}},
{id:'rail-reference-main',type:'line',source:'railReference','source-layer':'atlas_mainline_overview',maxzoom:8,filter:['==',['get','classification'],'main'],paint:{'line-color':'#70777b','line-width':1.3}}
]};
const flat=mountFlatMap({mount:document.querySelector('#map'),style,styleURL:location.href,protocols,requestedView:{center:[-90,20],zoom:3.4,bearing:0},initialDetail:2,onNavigate(){},onStatus(s){status=s;frames++},onCredits(){},onInspect(){},railTrackLayer:()=> 'primary-rail',legendLayers:()=>new Set(['rail-reference-main']),onLegendFrame(features){legend=features.map(f=>f.properties.id).sort()},interactiveLayer:()=>true,curatedStationData:{type:'FeatureCollection',features:[]}});
window.fixture={go:lng=>flat.moveTo({center:[lng,20],zoom:3.4}),read:()=>({demand:demand.map(x=>({key:x.key,aborted:x.signal.aborted})),status,legend,frames,source:flat.readSourcePoints('railReference',[]).state,stats:reference.statistics()})};
</script>`;
const srv=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 const send=(b,m)=>res.writeHead(200,{'content-type':m,'cache-control':'no-store'}).end(b);
 if(path==='/')return send(html,'text/html');
 if(path==='/flat-browser.js')return send(await readFile('styles/vendor/flat-browser.js'),'text/javascript');
 if(path==='/shared-tile-protocols.mjs')return send(await readFile('styles/shared-tile-protocols.mjs'),'text/javascript');
 if(path==='/asset-request.mjs')return send(await readFile('styles/asset-request.mjs'),'text/javascript');
 if(path==='/old.mjs'||path==='/new.mjs')return send(await readFile(path==='/old.mjs'?previous:'styles/mainline-reference.mjs'),'text/javascript');
 const m=/^\/data\/(old|new)\/(.+)$/.exec(path);
 if(!m)return res.writeHead(404).end();
 const r=runs.get(m[1]);if(!r)return res.writeHead(404).end();
 const p=m[2];
 if(p==='manifest.json'){r.requests.push('manifest');await r.metadata.promise;return send(manifest,'application/json')}
 if(p.endsWith('index.json')){r.requests.push('index');return send(index,'application/json')}
 const key=p.split('/').slice(-3).join('/').replace('.pbf.gz','');
 r.requests.push(key);if(!tiles.has(key))return res.writeHead(404).end();return send(tiles.get(key),'application/octet-stream');
});
await new Promise(r=>srv.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+srv.address().port;
let browser;const results={A,B,C,arms:[]};
async function settle(page,expected,priorFrame=0){
 await page.waitForFunction(({expected,priorFrame})=>{const x=fixture.read();return x.frames>priorFrame&&x.source==='ready'&&x.status?.railFallback&&x.legend.length>0&&x.legend.every(k=>expected.includes(k))},{expected,priorFrame},{timeout:20000});
 return page.evaluate(()=>fixture.read());
}
async function jump(page,lng,expected){
 const before=await page.evaluate(()=>fixture.read().frames);
 await page.evaluate(lng=>fixture.go(lng),lng);
 return settle(page,expected,before);
}
try{
 console.log("launching");browser=await launchBrowser({engine:process.env.ATLAS_FIXTURE_ENGINE||'firefox',executablePath:process.env.BROWSER_EXECUTABLE,timeout:25000,...((process.env.ATLAS_FIXTURE_ENGINE||'firefox')==='firefox'?{firefoxUserPrefs:{'webgl.disabled':true}}:{args:['--disable-webgl']})});
 results.browser=browser.version();console.log("Launched",results.browser);const ctx=await browser.newContext({viewport:{width:640,height:450},deviceScaleFactor:1,serviceWorkers:'block'});
 await ctx.route('**/*',r=>r.request().url().startsWith(url+'/')?r.continue():r.abort());
 for(const arm of ['old','new']){
  const r={metadata:def(),requests:[]};runs.set(arm,r);const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('pageerror',arm,e.message)});page.on('console',e=>console.log(arm,e.text()));
  try{
   console.log('goto',arm);await page.goto(url+'/?arm='+arm,{timeout:15000});console.log('loaded',arm);
   await page.waitForFunction(()=>!!window.fixture,null,{timeout:10000});console.log('fixture ready',arm,await page.evaluate(()=>fixture.read()));await page.waitForFunction(()=>window.fixture?.read().demand.length===8,null,{timeout:10000});console.log('all initial demand',arm);
   const initial=await page.evaluate(()=>fixture.read());
   for(let i=0;i<100&&r.requests.length===0;i++)await new Promise(r=>setTimeout(r,10));assert.deepEqual(r.requests,['manifest']);
   await page.evaluate(()=>fixture.go(-50));
   // Wait for actual current-camera rAF to retire old consumer identities.
   await page.waitForFunction(()=>fixture.read().demand.some(x=>x.aborted),null,{timeout:10000});
   let nextBeforeRelease=true;
   try{await page.waitForFunction(a=>fixture.read().demand.some(x=>!a.includes(x.key)),A,{timeout:600})}
   catch{nextBeforeRelease=false}
   const pending=await page.evaluate(()=>fixture.read());
   const beforePhysical=[...r.requests];r.metadata.release();
   const settledB=await settle(page,B,pending.frames),physicalB=[...r.requests];
   const imgB=await page.locator('canvas.atlas-flat-preview').screenshot({path:root+'/'+arm+'-B.png'});
   const settledA=await jump(page,-90,A);
   const imgA=await page.locator('canvas.atlas-flat-preview').screenshot({path:root+'/'+arm+'-A.png'});
   const physicalA=[...r.requests];
   await jump(page,30,C);const returnedB=await jump(page,-50,B);
   const imgB2=await page.locator('canvas.atlas-flat-preview').screenshot({path:root+'/'+arm+'-B-return.png'});
   const x={arm,initial:initial.demand,pending:pending.demand,nextBeforeRelease,beforePhysical,physicalB,physicalA,requests:r.requests,settledB:settledB.legend,settledA:settledA.legend,returnedB:returnedB.legend,statsB:settledB.stats,statsA:settledA.stats,statsReturnedB:returnedB.stats,visibleFrames:{B:settledB.frames,A:settledA.frames,returned:returnedB.frames},errors,primaryErrors:settledB.status.errors,images:[sha(imgB),sha(imgA),sha(imgB2)]};
   assert.equal(x.images[0],x.images[2]);assert.deepEqual(x.settledB,x.returnedB);assert.ok(x.primaryErrors.includes('primary'));assert.deepEqual(errors,[]);
   results.arms.push(x);console.log(arm,'physical before/after',x.nextBeforeRelease,physicalB.filter(k=>A.includes(k)&&!B.includes(k)),physicalB.length);
  }finally{r.metadata.release();await page.close()}
 }
 const [a,b]=results.arms;
 assert.equal(b.nextBeforeRelease,true); // Stock may already release displaced mount slots after #667.
 assert.ok(a.physicalB.some(k=>A.includes(k)&&!B.includes(k)));
 assert.ok(!b.physicalB.some(k=>A.includes(k)&&!B.includes(k)));
 assert.deepEqual(a.settledB,b.settledB);assert.deepEqual(a.settledA,b.settledA);assert.deepEqual(a.images,b.images);
 console.log('PASS same current, return and fallback pixels; eliminated obsolete mounted requests');
}catch(e){results.error=e.stack;console.error(e)}finally{await writeFile(root+'/mounted-results.json',JSON.stringify(results,null,2));if(browser)await browser.close();srv.close()}
if(results.error)process.exitCode=1;
