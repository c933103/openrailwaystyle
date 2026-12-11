import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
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
style.transition={duration:0,delay:0};
const preview=createPreviewServer({root});
let providerTiles=0,worldUnavailable=0;
style.layers.find(l=>l.id===label).source=source;
let failureCount=0;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://127.0.0.1/').pathname;
 if(path==='/world.style.json'){
  if(provider)style.sources[source].url=origin+'/station-med-fixture.json';
  else style.sources[source]={type:'vector',tiles:[origin+'/'+layer+'/{z}/{x}/{y}'],minzoom:12,maxzoom:16};
  return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(style));
 }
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
  if(w.expectedIds&&(!w.expectedIds.every(id=>ids.includes(id))||!m.isSourceLoaded('fixtureDensity')))return null;
  return {dots:Array(found).fill(2*(m.getPaintProperty(label,'circle-radius')+m.getPaintProperty(label,'circle-stroke-width'))),found};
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
  const app=await import(document.querySelector('script[type="module"]').src);
  Object.defineProperty(window,'densityFixtureMap',{get:()=>app.map});
 });
 const out=process.env.ATLAS_EVIDENCE;
 await mkdir(out,{recursive:true});
 const corpus=[];
 for(const w of [worlds[0]]){
   if(w!==start)await navigate(w.center);
   const expected=targetWidth(w.name==='sparse'&&!baseline?1.8:1);
   const width=await waitWidth(w,expected);
   const id=w.name==='dense'?'node-1002':'node-1021';
   await page.evaluate(([label,id,railColor])=>{
     const m=window.densityFixtureMap;
     const f=m.queryRenderedFeatures({layers:[label]}).find(f=>f.properties.id===id);
     if(!f)throw Error('No station witness '+id);
     const [x,y]=f.geometry.coordinates;
     const geom={type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[[x-.6,y],[x+.6,y]]}};
     const src=m.getSource('contrast-rail-fixture');
     if(!src){m.addSource('contrast-rail-fixture',{type:'geojson',data:geom});
       m.addLayer({id:'contrast-rail-fixture',source:'contrast-rail-fixture',type:'line',paint:{'line-width':1.75,'line-color':railColor}},label);}
     else src.setData(geom);
   },[label,id,process.env.ATLAS_RAIL_COLOR??'#d7191c']);
   for(const [a,b] of [[0,0],[.48,0],[0,.48],[.48,.48]]){
     await page.evaluate(([center,dx,dy])=>{
       const m=window.densityFixtureMap,w=m.project(center);
       m.jumpTo({center:m.unproject([w.x+dx,w.y+dy])});
     },[w.center,a,b]);
     for(const tone of ['paper','dark']) for(const offset of [null,0,2.5]){
       const bg=tone==='paper'?'#f2f1e9':'#28333b';
       await page.evaluate(async ([label,bg,expected,offset,treatment,rail])=>{
        const m=window.densityFixtureMap;
        m.setPaintProperty('background','background-color-transition',{duration:0,delay:0});
        m.setPaintProperty(label,'circle-stroke-opacity-transition',{duration:0,delay:0});
        m.setPaintProperty('background','background-color',bg);
        m.setPaintProperty(label,'circle-stroke-opacity',.88);
        m.setLayoutProperty('contrast-rail-fixture','visibility',offset===null?'none':'visible');
        m.setPaintProperty('contrast-rail-fixture','line-translate',[0,offset??0]);
        m.setPaintProperty('contrast-rail-fixture','line-color',rail);
        if(treatment==='dual'){
          m.setPaintProperty(label,'circle-opacity',1);
          m.setPaintProperty(label,'circle-stroke-opacity',1);
          m.setPaintProperty(label,'circle-color','#fffdf4');
          m.setPaintProperty(label,'circle-stroke-color','#202832');
          m.setPaintProperty(label,'circle-stroke-width',expected*.21);
          m.setPaintProperty(label,'circle-radius',expected*.29);
        }

        m.triggerRepaint();
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
       },[label,bg,expected,offset,process.env.ATLAS_TREATMENT??"hollow",process.env.ATLAS_RAIL_COLOR??"#747d86"]);
       for(let t=0;t<50;t++){if(await page.evaluate(()=>window.densityFixtureMap.areTilesLoaded()))break;await page.waitForTimeout(100);}
       const meta=await page.evaluate(([id,label])=>{
        const m=window.densityFixtureMap;
        const f=m.queryRenderedFeatures({layers:[label]}).find(f=>f.properties.id===id);
        if(!f)throw Error('panned witness absent '+id);
        const xy=m.project(f.geometry.coordinates);
        return {id,x:xy.x,y:xy.y,z:m.getZoom(),loaded:m.areTilesLoaded(),
          radius:m.getPaintProperty(label,'circle-radius'),stroke:m.getPaintProperty(label,'circle-stroke-width'),
          opacity:m.getPaintProperty(label,'circle-stroke-opacity')};
       },[id,label]);
       assert.ok(Math.abs(2*(meta.radius+meta.stroke)-expected)<.14,'marker size stayed correct after subpixel alignment');
       const key=[w.name,a,b,tone,offset??'none'].join('-');
       const canvas=page.locator('canvas.maplibregl-canvas');
       await canvas.screenshot({path:out+'/'+key+'-marker.png',timeout:8000});
       await page.evaluate(async label=>{
        const m=window.densityFixtureMap;
        m.setPaintProperty(label,'circle-stroke-opacity',0);m.setPaintProperty(label,'circle-opacity',0);m.triggerRepaint();
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
       },label);
       await canvas.screenshot({path:out+'/'+key+'-rail.png',timeout:8000});
       corpus.push({key,a,b,tone,offset,width,meta});
     }
   }
 }
 assert.ok(providerTiles>0&&worldUnavailable>0);
 assert.deepEqual(errors,[]);
 await writeFile(out+'/witness.json',JSON.stringify({dpr,providerTiles,worldUnavailable,corpus},null,2));
 console.log(JSON.stringify({dpr,baseline,providerTiles,worldUnavailable,cases:corpus.length}));

}finally{
 await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
}
