import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {chromium} from '/opt/codex/cua_node/lib/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
const html='<!doctype html><meta charset="utf-8"><style>html,body,#map{margin:0;width:100%;height:100%}</style><link rel="stylesheet" href="/maplibre.css"><script src="/maplibre.js"></script><div id="map"></div>';
const served=[];
const server=createServer(async(req,res)=>{
 try{
  let path=new URL(req.url,'http://localhost').pathname.slice(1),f=path;
  if(!path)return res.writeHead(200,{'content-type':'text/html'}).end(html);
  if(['fixture-cross-data.json','fixture-cross-receipt.json','style-subset.json'].includes(path))f='previous/'+path;
  else if(path.startsWith('data/station-projections/'))f='previous/mongolia-site/'+path;
  else if(path.startsWith('glyphs/'))f='glyphs/'+path.split('/').at(-1);
  else if(!['browser-bundle.js','browser-old.js','maplibre.js','maplibre.css'].includes(path))return res.writeHead(404).end();
  const b=await readFile(f);served.push({path,bytes:b.length});
  return res.writeHead(200,{'content-type':path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':path.endsWith('.json')?'application/json':'application/octet-stream'}).end(b);
 }catch(e){return res.writeHead(404).end(String(e))}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port+'/',browser=await chromium.launch({executablePath:resolve('../atlas-0240-projection/cft/chrome-headless-shell-linux64/chrome-headless-shell'),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const ctx=await browser.newContext({viewport:{width:640,height:480},deviceScaleFactor:1,serviceWorkers:'block'});
let results={browser:browser.version(),cases:[],outside:[],pageErrors:[]};await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():(results.outside.push(r.request().url()),r.abort()));

const snapshots=[];
function summarize(q){return {frames:q.frames,phase:q.phase,zoom:q.zoom,rawReads:q.trace.filter(x=>x.type==='raw').length,residency:q.residency,retirement:q.retirement,placementDurations:q.placementDurations,demandCount:q.demandCount,qualifiedCount:q.qualifiedCount,targetTextPixels:q.targetTextPixels,inspector:q.inspector.length,rawSourceHits:q.rawSourceHits,warmHits:q.warmHits,inactiveHits:q.inactiveHits,pending:q.pending,transition:q.transition};}
async function settle(page,prior=0){
 await page.waitForFunction(n=>{const q=fixture.read();return q.frames>n&&q.loaded&&!q.moving&&q.tilesLoaded&&q.dirty.every(x=>!x)},prior,{timeout:16000});
 return await page.evaluate(()=>fixture.read());
}
try{for(const fadeDuration of [0,300]){
 const page=await ctx.newPage();page.on('pageerror',e=>results.pageErrors.push(e.stack??String(e)));
 await page.goto(origin);await page.addScriptTag({url:origin+'browser-bundle.js',type:'module'});await page.waitForFunction(()=>typeof mountFixture==='function');
 await page.evaluate(fadeDuration=>mountFixture({name:'sukh',arm:'candidate',scenario:'post-promotion-healthy',lang:'en',zoom:15.2,fadeDuration}),fadeDuration);
 let q=await settle(page);const controls=await page.evaluate(()=>fixture.apiControl());assert.equal(controls.rejected.length,3);assert.equal(controls.rawVisible,1);assert.equal(controls.missingTiles,0);
 const stages=[{initial:summarize(q)}],allTransition=[];
 const cycles=fadeDuration===0?12:4;
 for(let i=0;i<cycles;i++){
  const n=q.frames;
  assert.equal(await page.evaluate(()=>fixture.promote()),true);
  const joined=await settle(page,n);assert.equal(joined.phase,'joined');assert(joined.inspector.length>0&&joined.inactiveHits===0&&joined.warmHits===0);
  await page.evaluate(z=>fixture.move(z),i%2===0?17.3:15.2);
  const raw=await settle(page,joined.frames);assert.equal(raw.phase,'raw');
  assert(raw.inspector.length>0&&raw.inactiveHits===0&&raw.warmHits===0&&raw.rawSourceHits>0);
  assert(raw.retirement.every(x=>x.inView===0&&x.outOfView===0&&x.rawBytes===0&&x.bucketObjects===0));
  assert.equal(raw.residency.joined.inView+raw.residency.joined.outOfView,0);
  const frames=raw.transition.filter(t=>t.frames>n);allTransition.push(...frames);
  stages.push({i,join:{...summarize(joined),transition:undefined,placementDurations:undefined},raw:{...summarize(raw),transition:undefined,placementDurations:undefined},frames:frames.length,blankMarker:frames.filter(t=>!(t.pixels.source+t.pixels.visual)).length,dualMarker:frames.filter(t=>t.pixels.source>0&&t.pixels.visual>0).length,blankLabelQuery:frames.filter(t=>t.labels.length===0).length,blankSolidText:frames.filter(t=>t.targetTextPixels.solid===0).length,blankAnyText:frames.filter(t=>t.targetTextPixels.any===0).length});
  q=raw;
 }
 snapshots.push({fadeDuration,controls,cycles,stages,allTransition,final:summarize(q)});
 console.log('stress',fadeDuration,cycles,'rawReads',q.trace.filter(x=>x.type==='raw').length,'retired',q.retirement.length,'bad',stages.reduce((n,x)=>n+(x.blankAnyText??0),0));
 await page.evaluate(()=>fixture.close());await page.close();
}
assert.deepEqual(results.outside,[]);assert.deepEqual(results.pageErrors,[]);
}catch(e){results.error=e.stack;console.error(e)}
finally{await writeFile('results/stress.json',JSON.stringify({snapshots,...results},null,2));await ctx.close();await browser.close();server.close()}
if(results.error)process.exitCode=1;
