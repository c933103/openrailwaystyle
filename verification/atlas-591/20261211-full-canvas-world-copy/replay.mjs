import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const repo=process.cwd(),load=p=>import(pathToFileURL(resolve(repo,p)));
const {default:geojsonvt}=await load('node_modules/geojson-vt/src/index.js');
const {launchBrowser}=await load('scripts/browser.mjs');
const {installEmptyMapProviders}=await load('scripts/browser-renderer-fixture.mjs');
const {ormVectorFixture}=await load('scripts/orm-vector-fixture.mjs');
const {createPreviewServer}=await load('scripts/serve.mjs');
const exactStyle=await readFile('styles/world.style.json','utf8');
assert.equal(createHash('sha1').update('blob '+Buffer.byteLength(exactStyle)+'\0').update(exactStyle).digest('hex'),'7db066bdf0fe958dd7d67629d93445ebedc88cfe');
const seam=process.env.ATLAS_LAYOUT!=='inland', noName=process.env.ATLAS_FAILED_NAME==='1';
const lon=seam?-179.85:16.15,lat=12.16;
const curate=[seam?179.88:15.88,lat],duplicate=[lon,lat+.07],distinct=[lon+.65,lat-.61];
const id='node-566997277',other='way-566997277';
const words={curated:'SeamHub',provider:'SeamProvider',distinct:'SeamOther'};
const style=JSON.parse(exactStyle);
const curated=structuredClone(style.sources.stationMajor.data.features.find(x=>x.properties.id===id));
curated.geometry.coordinates=curate;
style.sources.stationMajor.data={type:'FeatureCollection',features:[curated]};
const f=(key,coordinates,name)=>({type:'Feature',geometry:{type:'Point',coordinates},properties:{id:key,feature:'station',state:'present',station:'train',station_size:'normal',name}});
const vt=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:16,tolerance:0,extent:4096,buffer:0});
const vector={
  standard_railway_text_stations_low:vt([f(id,duplicate,words.provider),f(other,distinct,words.distinct)]),
  standard_railway_text_stations_med:vt([f(id,duplicate,words.provider),f(other,distinct,words.distinct)]),
  standard_railway_text_stations:vt([f(id,curate,words.curated)]),
};
const server=createPreviewServer({root:resolve(repo,'styles')});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/';
const b=await launchBrowser({engine:'firefox',executablePath:process.env.FIREFOX,firefoxUserPrefs:{'webgl.disabled':true}});
let admit; const gate=new Promise(r=>{admit=r});
try {
 const ctx=await b.newContext({viewport:{width:990,height:670},reducedMotion:'reduce'});
 await installEmptyMapProviders(ctx,base);
 await ctx.addInitScript(({words})=>{
   localStorage.setItem('atlas_disable_webgl','1');
   const method=CanvasRenderingContext2D.prototype, clear=method.clearRect, text=method.fillText;
   let seq=0, marks=[];
   function isMap(c){return c.canvas?.classList?.contains('atlas-flat-preview');}
   method.clearRect=function(...a){if(isMap(this)){marks=[];seq++;}return clear.apply(this,a);};
   method.fillText=function(...a){if(isMap(this)&&Object.values(words).includes(a[0]))marks.push(a[0]);return text.apply(this,a);};
   window.sampleMapInk=()=>({seq,marks:[...marks],c:document.querySelector('#map')?.dataset.flatCenter});
 },{words});
 await ctx.route(base+'world.style.json*', r=>r.fulfill({json:style}));
 if(process.env.CANDIDATE&&process.env.CANDIDATE!=='source')await ctx.route(base+'vendor/flat-browser.js*',r=>r.fulfill({path:process.env.CANDIDATE,contentType:'application/javascript'}));
 const requested=[]; let held=0, failures=0;
 await ctx.route('https://openrailwaymap.app/**',async route=>{
   const url=new URL(route.request().url()),m=url.pathname.match(/^\/([\w,]+)$/);
   if(m){const layer=m[1];return route.fulfill({json:{tilejson:'3.0.0',minzoom:0,maxzoom:16,tiles:['https://openrailwaymap.app/'+layer+'/{z}/{x}/{y}']}});}
   const segments=url.pathname.split('/');
   if(segments[2]==='8'&&segments[1]?.split(',').includes('standard_railway_text_stations')){held++;await gate;}
   if(noName&&segments[1]?.split(',').includes('standard_railway_text_stations')) {await route.fulfill({status:404,body:''});failures++;return;}
   const response=ormVectorFixture(url.pathname,vector,x=>requested.push(x),{emptyLayers:true});
   return route.fulfill(response??{status:404,body:''});
 });
 const p=await ctx.newPage(),errs=[];
 p.on('pageerror',e=>errs.push(e.message));
 await p.goto(base+'?background=plain&mode=infrastructure&language=en&stations=1&names=1&relief=0&trackCounts=0&detail=0&autoGlobe=0#6.7/'+lat+'/'+lon,{waitUntil:'domcontentloaded'});
 const has=async(w)=>p.waitForFunction(word=>sampleMapInk().marks.includes(word),w,{timeout:11000});
 const sample=()=>p.evaluate(()=>sampleMapInk());
 const out={browser:b.version(),seam,candidate:Boolean(process.env.CANDIDATE),noName};
 try{
  await p.waitForSelector('canvas.atlas-flat-preview',{state:'visible',timeout:12000});
  await has(words.provider);
  for(let i=0;i<30&&held===0;i++)await new Promise(r=>setTimeout(r,100));
  assert.ok(held>0,'held z8 naming source request');
  out.pending=await sample();
  assert.ok(!out.pending.marks.includes(words.curated));
  admit();
  if(noName){
    for(let i=0;i<100&&failures===0;i++)await new Promise(r=>setTimeout(r,50));
    assert.ok(failures>0,'the held naming response actually failed');
    await p.locator('canvas.atlas-flat-preview').press('ArrowRight');
    await p.waitForFunction(x=>sampleMapInk().c!==x,out.pending.c);
    await has(words.provider);
    out.failedName=await sample();
    assert.ok(!out.failedName.marks.includes(words.curated));
    assert.ok(out.failedName.marks.includes(words.distinct));
    console.log(JSON.stringify({...out,tiles:requested.length},null,2));
  } else {
  await has(words.curated);
  out.admitted=await sample();
  const c=p.locator('canvas.atlas-flat-preview');
  await c.press('ArrowRight');
  await p.waitForFunction(x=>sampleMapInk().seq>x,out.admitted.seq);
  await has(words.curated);
  out.panned=await sample();
  await c.press('+');
  await p.waitForFunction(x=>sampleMapInk().seq>x,out.panned.seq);
  await has(words.provider);
  out.zoomed=await sample();
  assert.ok(!out.zoomed.marks.includes(words.curated),'above the source threshold only provider label paints');
  assert.ok(out.zoomed.marks.includes(words.distinct));
  assert.deepEqual(errs,[]);
  assert.ok(out.admitted.marks.includes(words.distinct),'other typed identity survives');
  assert.equal(out.admitted.marks.includes(words.provider),seam&&!process.env.CANDIDATE,'provider fallback suppresses only the accepted matching representation');
  assert.equal(out.panned.marks.includes(words.provider),seam&&!process.env.CANDIDATE);
  console.log(JSON.stringify({...out,tiles:requested.length},null,2));
  }
 }catch(e){console.log(JSON.stringify({...out,latest:await sample(),held,errs,requests:requested.slice(-25)}));throw e;}
}finally{admit();await b.close();await new Promise(r=>server.close(r));}
