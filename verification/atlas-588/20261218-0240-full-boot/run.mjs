import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const root=resolve(process.env.ATLAS_APP || '.');
const imp=p=>import(pathToFileURL(join(root,p)));
const {default:geojsonvt}=await imp('node_modules/geojson-vt/src/index.js');
const {chromium,firefox}=await imp('node_modules/playwright/index.mjs');
const {createPreviewServer}=await imp('scripts/serve.mjs');
const {installEmptyMapProviders}=await imp('scripts/browser-renderer-fixture.mjs');
const {ormVectorFixture}=await imp('scripts/orm-vector-fixture.mjs');
const {flatCamera}=await imp('styles/flat-camera.mjs');
const [engine,language,caseName]=process.argv.slice(2);
const viewport={width:390,height:660},center=[7.5,8],z=17.15;
const cam=flatCamera({center,zoom:z,...viewport});
const pt=(x,y)=>cam.unproject([x,y]);
const wording={ja:'原宿',ko:'서울', 'zh-Hant':'香港'}[language];
const station='standard_railway_text_stations',tracks='railway_line_high';
const point=(id,name,x,y)=>({type:'Feature',id,properties:{id:'node-'+id,feature:'station',name},geometry:{type:'Point',coordinates:pt(x,y)}});
const a=geojsonvt({type:'FeatureCollection',features:[point(1001,wording,190,260),point(1002,'Atlas Fixture',255,430)]},{maxZoom:16,indexMaxZoom:8,indexMaxPoints:0,buffer:64});
const b=geojsonvt({type:'FeatureCollection',features:[{type:'Feature',id:2001,properties:{id:'way-2001',feature:'rail',railway:'rail'},geometry:{type:'LineString',coordinates:[pt(50,550),pt(190,260),pt(340,140)]}}]},{maxZoom:16,indexMaxZoom:8,indexMaxPoints:0,buffer:64});
const rawStyle=JSON.parse(await readFile(join(root,'styles/world.style.json'),'utf8'));
const preview=createPreviewServer({root:join(root,'styles')});
const source=await readFile(join(root,'styles/app.mjs'),'utf8');
const old='if((choice?.family||useFlat)&&cjkScript(settings.language)===script)refreshCjkFont();';
const revised="if((choice?.family||(useFlat&&['zh-Hant','zh-Hans'].includes(script)))&&cjkScript(settings.language)===script)refreshCjkFont();";
assert.equal(source.split(old).length,2);
const events=[];
const server=createServer((req,res)=>{
 const u=new URL(req.url,origin),p=u.pathname;
 if(p==='/app.mjs'){
  const patched=u.searchParams.get('font-test-arm')==='candidate';
  const body=source.replace(old,'globalThis.probeTrace?.push({kind:"choice",script,choice:choice?.family??null,t:performance.now()});'+(patched?revised:old)).replace('function refreshCjkFont(){','function refreshCjkFont(){globalThis.probeTrace?.push({kind:"refresh",t:performance.now()});');
  return res.writeHead(200,{'content-type':'application/javascript'}).end(body);
 }
 if(p==='/world.style.json'){
  const style=structuredClone(rawStyle);
  for(const [name,layer] of [['stations',station],['railway',tracks]]){
   style.sources[name]={type:'vector',url:origin+'/fixture-meta/'+layer};
  }
  return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(style));
 }
 if(p.startsWith('/fixture-meta/'))return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({tilejson:'3.0.0',tiles:[origin+'/'+p.split('/').at(-1)+'/{z}/{x}/{y}'],minzoom:12,maxzoom:16}));
 if(p.startsWith('/'+station+'/')||p.startsWith('/'+tracks+'/')){
  const tile=ormVectorFixture(p,{[station]:a,[tracks]:b});
  events.push({kind:'tile',path:p,bytes:tile.body.length});
  return res.writeHead(200,{'content-type':tile.contentType}).end(tile.body);
 }
 if(/^\/fonts\/atlas-cjk-(tc|sc)-v1\.woff2$/.test(p)){
  events.push({kind:'packaged-font',path:p});
  if(caseName==='font404')return res.writeHead(404).end('');
 }
 preview.emit('request',req,res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const launch=()=> (engine==='firefox'?firefox:chromium).launch({executablePath:engine==='firefox'?process.env.FIREFOX_EXECUTABLE:process.env.CHROMIUM_EXECUTABLE,headless:true,...(engine==='firefox'?{}:{args:['--no-zygote','--single-process','--in-process-gpu']})});
const results=[];let browser,version;
try{
 for(const arm of ['old','candidate']){
  browser=await launch();version=browser.version();
  const first=events.length;
  const ctx=await browser.newContext({viewport,deviceScaleFactor:2,serviceWorkers:'block',locale:language});
  await installEmptyMapProviders(ctx,origin+'/',{firstParty:'network'});
  await ctx.route('**/app.mjs*',route=>{const url=new URL(route.request().url());url.searchParams.set('font-test-arm',arm);return route.continue({url:url.href});});
  await ctx.addInitScript(({caseName,wording})=>{
   if(!/^https?:$/.test(location.protocol))return;
   localStorage.setItem('atlas_disable_webgl','1');
   globalThis.probeTrace=[];
   let release;const gate=new Promise(r=>{release=r});window.releaseProbe=release;
   const mine=[CanvasRenderingContext2D.prototype,globalThis.OffscreenCanvasRenderingContext2D?.prototype].filter(Boolean);
   for(const proto of mine){
    const measure=proto.measureText;
    proto.measureText=function(s,...v){
     if(this.atlasProbe){const isExpected=caseName==='named'&&this.font.includes('Noto Sans CJK JP');return {width:isExpected?17:0};}
     return measure.call(this,s,...v);
    };
   }
   const load=FontFace.prototype.load;
   FontFace.prototype.load=function(...args){
    const call=load.apply(this,args);
    return this.family.replaceAll('"','')==='Atlas Probe'?call.then(x=>gate.then(()=>x)):call;
   };
   window.realFrames=[];
   const proto=CanvasRenderingContext2D.prototype,clear=proto.clearRect,fill=proto.fillText,stroke=proto.stroke;
   const map=ctx=>ctx.canvas.classList.contains('atlas-flat-preview');
   proto.clearRect=function(...args){if(map(this))realFrames.push({t:performance.now(),text:[],strokes:0});return clear.apply(this,args)};
   proto.fillText=function(s,x,y,...args){if(map(this)&&realFrames.length&&[wording,'Atlas Fixture'].includes(s))realFrames.at(-1).text.push([s,x,y,this.font,this.measureText(s).width]);return fill.call(this,s,x,y,...args)};
   proto.stroke=function(...args){if(map(this)&&realFrames.length)realFrames.at(-1).strokes++;return stroke.apply(this,args)};
  },{caseName,wording});
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{if(e.type()==='error')console.error(e.text(),...e.args().map(x=>String(x)))})
  await page.goto(origin+'/?mode=infrastructure&relief=0&inactive=0&labels=1&trackCounts=0&destinations=0&constraints=0&language='+encodeURIComponent(language)+'#'+z+'/'+center[1]+'/'+center[0],{waitUntil:'domcontentloaded'});
  try{
   await page.waitForFunction(v=>realFrames.some(f=>f.text.some(x=>x[0]===v)),wording,{timeout:9000});
  }catch(e){
   console.error(JSON.stringify(await page.evaluate(()=>({href:location.href,trace:probeTrace,body:document.body.innerText.slice(0,300),canvas:[...document.querySelectorAll('canvas')].map(x=>[x.className,x.width]),frames:realFrames.slice(-4)})),null,2),errors,events.slice(first));throw e;
  }
  await page.waitForTimeout(500);
  const readback=()=>page.evaluate(()=>document.querySelector('canvas.atlas-flat-preview').toDataURL());
  const pixels=async()=>createHash('sha256').update(await readback()).digest('hex');
  const before=await page.evaluate(()=>({trace:probeTrace.slice(),frame:realFrames.slice().reverse().find(f=>f.text.length),n:realFrames.length,t:performance.now()}));
  before.pixels=await pixels();
  assert.equal(before.trace.filter(x=>x.kind==='choice').length,0);
  await page.evaluate(()=>window.releaseProbe());
  await page.waitForFunction(s=>probeTrace.some(x=>x.kind==='choice'&&x.script===s),language,{timeout:6000});
  await page.waitForTimeout(language==='zh-Hant'?1500:750);
  const after=await page.evaluate(()=>({trace:probeTrace.slice(),frame:realFrames.slice().reverse().find(f=>f.text.length),n:realFrames.length}));
  after.pixels=await pixels();
  assert.deepEqual(errors,[]);
  assert.ok(before.frame.strokes>=4 && after.frame.strokes>=4);
  const refreshes=after.trace.filter(e=>e.kind==='refresh').length;
  assert.equal(refreshes,language==='zh-Hant'?(caseName==='font404'?1:2):caseName==='named'||arm==='old'?1:0);
  if(language!=='zh-Hant'&&caseName==='unnamed'){
   assert.equal(after.n-before.n,arm==='old'?1:0);
   assert.deepEqual(after.frame.text,before.frame.text);
   assert.equal(after.pixels,before.pixels);
  }
  if(language==='zh-Hant'&&caseName==='unnamed')assert.ok(after.frame.text.some(t=>t[0]===wording&&t[3].includes('Atlas CJK TC')));
  results.push({arm,before,after,requests:events.slice(first)});
  await browser.close();browser=null;
 }
 console.log(JSON.stringify({engine,version,language,caseName,results},null,2));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
