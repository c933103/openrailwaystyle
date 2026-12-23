// Exact browser regression against the generated Atlas MapLibre distribution.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import vtpbf from 'vt-pbf';
import '../styles/pbf-utf8.mjs';
import {launchBrowser} from './browser.mjs';
import {readPackagedMapLibreAssets} from './packaged-maplibre-fixture.mjs';
import {restoreAtlas10} from '../tests/fixtures/maplibre-historical.mjs';
import {MAPLIBRE_BACKPORT} from '../styles/map-controls.mjs';
const {script}=await readPackagedMapLibreAssets();
const packaged=readFileSync(new URL('../styles/'+script,import.meta.url));
const vendor=process.env.ATLAS_WORKER_ENCODING_BASELINE==='1'?restoreAtlas10(packaged):packaged;
const codepoints=[[0x31350],[0x31350,0xe0100],[0x2eda5,0xe0101],[0x2a700],[0x32430],[0x41,0x180e,0x182e],[0x41,0xfffd,0x5a],[0x10000,0x10ffff]];
const labels=codepoints.map(x=>String.fromCodePoint(...x));
const x0=1120,y0=1056, coordinates=labels.map((_,i)=>[x0+i*29,y0+i*27]);
const sha=x=>createHash('sha256').update(x).digest('hex');
(async()=>{
 const tile=Buffer.from(vtpbf.fromGeojsonVt({stations:{features:labels.map((name,i)=>({id:i+1,type:1,geometry:[coordinates[i]],tags:{name,ordinal:i,kind:'rail'}}))}},{version:2}));
 const requests=[];
 const server=createServer((req,res)=>{
   requests.push(req.url);
   if(req.url==='/')res.end('<style>html,body,#map{width:100%;height:100%;margin:0}</style><div id="map"></div>');
   else if(req.url==='/vendor.js'){res.setHeader('Content-Type','text/javascript');res.end(vendor);}
   else if(req.url==='/tiles/0/0/0.pbf'){res.setHeader('Content-Type','application/x-protobuf');res.end(tile);}
   else {res.writeHead(404);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 let b;
 try{
   b=await launchBrowser({executablePath:process.env.ATLAS_TEST_BROWSER||undefined});
   const page=await b.newPage({viewport:{width:900,height:700}});

   await page.goto(origin);await page.addScriptTag({url:origin+'/vendor.js'});
   const rows=[];
   for(const mode of ['direct','overzoom','geojson']){
     rows.push(await page.evaluate(async ({mode,coordinates,labels})=>{
       const geo=mode==='geojson';
       function inverse(x,y) {return [360*x/4096-180,Math.atan(Math.sinh(Math.PI*(1-2*y/4096)))*180/Math.PI];}
       const center=inverse(1220,1150);
       const fixture=geo
         ? {type:'geojson',data:{type:'FeatureCollection',features:labels.map((name,i)=>({
           type:'Feature',id:i+1,properties:{name,ordinal:i,kind:'rail'},
           geometry:{type:'Point',coordinates:inverse(...coordinates[i])},
         }))}}
         : {type:'vector',maxzoom:0,tiles:[location.origin+'/tiles/{z}/{x}/{y}.pbf']};
       const sourceLayer=geo?{}:{'source-layer':'stations'};
       const map=new maplibregl.Map({container:'map',center,zoom:3,attributionControl:false,renderWorldCopies:false,...(mode==='overzoom'?{experimentalZoomLevelsToOverscale:4}:{}),style:{version:8,sources:{fixture},layers:[{id:'p',type:'circle',source:'fixture',...sourceLayer,paint:{'circle-radius':9,'circle-color':'#e21c21'}}]}});
       const errors=[];map.on('error',e=>errors.push(String(e.error)));
       await Promise.race([new Promise(resolve=>map.once('idle',resolve)),new Promise((_,reject)=>setTimeout(()=>reject(Error(JSON.stringify(errors))),14000))]);
       const project=c=>{const p=map.project(c);return [p.x,p.y];};
       const summary=fs=>[...new Map(fs.map(f=>{const {name,...rest}=f.properties;return [f.id,{id:f.id,name:[...name].map(c=>c.codePointAt(0)),...rest,point:project(f.geometry.coordinates)}];})).values()].sort((a,b)=>a.id-b.id);
       const source=summary(map.querySourceFeatures('fixture',geo?{}:{sourceLayer:'stations'})), render=summary(map.queryRenderedFeatures({layers:['p']}));
       const expectedPoints=coordinates.map(c=>project(inverse(...c)));
       const manager=map.style.tileManagers.fixture;
       const canonical=[...manager._inViewTiles.getAllTiles()].map(t=>t.tileID.canonical.z);
       map.remove();return {mode,canonical,source,render,expectedPoints,errors};
     },{mode,coordinates,labels}));
   }
   console.log(JSON.stringify({version:b.version(),vendorSha256:sha(vendor),tileSha256:sha(tile),requests,rows},null,2));
   for(const row of rows){
     assert.deepEqual(row.errors,[]);assert.ok(row.canonical.includes(row.mode==='direct'?0:3));
     for(const fs of [row.source,row.render]){
       assert.equal(fs.length,labels.length);
       fs.forEach((f,i)=>{assert.equal(f.id,i+1);assert.equal(f.ordinal,i);assert.equal(f.kind,'rail');assert.deepEqual(f.name,codepoints[i]);
       assert.ok(Math.hypot(f.point[0]-row.expectedPoints[i][0],f.point[1]-row.expectedPoints[i][1])<1.5);});
     }
   }
   assert.equal(sha(vendor),MAPLIBRE_BACKPORT.sha256);
   assert.ok(requests.filter(x=>x.startsWith('/tiles')).length>=2);
 }finally{if(b)await b.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exit(1);});
