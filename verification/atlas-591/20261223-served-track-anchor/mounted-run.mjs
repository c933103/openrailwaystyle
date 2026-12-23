import {createRequire} from 'node:module';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url)),repo=resolve(process.argv[2]??'.');
const {firefox}=process.env.PLAYWRIGHT_MODULE?await import(process.env.PLAYWRIGHT_MODULE):createRequire(repo+'/package.json')('playwright');
process.chdir(here);
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const html='<!doctype html><style>html,body{margin:0;width:100%;height:100%}#map{position:relative;width:100%;height:100%}</style><div id="map"></div>';
const server=createServer(async(req,res)=>{
 if(req.url==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
 if(req.url==='/mounted.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(await readFile('mounted.js'));
 if(req.url==='/font.ttf')return res.writeHead(200,{'content-type':'font/ttf'}).end(await readFile(process.env.MONGOLIAN_FONT??'/usr/share/fonts/truetype/noto/NotoSansMongolian-Regular.ttf'));
 res.writeHead(404).end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port+'/';
const b=await firefox.launch({executablePath:process.env.FIREFOX_EXECUTABLE,headless:true,timeout:35000,firefoxUserPrefs:{'webgl.disabled':true}});
const result={browser:b.version(),outside:[],cases:[]};
const ctx=await b.newContext({viewport:{width:640,height:480},deviceScaleFactor:1,serviceWorkers:'block'});
await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():(result.outside.push(r.request().url()),r.abort()));
const state=async p=>{await p.waitForFunction(()=>{const s=fixture.read();return s.sourceState==='ready'&&s.marker&&s.frame.text.some(t=>t.mongolian)},null,{timeout:9000});await p.waitForTimeout(700);return p.evaluate(()=>fixture.read())};
try{
 for(const name of ['tavan','tolgoit'])for(const zoom of [12.8,17.3])for(const arm of ['base','candidate'])for(const label of zoom===17.3&&arm==='candidate'?['both','vertical','reverse','long']:['both']){
 const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));await p.goto(origin);
 await p.evaluate(async()=>{const font=await new FontFace('Fixture Mongolian','url(/font.ttf)').load();document.fonts.add(font)});
 await p.addScriptTag({url:origin+'mounted.js',type:'module'});await p.evaluate(o=>mountFixture(o),{name,arm,zoom,label});
 let s;try{s=await state(p)}catch(e){console.log("DEBUG",JSON.stringify(await p.evaluate(()=>fixture.read())),errs);throw e}const o={name,arm,zoom,label,...s,errs};result.cases.push(o);
 console.log(JSON.stringify({name,zoom,arm,label,marker:s.marker,expected:s.expected,railDistance:s.distanceToServingRail,stationIds:s.stationIds,hits:s.hits,text:s.frame.text}));
 await p.locator('canvas.atlas-flat-preview').screenshot({path:name+'-'+zoom+'-'+arm+'-'+label+'.png'});
 if(label==='both'&&zoom===17.3&&arm==='candidate'){
   const before=s;await p.evaluate(()=>fixture.move(.0002,.00005));const away=await state(p);await p.evaluate(()=>fixture.move());const back=await state(p);o.pan={away,back};await p.locator('canvas.atlas-flat-preview').screenshot({path:name+'-return.png'});
   assert.deepEqual(back.marker.slice(0,2),before.marker.slice(0,2)); assert(Math.abs(back.marker[2]-before.marker[2])<.02);
 }
 await p.evaluate(()=>fixture.close());await p.close();
 }
 assert.equal(result.outside.length,0);
 for(const c of result.cases){
   assert(c.marker);assert(Math.hypot(c.marker[0]-c.expected[0],c.marker[1]-c.expected[1])<0.45);
   assert(c.hits.some(x=>x.id===c.stationIds[0]&&Number.isFinite(x.source_lon)&&Number.isFinite(x.source_lat)));
   assert(c.frame.text.some(t=>t.mongolian));if(c.arm==='candidate')assert(c.distanceToServingRail<0.45);
 }
 for(const name of ['tavan','tolgoit']){
   const cases=result.cases.filter(c=>c.name===name&&c.zoom===17.3);
   const base=cases.find(c=>c.arm==='base'),cand=cases.find(c=>c.arm==='candidate'&&c.label==='both');
   assert(base.distanceToServingRail>3);
   assert(cand.distanceToServingRail<0.45);
   const reference=cases.find(c=>c.label==='vertical').frame.text.filter(t=>t.mongolian);
   for(const c of cases.filter(c=>c.arm==='candidate')){
     const text=c.frame.text.filter(t=>t.mongolian);assert.deepEqual(text,reference);
   }
 }
 console.log('PASS actual stop-area anchor fixture');
}catch(e){result.error=e.stack;console.error(e)}finally{await writeFile('mounted-result.json',JSON.stringify(result,null,2));await b.close();server.close()}
if(result.error)process.exitCode=1;
