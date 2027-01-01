import {styleFixture} from './checks/style-fixture.mjs';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from './browser.mjs';
import {createPreviewServer} from './serve.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {flatCamera} from '../styles/flat-camera.mjs';
import {stationMarkerDiameter} from '../styles/map-model.mjs';
const dpr=Number(process.env.ATLAS_DPR||1);
const engine=process.argv.includes('--firefox')?'firefox':'chromium';
const canvas=process.argv.includes('--canvas'),baseline=process.argv.includes('--baseline');
// Preserve the production stationMed source ID while denying the world
// archive. Otherwise this fixture would not exercise fallback admission.
const provider=process.argv.includes('--healthy-midzoom');
const label=provider?'station-stationMed-dots':'station-stations-dots';
const source=provider?'stationMed':'fixtureDensity',z=provider?7.5:17.15,viewport={width:860,height:640};
const worlds=[
 {name:'dense',center:[1.5,8],pixels:[[214,220],[221,223],[430,320],[640,415]]},
 {name:'sparse',center:[4.5,8],pixels:[[214,220],[430,320],[640,415]]},
 {name:'mixed',center:[7.5,8],pixels:[[214,220],[221,223],[430,320],[640,415],[750,450]]},
];
// A required detail tile at the western edge is unavailable. Its close
// pair is also absent from the stale coarser fallback, not an empty tile.
const partial={name:'partial',center:[7.5,10],pixels:[[28,220],[35,223],[430,320],[640,415],[750,450]]};
const camera=flatCamera({center:partial.center,zoom:z,...viewport});
const [failureLon,failureLat]=camera.unproject(partial.pixels[0]);
const failedTile=[16,Math.floor((failureLon+180)*65536/360),
 Math.floor((1-Math.asinh(Math.tan(failureLat*Math.PI/180))/Math.PI)*32768)].join('/');
