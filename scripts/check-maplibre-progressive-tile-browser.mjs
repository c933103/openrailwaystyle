// #588: deterministic hold/release gate for the packaged WebGL renderer.
// Based on the four-color witness in the immutable Dec 15 evidence.
// Default records/checks the existing dependency; --expect-geometry requires
// early rail, --expect-progressive also requires the independent fast label.
// Do not enable a candidate gate in required CI until its implementation exists.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import vtpbf from 'vt-pbf';
import {launchBrowser} from './browser.mjs';
import {readPackagedMapLibreAssets} from './packaged-maplibre-fixture.mjs';

const progressive=process.argv.includes('--expect-progressive');
const geometry=progressive||process.argv.includes('--expect-geometry');
const engine=process.env.ATLAS_BROWSER_ENGINE??'chromium';
const asset=await readPackagedMapLibreAssets();
const vendor=await readFile(new URL('../styles/'+asset.script,import.meta.url));
const glyph=await readFile(new URL('../tests/fixtures/browser-glyphs/0-255.pbf',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
const W=960,H=680,Z=6,S=2**Z*512;
const center=[8.4375,10];
const cx=(center[0]/360+.5)*S;
const cy=(.5-Math.log(Math.tan(Math.PI/4+center[1]*Math.PI/360))/(2*Math.PI))*S;
function xy(x,y){
 const u=cx+x-W/2,v=cy+y-H/2;
 return {u,v,lon:u*360/S-180,lat:Math.atan(Math.sinh(Math.PI*(1-2*v/S)))*180/Math.PI};
}
function makeRows(split){
 return [
  {id:1,key:'fast',name:'AAAAA',x:324,y:260,rgb:[255,0,0],source:'common'},
  {id:2,key:'slow',name:'MMMMM',x:638,y:260,rgb:[0,255,0],source:split?'isolated':'common'},
  {id:3,key:'rail',x:324,y:416,rgb:[0,0,255],source:'common'},
  {id:4,key:'independent',x:638,y:416,rgb:[255,255,0],source:'independent'}
 ].map(row=>({...row,points:row.name?[xy(row.x,row.y)]:[xy(row.x-36,row.y),xy(row.x+36,row.y)]}));
}
const layouts={shared:makeRows(false),split:makeRows(true)};
assert.equal(new Set(layouts.shared.map(r=>Math.floor(r.points[0].u/512)+','+Math.floor(r.points[0].v/512))).size,1,'witnesses must share canonical coordinate');

let active;
const server=createServer((req,res)=>{
 const p=new URL(req.url,'http://127.0.0.1').pathname;
 const reply=(status,type,body)=>{
  if(res.destroyed)return;
  res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});
  res.end(body);
 };
 if(p==='/')return reply(200,'text/html','<!doctype html><style>html,body,#map{margin:0;width:100%;height:100%}</style><div id="map"></div>');
 if(p==='/vendor.js')return reply(200,'application/javascript',vendor);
 if(p==='/glyphs/Fast/0-255.pbf')return reply(200,'application/x-protobuf',glyph);
 if(p==='/glyphs/Slow/0-255.pbf'){
  const gate=active;
  gate.starts++;
  gate.release.then(()=>reply(gate.failure?503:200,'application/x-protobuf',gate.failure?'fixture failure':glyph));
  return;
 }
 const tile=/^\/tiles\/(shared|split)\/([\w-]+)\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(p);
 if(tile){
  const [,layout,source,z,x,y]=tile;
  active.tiles.push(p);
  const features=layouts[layout].filter(r=>r.source===source&&+z===Z&&Math.floor(r.points[0].u/512)===+x&&Math.floor(r.points[0].v/512)===+y).map(r=>{
   const coords=r.points.map(pt=>[Math.round((pt.u-x*512)*8),Math.round((pt.v-y*512)*8)]);
   return {id:r.id,type:r.name?1:2,geometry:r.name?coords:[coords],tags:{kind:r.key,name:r.name??''}};
  });
  return reply(200,'application/x-protobuf',Buffer.from(vtpbf.fromGeojsonVt({fixture:{features}},{version:2})));
 }
 reply(404,'text/plain','unknown fixture path');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
const results=[];
try{
 browser=await launchBrowser({engine,...(engine==='firefox'?{firefoxUserPrefs:{'webgl.force-enabled':true,'webgl.disabled':false,'gfx.x11-egl.force-enabled':true}}:{})});
 for(const type of ['vector','geojson'])for(const layout of ['shared','split'])for(const arm of ['plain','held','failure']){
  let release;
  active={starts:0,tiles:[],failure:arm==='failure',release:new Promise(r=>{release=r;})};
  if(arm==='plain')release();
  const context=await browser.newContext({viewport:{width:W,height:H},deviceScaleFactor:1});
  const page=await context.newPage();
  try{
   await page.goto(origin);
   await page.addScriptTag({url:origin+'/vendor.js'});
   await page.evaluate(({rows,center,type,layout,Z})=>{
    const state={fast:false,slowStarted:false,slowFinished:false,errors:[],frames:0,latest:{},everBeforeRelease:{}};
    window.probe=state;
    window.maplibregl.addProtocol('atlasprobe',async({url},controller)=>{
     const p=new URL(url).pathname,isSlow=p.includes('/Slow/');
     if(isSlow)state.slowStarted=true;
     const response=await fetch(location.origin+p,{signal:controller.signal});
     const data=await response.arrayBuffer();
     if(isSlow)state.slowFinished=true;else state.fast=true;
     if(!response.ok)throw Error('fixture glyph HTTP '+response.status);
     return {data};
    });
    const sources={};
    for(const key of new Set(rows.map(r=>r.source))){
     const records=rows.filter(r=>r.source===key);
     sources[key]=type==='vector'?{type:'vector',tiles:[location.origin+'/tiles/'+layout+'/'+key+'/{z}/{x}/{y}.pbf'],minzoom:Z,maxzoom:Z}
      :{type:'geojson',buffer:0,maxzoom:Z,data:{type:'FeatureCollection',features:records.map(r=>({
       type:'Feature',id:r.id,properties:{kind:r.key,name:r.name??''},
       geometry:r.name?{type:'Point',coordinates:[r.points[0].lon,r.points[0].lat]}:{type:'LineString',coordinates:r.points.map(pt=>[pt.lon,pt.lat])}
      }))}};
    }
    const layers=[...rows].sort((a,b)=>Number(!!a.name)-Number(!!b.name)).map(r=>({
     id:r.key,type:r.name?'symbol':'line',source:r.source,...(type==='vector'?{'source-layer':'fixture'}:{}),
     filter:['==',['get','kind'],r.key],
     ...(r.name?{layout:{'text-field':['get','name'],'text-font':[r.key==='slow'?'Slow':'Fast'],'text-size':35,'text-allow-overlap':true,'text-ignore-placement':true},paint:{'text-color':r.key==='slow'?'#00ff00':'#ff0000'}}
      :{paint:{'line-color':r.key==='rail'?'#0000ff':'#ffff00','line-width':6}})
    }));
    const map=new maplibregl.Map({container:'map',center,zoom:Z,fadeDuration:0,attributionControl:false,renderWorldCopies:false,
     canvasContextAttributes:{preserveDrawingBuffer:true},style:{version:8,glyphs:'atlasprobe://fonts/glyphs/{fontstack}/{range}.pbf',sources,layers}});
    window.probeMap=map;
    map.on('error',e=>state.errors.push(String(e.error)));
    function sample(){
     const gl=map.getCanvas().getContext('webgl2');
     const ids=new Set(map.queryRenderedFeatures().map(f=>f.id));
     const raw={};
     for(const source of Object.keys(sources))raw[source]=map.querySourceFeatures(source,type==='vector'?{sourceLayer:'fixture'}:{}).map(f=>[f.id,f.properties.kind,f.properties.name]);
     state.frames++;
     for(const r of rows){
      const w=140,h=70,rgba=new Uint8Array(w*h*4);
      gl.readPixels(r.x-w/2,gl.drawingBufferHeight-r.y-h/2,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      let n=0,hash=2166136261;
      for(let i=0;i<rgba.length;i+=4){
       if(rgba[i+3]>20&&r.rgb.every((v,k)=>v?rgba[i+k]>18:rgba[i+k]<12))n++;
       for(let k=0;k<4;k++)hash=Math.imul(hash^rgba[i+k],16777619);
      }
      const item={n,hash:hash>>>0,query:ids.has(r.id),raw:raw[r.source].some(f=>f[0]===r.id&&f[1]===r.key&&f[2]===(r.name??''))};
      state.latest[r.key]=item;
      if(!state.slowFinished&&item.n>=50&&item.query)state.everBeforeRelease[r.key]=item;
     }
    }
    map.on('render',sample);
    window.probeSample=()=>{sample();return state};
   },{rows:layouts[layout],center,type,layout,Z});
   const snapshot=()=>page.evaluate(()=>window.probe);
   const visible=(s,k)=>s.latest[k]?.n>=50&&s.latest[k]?.query===true;
   let before=null;
   if(arm!=='plain'){
    await page.waitForFunction(()=>window.probe.fast&&window.probe.slowStarted&&window.probe.latest.independent?.n>=50&&window.probe.latest.independent?.query,{},{timeout:10000});
    assert.equal(active.starts,1,'slow response must be held exactly once');
    const mustDraw=layout==='split'||geometry;
    const mustLabel=layout==='split'||progressive;
    if(mustDraw||mustLabel){
     await page.waitForFunction(({mustDraw,mustLabel})=>{
      const s=window.probe,seen=k=>s.latest[k]?.n>=50&&s.latest[k]?.query;
      return (!mustDraw||seen('rail'))&&(!mustLabel||seen('fast'));
     },{mustDraw,mustLabel},{timeout:10000});
    }else{
     // Observe stock for a bounded interval after the unrelated rail and
     // fast glyph are ready, while the slow network response remains closed.
     // This duration is a negative-control observation, not a latency target.
     await page.waitForTimeout(600);
    }
    before=await snapshot();
    assert.equal(before.slowFinished,false,'not a genuine held-response comparison');
    assert.equal(visible(before,'slow'),false);
    assert.equal(visible(before,'rail'),mustDraw);
    if(mustLabel)assert.ok(visible(before,'fast'));
    else if(!geometry)assert.equal(visible(before,'fast'),false);
    if(mustDraw)assert.equal(before.latest.rail.raw,true,'early rail must be inspectable');
    release();
   }
   await page.waitForFunction(()=>window.probe.slowFinished&&['rail','independent','fast','slow'].every(k=>window.probe.latest[k]?.n>=50&&window.probe.latest[k]?.query),{},{timeout:10000});
   const settled=await page.evaluate(async()=>{
    const map=window.probeMap;
    await new Promise(r=>{map.once('idle',r);map.triggerRepaint();});
    return window.probeSample();
   });
   assert.deepEqual(settled.errors,[]);
   assert.equal(active.starts,1);
   for(const r of layouts[layout].map(x=>x.key))assert.equal(settled.latest[r].raw,true);
   const tiles=[...active.tiles].sort();
   if(arm!=='plain'){
    const plain=results.find(x=>x.type===type&&x.layout===layout&&x.arm==='plain');
    assert.deepEqual(tiles,plain.tiles,'candidate must not add tile downloads');
    if(arm==='held')assert.deepEqual(settled.latest,plain.settled,'same settled pixels and feature identity');
   }
   const result={type,layout,arm,before:before?.latest??null,settled:settled.latest,tiles};
   results.push(result);
   console.log(JSON.stringify(result));
  }finally{
   release();
   await context.close();
  }
 }
 console.log(JSON.stringify({engine,browser:browser.version(),asset:asset.script,sha256:sha(vendor),glyphSha256:sha(glyph),geometry,progressive,cases:results.length}));
}finally{
 if(browser)await browser.close();
 await new Promise(r=>server.close(r));
}
