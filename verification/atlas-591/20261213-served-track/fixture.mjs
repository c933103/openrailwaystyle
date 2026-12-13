import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from '../../../scripts/browser.mjs';
import {createPreviewServer} from '../../../scripts/serve.mjs';
import {ormVectorFixture} from '../../../scripts/orm-vector-fixture.mjs';
import {installEmptyMapProviders} from '../../../scripts/browser-renderer-fixture.mjs';
import {flatCamera} from '../../../styles/flat-camera.mjs';
import {flatVectorTile} from '../../../styles/flat-vector.mjs';

const scene=process.env.ANCHOR_SCENE||'parallel';
const center=scene==='urban'?[139.756,35.681]:[106.8167,47.9086];
const viewport={width:880,height:580}, zoom=Number(process.env.ANCHOR_ZOOM||17.3);
const mode=process.env.ANCHOR_MODE||'webgl', arm=process.env.ANCHOR_ARM||'stock';
const out=process.env.ANCHOR_OUT;
await mkdir(out,{recursive:true});
const camera=flatCamera({center,zoom:17.3,...viewport});
const coordinate=([x,y])=>{let [lon,lat]=camera.unproject([x,y]);return [((lon+180)%360+360)%360-180,lat]};
const rows=[
  {id:'node-41',x:310,y:330,dy:-24,kind:'matched'},
  {id:'node-42',x:455,y:275,dy:24,kind:'stale'},
  {id:'node-43',x:620,y:340,dy:-24,kind:'ambiguous'},
];
const tracks=[], stations=[], anchors=[];
const make=(type,coordinates,properties,id)=>({type:'Feature',id,properties,geometry:{type,coordinates}});
for(const [i,row] of rows.entries()){
 const stop=coordinate([row.x,row.y]), near=coordinate([row.x,row.y+row.dy]);
 row.stop=stop;row.original=near;
 const trackId='way-'+(101+i), nearId='way-'+(201+i);
 tracks.push(make('LineString',[coordinate([row.x-40,row.y+3]),stop,coordinate([row.x+40,row.y+2])],
  {id:trackId,feature:'rail',usage:'main',state:'present',osm_version:3},101+i),
  make('LineString',[coordinate([row.x-40,row.y+row.dy]),near,coordinate([row.x+40,row.y+row.dy])],
  {id:nearId,feature:'rail',usage:'main',state:'present',osm_version:3},201+i));
 stations.push(make('Point',near,{id:row.id,osm_version:7,name:['А','Уртад өртөө','Б'][i],
  'name:mn-Mong':['ᠲᠠᠪᠤᠨ','ᠤᠷᠲᠠ','ᠪᠠᠶᠠᠨ'][i],feature:'station',state:'present',station_size:'normal',station:'train'},41+i));
 anchors.push({stationId:row.id,stationVersion:7,stopId:'node-'+(301+i),stopVersion:2,
   state:row.kind==='ambiguous'?'ambiguous':'explicit',trackId,trackVersion:row.kind==='stale'?2:3,stop});
}
// Proof admission in this synthetic producer only: the browser is unchanged.
const candidate=(station,a,lines)=> {
 const target=lines.filter(t=>t.properties.id===a.trackId&&t.properties.osm_version===a.trackVersion);
 if(a.state!=='explicit'||a.stationId!==station.properties.id||
   !Number.isSafeInteger(a.stationVersion)||a.stationVersion!==station.properties.osm_version||
   !Number.isSafeInteger(a.stopVersion)||a.stopVersion<=0||
   !Number.isSafeInteger(a.trackVersion)||a.trackVersion<=0||target.length!==1||
   !target[0].geometry.coordinates.some(p=>p[0]===a.stop[0]&&p[1]===a.stop[1]))return station;
 return {...station,geometry:{type:'Point',coordinates:a.stop}};
};
const selected=stations.map((station,i)=>arm==='stock'?station:candidate(station,anchors[i],tracks));
for (const invalid of [
  {...anchors[0],stationId:'way-41'}, {...anchors[0],stationVersion:6},
  {...anchors[0],stopVersion:undefined}, {...anchors[0],trackVersion:undefined},
  {...anchors[0],trackId:'way-999'}, {...anchors[0],stop:coordinate([309,330.2])},
]) assert.strictEqual(candidate(stations[0],invalid,tracks),stations[0]);
assert.strictEqual(candidate(stations[0],anchors[0],[...tracks,tracks[0]]),stations[0]);
assert.deepEqual(selected.map(f=>f.properties),stations.map(f=>f.properties));
assert.deepEqual(selected.slice(1),stations.slice(1));
const index=(features)=>geojsonvt({type:'FeatureCollection',features},{maxZoom:16,indexMaxZoom:8,extent:4096,buffer:64,tolerance:0});
const si=index(selected), ri=index(tracks);
const style=JSON.parse(await readFile('styles/world.style.json','utf8')), preview=createPreviewServer({root:'styles'});
style.sources.stationMajor.data={type:'FeatureCollection',features:[]};
const trail=new Set();
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://127.0.0.1').pathname;
 if(path==='/world.style.json')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(style));
 preview.emit('request',req,res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/';
const canvas=mode==='canvas';
const browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
try{
 const context=await browser.newContext({viewport,deviceScaleFactor:1,serviceWorkers:'block'});
 await installEmptyMapProviders(context,base,{firstParty:'network'});
 await context.route('https://openrailwaymap.app/**',route=>{
  const path=new URL(route.request().url()).pathname;
  const m=/^\/([^/]+)\/(\d+\/\d+\/\d+)(?:\.pbf)?$/.exec(path);
  if(!m)return route.fallback();
  const layers=m[1].split(',');
  if(layers.includes('standard_railway_text_stations'))trail.add('/fixtureStation/'+m[2]);
  if(layers.includes('railway_line_high'))trail.add('/fixtureRail/'+m[2]);
  return route.fulfill(ormVectorFixture(path,{standard_railway_text_stations:si,railway_line_high:ri}));
 });
 await context.addInitScript(canvas=>{
  if(!canvas)return;
  localStorage.setItem('atlas_disable_webgl','1');
  window.framesSeen=[];
  const p=CanvasRenderingContext2D.prototype,clear=p.clearRect,arc=p.arc,stroke=p.stroke;
  const flat=x=>x.canvas.classList.contains('atlas-flat-preview');
  p.clearRect=function(...v){if(flat(this)){framesSeen.push([]);if(framesSeen.length>20)framesSeen.shift();}return clear.apply(this,v);};
  p.arc=function(...v){if(flat(this))this.__stationFixtureArc=v;return arc.apply(this,v);};
  p.stroke=function(...v){if(flat(this)&&this.__stationFixtureArc){if(this.strokeStyle==='#657571')framesSeen.at(-1)?.push(this.__stationFixtureArc.slice(0,2));this.__stationFixtureArc=null;}return stroke.apply(this,v);};
 },canvas);
 const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on("console",m=>{if(m.type()==="error"||m.type()==="warning")console.error(m.text());});
 page.on("response",r=>{if(r.status()>=400&&r.url().startsWith(base)&&!r.url().includes("/data/"))console.error(r.status(),r.url());});
 page.on("requestfailed",r=>{if(r.url().startsWith(base))console.error(r.failure(),r.url());});
 await page.goto(`${base}?mode=infrastructure&relief=0&stations=1&names=1&transport=0&destinations=0&constraints=0#${zoom}/${center[1]}/${center[0]}`,{waitUntil:'domcontentloaded'});
 await page.waitForSelector(canvas?'canvas.atlas-flat-preview':'body[data-map-ready="true"]',{state:'attached',timeout:13000}).catch(async e=>{console.error(errors,await page.locator('body').innerText(),await page.locator('canvas').count());throw e});
 const layer='station-stations-dots',surface=page.locator('canvas.'+(canvas?'atlas-flat-preview':'maplibregl-canvas'));
 if(!canvas)await page.evaluate(async()=>{window.fixtureMap=(await import(document.querySelector('script[type=module]').src)).map});
 await page.locator("#collapse").click();
 const mapBox=await surface.boundingBox();
 const expected=flatCamera({center,zoom,width:mapBox.width,height:mapBox.height});
 const wanted=selected.map(s=>expected.project(s.geometry.coordinates));
 let measured;
 for(let i=0;i<85;i++){
  measured=await page.evaluate(({canvas,layer,wanted})=>{
   if(canvas)return wanted.map(p=>(framesSeen.at(-1)||[]).sort((a,b)=>Math.hypot(a[0]-p[0],a[1]-p[1])-Math.hypot(b[0]-p[0],b[1]-p[1]))[0]??null);
   const m=window.fixtureMap;
   const fs=m?.queryRenderedFeatures({layers:[layer]})??[];
   return [41,42,43].map(id=>{
    const f=fs.find(f=>f.properties.id==='node-'+id);
    if(!f)return null;
    const p=m.project(f.geometry.coordinates);
    return [p.x,p.y];
   });
  },{canvas,layer,wanted});
  if(measured.every((p,i)=>p&&Math.hypot(p[0]-wanted[i][0],p[1]-wanted[i][1])<1.4))break;
  await page.waitForTimeout(120);
 }
 await page.waitForTimeout(900); // freeze after density settling, not for admission
 await surface.screenshot({path:join(out,'paint.png')});
 assert.deepEqual(errors,[]);
 assert.ok([...trail].some(v=>v.startsWith('/fixtureRail/'))&&[...trail].some(v=>v.startsWith('/fixtureStation/')));
 assert.ok(measured.every((p,i)=>p&&Math.hypot(p[0]-wanted[i][0],p[1]-wanted[i][1])<1.4),
  JSON.stringify({scene,arm,mode,wanted,measured,trail:[...trail]}));
 // Re-read exact requested rail and marker MVT bytes with the production Canvas
 // source decoder. Measure the visible rail vertex, not unquantized OSM input.
 const get=(kind,id,target)=>{
  const layer=kind==='fixtureRail'?'railway_line_high':'standard_railway_text_stations';
  return [...trail].filter(p=>p.startsWith('/'+kind+'/')).flatMap(p=>{
   const [z,x,y]=p.split('/').slice(-3).map(Number);
   const buf=ormVectorFixture('/'+layer+'/'+[z,x,y].join('/'),{[layer]:kind==='fixtureRail'?ri:si}).body;
   const transform=expected.tileTransform({z,x,y,worldX:x+Math.round((center[0]+180)/360-x/2**z)*2**z});
   const [a,b,c,d,tx,ty]=transform;
   return flatVectorTile(buf).layer(layer).filter(f=>f.properties.id===id).flatMap(f=>f.paths.flatMap(path=>path.map(({x,y})=>
    [(a*x+c*y)/f.extent+tx,(b*x+d*y)/f.extent+ty])));
  }).sort((a,b)=>Math.hypot(a[0]-target[0],a[1]-target[1])-Math.hypot(b[0]-target[0],b[1]-target[1]))[0];
 };
 const evidence=rows.map((row,i)=>{
  const target=expected.project(row.stop), mv=get('fixtureStation',row.id,wanted[i]), rail=get('fixtureRail',anchors[i].trackId,target);
  assert.ok(mv&&rail,[row.id,scene,zoom,mode,arm]);
  const distance=Math.hypot(rail[0]-measured[i][0],rail[1]-measured[i][1]);
  if(row.kind==='matched'&&arm==='candidate')assert.ok(distance<.45,distance);
  else assert.ok(distance>zoom/2,distance);
  return {id:row.id,kind:row.kind,sourceCoordinate:row.original,mvtMarker:mv,servedRailVertex:rail,paintedMarker:measured[i],distance};
 });
 await writeFile(join(out,'receipt.json'),JSON.stringify({scene,zoom,mode,arm,trail:[...trail].sort(),evidence},null,2)+'\n');
}finally{await browser.close();server.close();}