const partialIds=partial.pixels.slice(2).map((_,i)=>'node-'+(1062+i));
const geometry=[...worlds,partial].flatMap(({center,pixels},j)=>{
 const camera=flatCamera({center,zoom:z,...viewport});
 return pixels.map((pixel,i)=>({
  type:'Feature',id:1000+j*20+i,properties:{id:'node-'+(1000+j*20+i),feature:'station',name:'fixture'},
  geometry:{type:'Point',coordinates:camera.unproject(pixel)}
 }));
});
const layer=provider?'standard_railway_text_stations_med':'standard_railway_text_stations';
const index=geojsonvt({type:'FeatureCollection',features:geometry.filter(f=>f.id!==1060&&f.id!==1061)},{maxZoom:16,indexMaxZoom:8,indexMaxPoints:0,buffer:64});
const root=process.env.ATLAS_STATION_STYLE_DIR||'styles';
const style=JSON.parse(await readFile(root+'/world.style.json','utf8'));
const preview=createPreviewServer({root});
let providerTiles=0,worldUnavailable=0;
style.layers.find(l=>l.id===label).source=source;
let failureCount=0;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://127.0.0.1/').pathname;
 if(path==='/')return res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end(fixture.html);
 if(path==='/world.style.json')return res.writeHead(200,{'content-type':'application/json'}).end(fixture.body);
 if(path==='/station-med-fixture.json')return res.writeHead(200,{'content-type':'application/json'}).end(
  JSON.stringify({tilejson:'3.0.0',minzoom:6,maxzoom:8,tiles:[origin+'/'+layer+'/{z}/{x}/{y}']}));
 if(path.startsWith('/'+layer+'/')){
  providerTiles++;
  if(!provider&&path.startsWith('/'+layer+'/'+failedTile)){
   failureCount++;
   return res.writeHead(503,{'content-type':'text/plain'}).end('synthetic required tile failure');
  }
  const tile=ormVectorFixture(path,{[layer]:index});
  return res.writeHead(200,{'content-type':tile.contentType}).end(tile.body);
 }
 preview.emit('request',req,res);
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
if(provider)style.sources[source].url=origin+'/station-med-fixture.json';
else style.sources[source]={type:'vector',tiles:[origin+'/'+layer+'/{z}/{x}/{y}'],minzoom:12,maxzoom:16};
const fixture=styleFixture(origin,await readFile(root+'/index.html','utf8'),style);
let browser;
const results=[];
try{
 const path=engine==='firefox'?process.env.FIREFOX_EXECUTABLE:process.env.CHROMIUM_EXECUTABLE;
 browser=await launchBrowser({engine,executablePath:path,
  ...(process.env.ATLAS_LOCAL_CHROMIUM&&engine==='chromium'?{args:['--no-zygote','--single-process','--in-process-gpu']}:{} )});
 const ctx=await browser.newContext({viewport,deviceScaleFactor:dpr});
 await installEmptyMapProviders(ctx,origin+'/',{firstParty:'network'});
 if(provider)await ctx.route('**/data/station-points/manifest.json*',route=>{
  worldUnavailable++;
  return route.fulfill({json:{complete:false}});
 });
 await ctx.addInitScript(useCanvas=>{
  if(useCanvas)localStorage.setItem('atlas_disable_webgl','1');
  const frames=[];window.stationDensityFrames=frames;
  const p=CanvasRenderingContext2D.prototype,o={arc:p.arc,stroke:p.stroke,clearRect:p.clearRect};
  p.clearRect=function(...v){
   if(this.canvas.classList.contains('atlas-flat-preview')){
    frames.push([]);if(frames.length>48)frames.shift();
   }
   return o.clearRect.apply(this,v);
  };
  p.arc=function(...v){if(this.canvas.classList.contains('atlas-flat-preview'))this.__stationDensityArc=v;return o.arc.apply(this,v)};
  p.stroke=function(...v){
   if(this.canvas.classList.contains('atlas-flat-preview')&&this.__stationDensityArc){
    const [x,y,r]=this.__stationDensityArc;
    if(this.strokeStyle==='#657571'&&frames.length)frames.at(-1).push([x,y,2*r+this.lineWidth]);
    this.__stationDensityArc=null;
   }
   return o.stroke.apply(this,v);
  };
 },canvas);
 const page=await ctx.newPage(),errors=[],panResults=[];
 page.on('pageerror',e=>errors.push(e.message));
 const read=macro=>page.evaluate(([useCanvas,label,w])=>{
  if(useCanvas){
   const frame=window.stationDensityFrames.at(-1)??[];
   return {dots:w.pixels.map(([x,y])=>frame.find(p=>Math.hypot(p[0]-x,p[1]-y)<(w.positionTolerance??2))?.[2]??null),found:frame.length};
  }
  const m=window.densityFixtureMap;
  if(!m||!m.getLayer(label))return null;
  const ids=[...new Set(m.queryRenderedFeatures({layers:[label]}).map(v=>v.properties.id))];
  const found=ids.length;
  if(w.expectedIds&&!w.expectedIds.every(id=>ids.includes(id)))return null;
  const settled=!w.expectedIds||m.isSourceLoaded('fixtureDensity');
  if(!settled&&!w.observeLoading)return null;
  return {...(w.observeLoading?{settled}:{}),dots:Array(found).fill(2*(m.getPaintProperty(label,'circle-radius')+m.getPaintProperty(label,'circle-stroke-width'))),found};
 },[canvas,label,macro]);
 const targetWidth=growth=>stationMarkerDiameter('infrastructure',z)*growth;
 const waitWidth=async(w,expected)=>{
  let sample;
  for(let tries=0;tries<100;tries++){
   sample=await read(w);
   if(sample?.found>=w.pixels.length&&sample.dots.every(x=>x!=null&&Math.abs(x-expected)<.12))break;
   await page.waitForTimeout(100);
  }
  if(!(sample?.found>=w.pixels.length&&sample.dots.every(x=>x!=null&&Math.abs(x-expected)<.12))){
   const view=await page.evaluate(()=>({fragment:location.hash,
    canvases:[...document.querySelectorAll('#map canvas')].map(c=>c.className),
    body:document.body.innerText.slice(0,350),style:window.densityFixtureMap?.isStyleLoaded(),zoom:window.densityFixtureMap?.getZoom()}));
   assert.fail(JSON.stringify({w:w.name,sample,expected,errors,view}));
  }
  return sample;
 };
 const snapshotStationPaint=async()=>canvas?
  page.locator('canvas.atlas-flat-preview').evaluate(e=>e.toDataURL('image/png')):
  'data:image/png;base64,'+(await page.locator('canvas.maplibregl-canvas').screenshot({timeout:9000})).toString('base64');
 const readRelativeStationPixels=async(w,expected)=>{
  // At this zoom a 1.75 CSS-px ring can have a maximum contrast below
  // the detail test's absolute threshold purely from subpixel coverage.
  // Prove the nearby pixels come from the station layer via an exact
  // current-view stations-off control, without changing product paint.
  const on=await snapshotStationPaint();
  let off;
  if(canvas){
   // Use a fresh document at the same fixture camera. A Canvas checkbox
   // can finish updating style/admission before its current picture is
   // replaced, so a new explicit URL is a better negative paint control.
   const p=await ctx.newPage();
   try {
    const url=new URL(page.url());
    url.searchParams.set('stations','0');
    url.hash='#'+z+'/'+w.center[1]+'/'+w.center[0];
    await p.goto(url.href,{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>document.querySelector('canvas.atlas-flat-preview')&&document.querySelector('#stations')?.checked===false);
    const surface=p.locator('canvas.atlas-flat-preview');
    let last,same=0;
    for(let tries=0;tries<65;tries++){
     const v=await surface.evaluate(e=>{
      const g=e.getContext('2d'),a=g.getImageData(Math.floor(e.width/2),Math.floor(e.height/2),1,1).data[3];
      return a===255?e.toDataURL('image/png'):null;
     });
     same=v&&v===last?same+1:0;last=v;
     if(same===4){off=v;break;}
     await p.waitForTimeout(75);
    }
    assert.ok(off,'off-view Canvas did not settle at the fixed camera');
    assert.deepEqual(await p.locator('canvas.maplibregl-canvas').count(),0,'off control must use Canvas');
   }finally{await p.close();}
   assert.equal(await page.locator('#stations').isChecked(),true,'negative document cannot change active station setting');
  }else{
   await page.locator('#stations').evaluate(e=>{if(e.checked)e.click()});
   for(let tries=0;tries<100;tries++){
    const sample=await read(w);
    if(sample&&sample.found===0)break;
    await page.waitForTimeout(60);
    if(tries===99)assert.fail('station toggle did not remove queryable stations');
   }
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   for(let tries=0;tries<25;tries++){
    off=await snapshotStationPaint();
    if(off!==on)break;
    await page.waitForTimeout(75);
   }
  }
  const witness=await page.evaluate(async([a,b])=>{
   const bitmap=async uri=>{
    const i=new Image();i.src=uri;await i.decode();
    const c=document.createElement('canvas');c.width=i.naturalWidth;c.height=i.naturalHeight;
    const x=c.getContext('2d');x.drawImage(i,0,0);return [c.width,c.height,x.getImageData(0,0,c.width,c.height).data];
   };
   const [[w,h,first],[w2,h2,last]]=await Promise.all([bitmap(a),bitmap(b)]);
   if(w!==w2||h!==h2)throw new Error('station on/off dimensions differ');
   const sx=w/860,sy=h/640;
   const measure=(cx,cy,half)=>{
    let pixels=0,peak=0;
    for(let y=Math.floor((cy-half)*sy);y<Math.ceil((cy+half)*sy);y++)
     for(let x=Math.floor((cx-half)*sx);x<Math.ceil((cx+half)*sx);x++){
      const i=4*(y*w+x), v=Math.abs(first[i]-last[i])+Math.abs(first[i+1]-last[i+1])+Math.abs(first[i+2]-last[i+2]);
      if(v>0)pixels++;peak=Math.max(peak,v);
     }
    return {pixels,peak};
   };
   return {marker:measure(430,320,4),background:measure(430,302,4)};
  },[on,off]);
  assert.ok(witness.marker.pixels>0&&witness.marker.peak>=12,JSON.stringify({w:w.name,witness}));
  assert.deepEqual(witness.background,{pixels:0,peak:0},'unrelated pixels do not change when hiding marker');
  if(!canvas){
   await page.locator('#stations').evaluate(e=>{if(!e.checked)e.click()});
   await waitWidth(w,expected);
  }
  return witness;
 };
 const readPixels=async()=>{
  const img=await page.locator(canvas?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas').screenshot({timeout:9000});
  return page.evaluate(async uri=>{
   const image=new Image();image.src=uri;await image.decode();
   const surface=document.createElement('canvas');
   surface.width=image.naturalWidth;surface.height=image.naturalHeight;
   const ctx=surface.getContext('2d');ctx.drawImage(image,0,0);
   const d=ctx.getImageData(0,0,surface.width,surface.height).data;
   const sx=surface.width/860,sy=surface.height/640, cx=430*sx,cy=320*sy;
   const at=(x,y)=>[...d.slice((y*surface.width+x)*4,(y*surface.width+x)*4+4)];
   const back=at(Math.floor(cx-10*sx),Math.floor(cy-10*sy));
   const points=[];
   for(let y=Math.floor(cy-9*sy);y<cy+9*sy;y++)
    for(let x=Math.floor(cx-9*sx);x<cx+9*sx;x++){
     const q=at(x,y);
     if(q[3]>210&&q.slice(0,3).reduce((sum,c,i)=>sum+Math.abs(c-back[i]),0)>42)points.push([x,y]);
    }
   if(!points.length)return {ink:0,width:0,height:0};
   const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
   return {ink:points.length,width:(Math.max(...xs)-Math.min(...xs)+1)/sx,height:(Math.max(...ys)-Math.min(...ys)+1)/sy};
  },'data:image/png;base64,'+img.toString('base64'));
 };
 const navigate=async(center)=>{
  const hash='#'+z+'/'+center[1]+'/'+center[0];
  await page.evaluate(next=>{location.hash=next},hash);
 };
 const start=worlds[0];
 await page.goto(origin+'/?mode=infrastructure&relief=0&inactive=0&labels=0&trackCounts=0&destinations=0&constraints=0#'+z+'/'+start.center[1]+'/'+start.center[0],{waitUntil:'domcontentloaded'});
 if(!canvas)await page.evaluate(async()=>{
  const app=await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src);
  Object.defineProperty(window,'densityFixtureMap',{get:()=>app.map});
 });
 for(const w of worlds){
  if(w!==start)await navigate(w.center);
  const expected=targetWidth(w.name==='sparse'&&!baseline?1.8:1);
  const sample=await waitWidth(w,expected);
  const pixel=provider?await readRelativeStationPixels(w,expected):await readPixels();
  if(!provider)assert.ok(pixel.ink>0&&pixel.width>0,JSON.stringify({w:w.name,pixel}));
  results.push({view:w.name,expected,...sample,pixel});
 }
 if(provider){
  assert.ok(providerTiles>0&&worldUnavailable>0,'exercise healthy medium tiles with the world archive unavailable');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({renderer:canvas?'canvas':'webgl',healthyMidzoom:true,providerTiles,worldUnavailable,results},null,2));
 } else {
  // Same-page camera navigation: move the close pair beyond the 48px
  // halo while keeping all three widely spaced stations visible. Returning
  // must shrink them back to the same diameter even with retained tiles.
  const mixedWorld=worlds.find(w=>w.name==='mixed');
  const mixedCamera=flatCamera({center:mixedWorld.center,zoom:z,...viewport});
  const panPixels=300;
  const shiftedCenter=mixedCamera.unproject([viewport.width/2+panPixels,viewport.height/2]);
  const shifted={name:'pan-away',pixels:mixedWorld.pixels.slice(2).map(([x,y])=>[x-panPixels,y])};
  await navigate(shiftedCenter);
  const away=await waitWidth(shifted,targetWidth(baseline?1:1.8));
  panResults.push({view:'pan-away',...away});
  await navigate(mixedWorld.center);
  const back=await waitWidth(mixedWorld,targetWidth(1));
  panResults.push({view:'pan-back',...back});
  // Exercise the ordinary pointer path separately from explicit links.
  await page.mouse.move(700,270);
  await page.mouse.down();
  await page.mouse.move(400,270,{steps:24});
  await page.waitForTimeout(220); // discard motion velocity before releasing
  await page.mouse.up();
  const drag=await waitWidth({...shifted,name:'drag-away',positionTolerance:14},targetWidth(baseline?1:1.8));
  panResults.push({view:'drag-away',...drag});
  await navigate(shiftedCenter); // leave a distinct fragment before returning
  await navigate(mixedWorld.center);
  const dragReturn=await waitWidth(mixedWorld,targetWidth(1));
  panResults.push({view:'drag-back',...dragReturn});
  // An "idle"/loaded signal with missing tiles is not full coverage. The
  // surviving authoritative points must keep their line-width marker paint.
  await navigate(partial.center);
  await page.waitForFunction(()=>location.hash.includes('/10/'));
  for(let n=0;!failureCount&&n<100;n++)await page.waitForTimeout(100);
  assert.ok(failureCount>0,'the unavailable required detail tile was not requested');
  const expectedPartial={...partial,pixels:partial.pixels.slice(2),expectedIds:partialIds};
  await waitWidth(expectedPartial,targetWidth(1));
  // Continue observing after the first compact frame: the regression only
  // expands once the renderer reports the errored tile as settled.
  // A parent may start loading after the first settled read. Check all
  // surviving IDs and widths even then, and restart the full settled window.
  let partialReceipt, settledSamples=0, samples=0;
  for(;samples<100&&settledSamples<16;samples++){
   await page.waitForTimeout(80);
   partialReceipt=await read({...expectedPartial,observeLoading:true});
   assert.ok(partialReceipt?.dots.every(x=>x!=null&&Math.abs(x-targetWidth(1))<.12),
    JSON.stringify({view:'terminal-tile-must-not-grow',failureCount,partialReceipt}));
   settledSamples=partialReceipt.settled===false?0:settledSamples+1;
  }
  assert.equal(settledSamples,16,JSON.stringify({view:'terminal-coverage-never-settled',samples,partialReceipt}));
  panResults.push({view:'failed-coverage',failureCount,samples,settledSamples,...partialReceipt});
  const sparseWorld=worlds.find(w=>w.name==='sparse');
  await navigate(sparseWorld.center);
  const recovered=await waitWidth({...sparseWorld,expectedIds:sparseWorld.pixels.map((_,i)=>'node-'+(1020+i))},targetWidth(baseline?1:1.8));
  panResults.push({view:'failed-tile-no-longer-required',...recovered});

  const [dense,sparse,mixed]=results.map(r=>r.pixel.width);
  assert.ok(Math.abs(mixed-dense)<=1,JSON.stringify(results));
  assert.ok(baseline?Math.abs(sparse-dense)<=1:sparse-dense>=2,JSON.stringify(results));
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({renderer:canvas?'canvas':'webgl',engine,version:browser.version(),baseline,dpr,zoom:z,results,panResults},null,2));
 }
}finally{
 await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
}
