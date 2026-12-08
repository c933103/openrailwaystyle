/* Packaged Atlas paint check for the local, paired Tavan Shar point/rail fixture.
 * No public tile traffic. Colors are measurement controls, not proposed styles.
 */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import geojsonvt from 'geojson-vt';
import encode from 'vt-pbf';
import {selectDecodedAnchor,stationLayer,lineLayer} from './decoded-anchor-proof.mjs';
import {launchBrowser} from '../../../scripts/browser.mjs';
import {createPreviewServer} from '../../../scripts/serve.mjs';
import {installEmptyMapProviders} from '../../../scripts/browser-renderer-fixture.mjs';
import {ormVectorFixture} from '../../../scripts/orm-vector-fixture.mjs';

const f=JSON.parse(await readFile(new URL('./tavan-public-receipt.json',import.meta.url),'utf8'));
const verdict=process.argv.includes('--canvas')?'canvas':'webgl';
const assembly='1'.repeat(64), stationSha256='2'.repeat(64);
const scenario=[
 {name:'platform-z16',z:16,corrected:false,protect:false},
 {name:'typed-stop-z16',z:16,gate:true,protect:false},
 {name:'typed-stop-simplified-z12',z:12,corrected:true,protect:false},
 {name:'typed-stop-protected-z12',z:12,gate:true,protect:true},
 {name:'protected-but-stale-z12',z:12,gate:true,protect:true,stale:true},
 {name:'gated-simplified-z12',z:12,gate:true,protect:false},
];
const line=(way,role,protect)=>{
 const nodes=f.ways[way].localOrderedNodes, arr=nodes.map(([,xy])=>xy);
 const i=nodes.findIndex(([id])=>'node-'+id===f.stop.id);
 return {type:'Feature',properties:{role,way,id:way,atlas_assembly:assembly,atlas_way_version:f.ways[way].version,atlas_stop_id:f.stop.id,atlas_stop_version:f.stop.version},geometry:protect&&i>0&&i<arr.length-1
  ?{type:'MultiLineString',coordinates:[arr.slice(0,i+1),arr.slice(i)]}
  :{type:'LineString',coordinates:arr}};
};
const indexes=scenario.map(o=>geojsonvt({type:'FeatureCollection',features:[
 line('way-591658179','rail',o.protect),line('way-910015052','parallel',false),
 {type:'Feature',id:10073768618,properties:{id:f.station.id,osm_type:'node',osm_id:'10073768618',role:'station',feature:'halt',atlas_assembly:assembly,atlas_snapshot:stationSha256,atlas_station_version:f.station.version},
 geometry:{type:'Point',coordinates:o.corrected?f.stop.coordinates:f.station.coordinates}},
]},{maxZoom:16,extent:4096,indexMaxZoom:7,indexMaxPoints:0,tolerance:3,buffer:64}));
const baseStyle=JSON.parse(await readFile('styles/world.style.json','utf8'));
const html=await readFile('styles/index.html');
const preview=createPreviewServer({root:'styles'});
const colors={rail:'#13b9f1',parallel:'#ff9733',station:'#ee1177'};
const layers=Object.entries(colors).map(([role,color])=>({
 type:role==='station'?'circle':'line',id:'fixture-served-'+role,source:'fixtureServedStation','source-layer':'fixture_anchors',
 filter:['==',['get','role'],role],paint:role==='station'?{'circle-color':color,'circle-radius':3}:{'line-color':color,'line-width':2.5},
}));
let idx=0;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
 if(path==='/world.style.json'){
  const {z}=scenario[idx];
  const style={...baseStyle,sources:{...baseStyle.sources,fixtureServedStation:{type:'vector',tiles:[origin+'/fixture_anchors/{z}/{x}/{y}'],minzoom:z,maxzoom:z}},layers:[...baseStyle.layers,...layers]};
  return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(style));
 }
 if(path.startsWith('/fixture_anchors/')){
  const raw=indexes[idx];
  const getTile=(...args)=>{
   const t=raw.getTile(...args);
   if(!t)return t;
   let features=t.features;
   if(scenario[idx].protect)features=features.map(ft=>{
    if(ft.type!==2||ft.tags.role!=='rail')return ft;
    const joined=[];
    for(const line of ft.geometry){
     const end=joined.at(-1)?.at(-1),start=line[0];
     if(end&&start&&end[0]===start[0]&&end[1]===start[1])joined.at(-1).push(...line.slice(1));
     else joined.push(line.slice());
    }
    return {...ft,geometry:joined};
   });
   if(scenario[idx].gate&&!process.argv.includes('--baseline')){
    const [z,x,y]=args, tile={z,x,y};
    const getBytes=(key,features)=>encode.fromGeojsonVt({[key]:{features}},{extent:4096,version:2});
    const passedRail=features.filter(ft=>ft.type===2).map(ft=>scenario[idx].stale
      ?{...ft,tags:{...ft.tags,atlas_way_version:ft.tags.atlas_way_version+1}}:ft);
    const station=features.filter(ft=>ft.type===1);
    // Also paint the rail feature properties used in the proof; geometry stays
    // unchanged in the stale case so a nearest-line rule cannot pass.
    features=[...passedRail,...station];
    const anchor=selectDecodedAnchor({
     renderer:verdict,key:f.station.id,
     expected:{tile,assembly,stationSha256},
     stationTile:getBytes(stationLayer,station),
     painted:{tile,assembly,bytes:getBytes(lineLayer,passedRail)},
     anchor:{...f.station,stationVersion:f.station.version,stop:f.stop.id,stopVersion:f.stop.version,
      coordinates:f.stop.coordinates,ways:['way-591658179'],wayVersions:{'way-591658179':f.ways['way-591658179'].version},assembly,stationSha256},
    });
    if(anchor?.reason==='verified-protected-vertex'){
     features=features.map(ft=>ft.type===1&&ft.tags.id===f.station.id?{...ft,geometry:[anchor.display]}:ft);
    }
   }
   return {...t,features};
  };
  const tile=ormVectorFixture(path,{fixture_anchors:{getTile}});
  return res.writeHead(200,{'content-type':tile.contentType}).end(tile.body);
 }
 preview.emit('request',req,res);
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const box={width:860,height:640};
const receipts=[];
let browser;
try {
 const engine=verdict==='canvas'&&(process.env.FIREFOX_EXECUTABLE||process.argv.includes('--firefox'))?'firefox':'chromium';
 browser=await launchBrowser({engine,executablePath:engine==='firefox'?process.env.FIREFOX_EXECUTABLE:process.env.CHROMIUM_EXECUTABLE,
 ...(process.env.ATLAS_LOCAL_CHROMIUM&&engine==='chromium'?{args:['--no-zygote','--single-process','--in-process-gpu']}:{} )});
 const context=await browser.newContext({viewport:box,deviceScaleFactor:1});
 await installEmptyMapProviders(context,origin+'/',{firstParty:'network'});
 await context.addInitScript(mode=>{
  window.atlasWebglRequested=0;
  if(mode==='canvas')localStorage.setItem('atlas_disable_webgl','1');
  const orig=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type,...a){
   if(type.startsWith('webgl'))window.atlasWebglRequested++;
   return orig.call(this,type,...a);
  };
 },verdict);
 const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const [lon,lat]=f.stop.coordinates;
 const selector=verdict==='canvas'?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas';
 const measure=async (canvas,stage)=>{
  let last;
  for(let i=0;i<20;i++){
   const image=await canvas.screenshot({timeout:10000});
   last=await page.evaluate(async dataUrl=>{
    const img=new Image();img.src=dataUrl;await img.decode();
    const pix=document.createElement('canvas');pix.width=img.naturalWidth;pix.height=img.naturalHeight;
    const g=pix.getContext('2d');g.drawImage(img,0,0);
    const d=g.getImageData(0,0,pix.width,pix.height).data;
    const bucket={station:[],rail:[],parallel:[]};
    const colors={station:[238,17,119],rail:[19,185,241],parallel:[255,151,51]};
    for(let y=0;y<pix.height;y++)for(let x=0;x<pix.width;x++){
     const k=(y*pix.width+x)*4,[r,g,b,a]=[d[k],d[k+1],d[k+2],d[k+3]];
     if(a<200)continue;
     for(const [key,[R,G,B]] of Object.entries(colors))
      if(Math.abs(r-R)+Math.abs(g-G)+Math.abs(b-B)<38)bucket[key].push([x,y]);
    }
    const mean=a=>a.reduce((t,v)=>t+v,0)/a.length;
    const mx=mean(bucket.station.map(([x])=>x)),my=mean(bucket.station.map(([,y])=>y));
    const projected=b=>{
     const a=b.filter(([x])=>Math.abs(x-mx)>7&&Math.abs(x-mx)<30);
     const l=a.filter(([x])=>x<mx),r=a.filter(([x])=>x>mx);
     if(!l.length||!r.length)return null;
     const xl=mean(l.map(([x])=>x)),xr=mean(r.map(([x])=>x)),yl=mean(l.map(([,y])=>y)),yr=mean(r.map(([,y])=>y));
     return yl+(yr-yl)*(mx-xl)/(xr-xl);
    };
    const railY=projected(bucket.rail),mainY=projected(bucket.parallel);
    return {mx,my,railError:railY===null?null:Math.abs(my-railY),parallelError:mainY===null?null:Math.abs(my-mainY),
     counts:Object.fromEntries(Object.entries(bucket).map(([k,v])=>[k,v.length])),webgl:window.atlasWebglRequested};
   },'data:image/png;base64,'+image.toString('base64'));
   if(last.counts.station>12&&last.counts.rail>100&&last.counts.parallel>100&&last.railError!==null&&last.parallelError!==null){
    if(process.env.ATLAS_STATION_PAINT_DIR)
     await writeFile(join(process.env.ATLAS_STATION_PAINT_DIR,verdict+'-'+scenario[idx].name+'-'+stage+'.png'),image);
    return {...last,stage,scenario:scenario[idx].name};
   }
   await page.waitForTimeout(250);
  }
  throw Error(JSON.stringify({stage,scenario:scenario[idx],last,errors}));
 };
 if(process.env.ATLAS_STATION_PAINT_DIR)await mkdir(process.env.ATLAS_STATION_PAINT_DIR,{recursive:true});
 for(idx=0;idx<scenario.length;idx++){
  await page.goto(origin+'/?fixture='+idx+'&mode=infrastructure&relief=0&names=0&stations=1&transport=0&destinations=0&constraints=0#17.3/'+lat+'/'+lon);
  const canvas=page.locator(selector);await canvas.waitFor({timeout:16000});
  receipts.push(await measure(canvas,'initial'));
  if([1,3,4,5].includes(idx)){
   await page.mouse.move(440,320);await page.mouse.down();await page.mouse.move(504,345,{steps:6});await page.mouse.up();
   await page.waitForTimeout(350);receipts.push(await measure(canvas,'pan'));
  }
 }
 // The exact same pixels are used for the controls and alternatives; metrics
 // distinguish position from label and provider acceptance.
 console.log(JSON.stringify({renderer:verdict,engine,version:browser.version(),receipts},null,2));
 const sel=s=>receipts.filter(x=>x.scenario===s);
 assert.ok(sel('platform-z16')[0].railError>3);
 assert.ok(sel('typed-stop-simplified-z12')[0].railError>5);
 for(const r of [...sel('protected-but-stale-z12'),...sel('gated-simplified-z12')]){
  assert.ok(r.railError>3&&r.parallelError>9,JSON.stringify(r));
 }
 for(const r of [...sel('typed-stop-z16'),...sel('typed-stop-protected-z12')]){
  assert.ok(r.railError<1.75&&r.parallelError>9,JSON.stringify(r));
 }
 assert.ok(receipts.every(x=>verdict==='canvas'?x.webgl===0:x.webgl>0));
 assert.deepEqual(errors,[]);
}finally{
 await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
}
