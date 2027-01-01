// Full application, real Canvas gesture lifecycle, synthetic providers only.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from './browser.mjs';
import {createPreviewServer} from './serve.mjs';
import {observeFlatFrames} from './checks/flat-frame-observer.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
const server=createPreviewServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
const point=(x,y)=>[x,y], feature=(type,coordinates,properties)=>({type:'Feature',geometry:{type,coordinates},properties});
const tile=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:18,extent:4096,buffer:64});
const station=[.011,-.011], rails=Array.from({length:2},(_,i)=>feature('LineString',[point(-.2,-.011+i*.00004),point(.4,-.011+i*.00004)],{osm_id:i+487,feature:'rail',railway:'rail',state:'present',usage:'main'}));
const vector={
 railway_line_high:tile(rails),
 standard_railway_text_stations:tile([feature('Point',station,{osm_id:542,feature:'station',railway:'station',state:'present',station:'train',station_size:'large',name:'MotionStop'})]),
 standard_railway_grouped_station_areas:tile([feature('Polygon',[[[.01,-.012],[.012,-.012],[.012,-.010],[.01,-.010],[.01,-.012]]],{osm_id:630})])
};
const browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
const out=[];
try {
 for(const [width,height] of [[1024,720],[450,800]]){
  const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'});
  const phase={name:'cold'}, reads=[], errors=[];
  await installEmptyMapProviders(ctx,base);
  await ctx.route('https://openrailwaymap.app/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(/\/\d+\/\d+\/\d+$/.test(path))reads.push({phase:phase.name,path,group:path.includes('standard_railway_grouped_station_areas')});
   return route.fulfill(ormVectorFixture(path,vector,undefined,{emptyLayers:true})??{status:404,body:''});
  });
  await ctx.addInitScript(observeFlatFrames);
  await ctx.addInitScript(()=>{
   localStorage.setItem('atlas_disable_webgl','1');
   const p=CanvasRenderingContext2D.prototype,f=p.fillText;
   window.motionLabels=0;window.motionTextInFrame=0;window.motionFrames=[];
   window.onAtlasFixtureFrame=()=>{window.motionTextInFrame=0;if(window.markMotion)window.motionFrames.push(performance.now());};
   p.fillText=function(s,...args){if(this.canvas.matches('canvas.atlas-flat-preview')&&s==='2'){window.motionLabels++;window.motionTextInFrame++;}return f.call(this,s,...args);};
  });
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'?background=plain&mode=infrastructure&language=en&relief=0&trackCounts=1&detail=0&stations=0&names=0&transport=0&destinations=0&constraints=0#14/-.011/.011',{waitUntil:'domcontentloaded'});
  const canvas=page.locator('canvas.atlas-flat-preview');
  await canvas.waitFor({timeout:20000});
  await page.waitForFunction(()=>window.motionTextInFrame>0,null,{timeout:10000});
  const coldText=await page.evaluate(()=>window.motionLabels);
  const from=await page.locator('#map').getAttribute('data-flat-center');
  const [sx,ex,sy]=await canvas.evaluate(el=>{
    const r=el.getBoundingClientRect();let best=null;
    for(const fy of [.38,.45,.53,.62,.70]) {
      const y=Math.round(r.top+r.height*fy),xs=[];
      for(let i=2;i<=18;i++){
        const x=Math.round(r.left+r.width*i/20);
        if(document.elementFromPoint(x,y)===el)xs.push(x);
      }
      if(xs.length>1&&(!best||xs.at(-1)-xs[0]>best[0]-best[1]))best=[xs.at(-1),xs[0],y];
    }
    if(!best||best[0]-best[1]<r.width*.45)throw Error('Could not find two unobstructed native map drag points');
    return best;
  });
  await page.waitForTimeout(300);
  phase.name='drag';await page.evaluate(()=>{window.markMotion=true;});
  await page.mouse.move(sx,sy);await page.mouse.down();await page.mouse.move(ex,sy,{steps:26});await page.evaluate(()=>{window.markMotion=false;});await page.waitForTimeout(240);
  const freshGroups=()=>reads.filter(x=>x.phase==='drag'&&x.group).length;
  assert.equal(freshGroups(),0,width+'px: new auxiliary station-halo reads must wait for Canvas drag release');
  assert.ok(reads.some(x=>x.phase==='drag'&&x.path.startsWith('/railway_signals/')),
    width+'px: ordinary map requests must continue during a drag');
  phase.name='after drag';await page.mouse.up();
  await page.waitForTimeout(600);
  assert.ok(reads.some(x=>x.phase==='after drag'&&x.group),
    width+'px: viewport release must resume newly demanded auxiliary reads');
  const panned=await page.locator('#map').getAttribute('data-flat-center');assert.notEqual(panned,from);
  phase.name='return';await page.mouse.move(ex,sy);await page.mouse.down();await page.mouse.move(sx,sy,{steps:26});await page.mouse.up();
  await page.waitForFunction(()=>window.motionTextInFrame>0,null,{timeout:6000});
  await page.waitForTimeout(500);
  const finalCounts=await page.evaluate(()=>({total:window.motionLabels,inFrame:window.motionTextInFrame,frameDeltas:window.motionFrames.slice(1).map((t,i)=>+(t-window.motionFrames[i]).toFixed(2))}));
  const end=await page.locator('#map').getAttribute('data-flat-center');
  assert.ok(end.split(',').every((v,i)=>Math.abs(Number(v)-Number(from.split(',')[i]))<1e-5));
  assert.ok(finalCounts.inFrame>0);assert.deepEqual(errors,[]);
  const counts=Object.fromEntries(Object.entries(Object.groupBy(reads,r=>r.phase)).map(([k,a])=>[k,{derivedGroups:a.filter(x=>x.group).length,other:a.filter(x=>!x.group).length}]));
  assert.ok(!reads.some(x=>x.phase==='return'&&x.group),
    width+'px: warm return must not re-fetch an already complete station halo');
  out.push({width,height,counts,coldText,finalCounts,errors,from,panned,end,reads});
  await ctx.close();
 }
 console.log(JSON.stringify(out.map(({reads,...r})=>r),null,2));
 await mkdir('browser-review',{recursive:true});
 await writeFile('browser-review/canvas-track-motion.json',JSON.stringify(out,null,2)+'\n');
} finally {await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
