const {firefox}=await import(process.env.ATLAS_PLAYWRIGHT_MODULE||'playwright');
import {createServer} from 'node:http';
import {writeFile,readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const server=createServer(async(req,res)=>{
 if(req.url==='/')return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><style>html,body{margin:0;width:100%;height:100%}#map{position:relative;width:100%;height:100%}</style><div id="map"></div>');
 if(/^\/(real-base|real-candidate)\.js$/.test(req.url))return res.writeHead(200,{'content-type':'text/javascript'}).end(await readFile('.'+req.url));
 res.writeHead(404).end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port+'/';
const b=await firefox.launch({...(process.env.ATLAS_FIREFOX_EXECUTABLE?{executablePath:process.env.ATLAS_FIREFOX_EXECUTABLE}:{}),headless:true,timeout:35000,firefoxUserPrefs:{'webgl.disabled':true}});
const result={browser:b.version(),outside:[],arms:{}};
const ctx=await b.newContext({viewport:{width:Number(process.env.VIEW_W||640),height:Number(process.env.VIEW_H||480)},deviceScaleFactor:1,serviceWorkers:'block'});
await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():(result.outside.push(r.request().url()),r.abort()));
async function state(p,label,cond){await p.waitForFunction(cond,null,{timeout:10000});await p.waitForTimeout(150);const v=await p.evaluate(()=>fixture.read());console.log(label,JSON.stringify({low:v.low,med:v.med,red:v.red,blue:v.blue,hits:v.hits,requests:v.trace.length}));return v}
try{
 for(const arm of ['real-base','real-candidate']){
 const p=await ctx.newPage();p.on('pageerror',e=>console.log('pageerror',e.message));
 await p.goto(origin);await p.addScriptTag({url:origin+arm+'.js',type:'module'});await p.evaluate(()=>mountFixture({pending:true}));
 let x=result.arms[arm]={};
 x.pending=await state(p,arm+' pending',()=>fixture.read().low==='ready'&&fixture.read().med==='loading'&&fixture.read().red>0);
 await p.evaluate(()=>fixture.release());
 x.ready=await state(p,arm+' ready',()=>fixture.read().low==='ready'&&fixture.read().med==='ready'&&fixture.read().blue>0);
 await p.locator('canvas.atlas-flat-preview').screenshot({path:arm+'-'+(process.env.VIEW_W||640)+'-ready.png'});
 await p.evaluate(()=>fixture.move(6.7));
 x.fractional=await state(p,arm+' fractional',()=>fixture.read().med==='ready');
 await p.evaluate(()=>fixture.move(6.5,15));
 x.away=await state(p,arm+' away',()=>fixture.read().med==='ready'&&fixture.read().medIds.length===0);
 await p.evaluate(()=>fixture.move(6.5));
 x.return=await state(p,arm+' return',()=>fixture.read().med==='ready'&&fixture.read().blue>0);
 await p.locator('canvas.atlas-flat-preview').screenshot({path:arm+'-'+(process.env.VIEW_W||640)+'-return.png'});
 await p.evaluate(()=>fixture.close());await p.close();
 const f=await ctx.newPage();await f.goto(origin);await f.addScriptTag({url:origin+arm+'.js',type:'module'});await f.evaluate(()=>mountFixture({failure:true}));
 x.failed=await state(f,arm+' failed',()=>fixture.read().low==='ready'&&fixture.read().med==='failed'&&fixture.read().red>0);
 await f.evaluate(()=>fixture.close());await f.close();
 for(const curated of [true,'stale']){
   const q=await ctx.newPage();await q.goto(origin);await q.addScriptTag({url:origin+arm+'.js',type:'module'});await q.evaluate(curated=>mountFixture({curated}),curated);
   x['curated-'+curated]=await state(q,arm+' curated '+curated,()=>fixture.read().low==='ready'&&fixture.read().med==='ready');
   await q.locator('canvas.atlas-flat-preview').screenshot({path:arm+'-'+(process.env.VIEW_W||640)+'-curated-'+curated+'.png'});
   await q.evaluate(()=>fixture.close());await q.close();
 }
 }
 for(const stage of ['ready','fractional','return']){
   const a=result.arms['real-base'][stage],c=result.arms['real-candidate'][stage];
   assert(a.red>0&&c.red===0);assert(a.blue>0&&a.blue===c.blue);assert.deepEqual(a.lowIds,c.lowIds);assert.deepEqual(a.medIds,c.medIds);assert(a.hits.low.includes('node-7-train-train-station'));assert(!c.hits.low.includes('node-7-train-train-station'));assert(c.hits.med.includes('node-7-train-station'));assert(c.hits.way.includes('way-7-train-station'));
 }
 for(const stage of ['pending','failed']){assert(result.arms['real-candidate'][stage].red>0);assert.equal(result.arms['real-candidate'][stage].red,result.arms['real-base'][stage].red)}
 const a=result.arms['real-base'],c=result.arms['real-candidate'];
 assert(a['curated-true'].green>0&&c['curated-true'].green===a['curated-true'].green);
 assert(a['curated-true'].red>0&&c['curated-true'].red===0);
 assert(a['curated-true'].hits.med.includes('node-7-train-station')&&!c['curated-true'].hits.med.includes('node-7-train-station'));
 assert(c['curated-true'].hits.way.includes('way-7-train-station'));
 assert(c['curated-stale'].green===0&&c['curated-stale'].hits.med.includes('node-7-train-station'));
 assert.equal(result.outside.length,0);
 console.log('PASS native mounted controls');
}catch(e){result.error=e.stack;console.error(e)}finally{await writeFile('real-mounted-result-'+(process.env.VIEW_W||640)+'.json',JSON.stringify(result,null,2));await b.close();server.close()}
 if(result.error)process.exitCode=1;
