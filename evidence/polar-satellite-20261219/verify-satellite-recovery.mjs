import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';

const root=new URL('.',import.meta.url);
const files=Object.fromEntries(await Promise.all(['map.js','baseline.js','candidate.js','globe-drag.mjs','relief.png','imagery.jpg'].map(async n=>[n,await readFile(new URL(n,root))])));
const runs=new Map();
function page(id,cap,build) {
  return `<!doctype html><meta charset=utf-8><div id="map" style="position:fixed;inset:0"></div>
  <script src="/map.js"></script><script type="module">
  import {PolarLayer} from '/${build}.js';
  import {allowPolarCentres} from '/globe-drag.mjs';
  const cap='${cap}',lat=cap==='north'?87:-87;
  const map=window.map=new maplibregl.Map({container:'map',zoom:2,center:[0,0],attributionControl:false,projection:{type:'globe'},
    style:{version:8,projection:{type:'globe'},sources:{},layers:[{id:'background',type:'background',paint:{'background-color':'#333333'}}]},canvasContextAttributes:{preserveDrawingBuffer:true}});
  allowPolarCentres(map,maplibregl.LngLat,()=>1);
  let imagery=true;
  window.away=()=>map.jumpTo({center:[0,0],zoom:4});
  window.back=()=>map.jumpTo({center:[0,lat],zoom:10+Math.log2(Math.cos(lat*Math.PI/180))});
  window.setImagery=enabled=>{imagery=enabled;map.triggerRepaint()};
  window.errors=[];map.on('error',e=>errors.push(e.error?.message));
  map.on('load',()=>{window.layer=new PolarLayer({data:new URL('/data/${id}/',location.href),palette:()=>'carto',imagery:()=>imagery,units:()=>'metric',relief:()=>false});map.addLayer(layer);back();});
  window.state=()=>{const s=layer.caps[cap];return {ready:!!s.satellite,failed:!!s.satelliteFailed,loading:!!s.satelliteLoading,relief:!!s.relief,idx:!!s.index,places:!!s.places,visible:!!layer.baseDemand?.[cap],imagery,broken:!!layer.broken,errors};}
  </script>`;
}
const server=createServer((req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1'),parts=u.pathname.split('/'),file=parts.at(-1),cap=file.split('-')[0];
  let body='',type='application/json', status=200, retry;
  if (u.pathname==='/') {
    const {id,cap,build}=runs.get(u.searchParams.get('id'));body=page(id,cap,build);type='text/html';
  } else if (parts[1]==='data') {
    const r=runs.get(parts[2]); if (!r) return res.writeHead(404).end();
    r.requests[file]=(r.requests[file]??0)+1;
    if(file.endsWith('-index.json'))body=JSON.stringify({cap,units:{metric:[]},relief:{x0:-550,step:550,size:2},
      satellite:{format:'gibs-blue-marble-polar-v1',size:1024,extent:1048576,projection:cap==='north'?'EPSG:3413':'EPSG:3031'}});
    else if(file.endsWith('-features.json'))body=JSON.stringify({water:[],iceShelves:[],runways:[],places:[]});
    else if(file.endsWith('-relief.png')){type='image/png';body=files['relief.png'];}
    else if(file.endsWith('-satellite.jpg')){
      type='image/jpeg';
      if(cap===r.cap&&r.requests[file]===1&&['stationary','hide','away'].includes(r.mode)){status=503;retry='2';}
      else if(cap===r.cap&&r.mode==='bad-jpeg')body='not an image';
      else body=files['imagery.jpg'];
      if(cap===r.cap)r.receipts.push({status,mono:performance.now()});
    } else status=404;
  } else if(files[file]){body=files[file];type='text/javascript';}
  else status=404;
  res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store',...(retry?{'Retry-After':retry}:{})}).end(body);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||'/usr/bin/chromium',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const hash=async (p,name)=>createHash('sha256').update(await p.screenshot({path:name})).digest('hex');
const output=[];
try{
  for(const [build,cap,mode] of [
    ...['north','south'].flatMap(cap=>[['baseline',cap,'healthy'],['candidate',cap,'healthy'],['baseline',cap,'stationary'],['candidate',cap,'stationary']]),
    ['candidate','north','hide'],['candidate','south','away'],['candidate','north','bad-jpeg']
  ]){
    const id=[build,cap,mode].join('-'), r={id,build,cap,mode,receipts:[],requests:{}};
    const key=cap+'-satellite.jpg';runs.set(id,r);
    const c=await browser.newContext({viewport:{width:512,height:384},serviceWorkers:'block'});
    const p=await c.newPage(),unexpected=[],errors=[];
    await c.route('**/*',route=>{if(route.request().url().startsWith(url+'/'))return route.continue();
      unexpected.push(route.request().url());return route.abort();});
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto(url+'/?id='+id);
    await p.waitForFunction(()=>window.layer&&state().idx&&state().relief&&state().places&&!state().loading);
    assert.equal(r.requests[key],1);
    const first=await hash(p,`${id}-first.png`);
    if(mode==='hide'){await p.evaluate(()=>setImagery(false));await p.waitForFunction(()=>!state().imagery);}
    if(mode==='away'){await p.evaluate(()=>away());await p.waitForFunction(()=>!state().visible);}
    if(['hide','away','bad-jpeg'].includes(mode)||(build==='baseline'&&mode==='stationary')){
      await p.waitForTimeout(2300);
      assert.equal(r.requests[key],1,'no retry in hidden, invalid or unpatched case');
    }
    if(mode==='hide'){await p.evaluate(()=>setImagery(true));}
    if(mode==='away'){await p.evaluate(()=>back());}
    const shouldRecover=build==='candidate'&&['stationary','hide','away'].includes(mode);
    if(shouldRecover)await p.waitForFunction(()=>state().ready,null,{timeout:7500});
    await p.waitForTimeout(300);
    const final=await hash(p,`${id}-final.png`);
    const state=await p.evaluate(()=>window.state());
    assert.equal(state.ready,mode==='healthy'||shouldRecover);
    assert.equal(state.broken,false);assert.deepEqual(state.errors,[]);
    assert.equal(r.requests[key],shouldRecover?2:1);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
    const windowMs=r.receipts.length===2?r.receipts[1].mono-r.receipts[0].mono:null;
    if(shouldRecover)assert.ok(windowMs>=1990,'did not ignore Retry-After');
    output.push({id,final,first,finalState:state,statuses:r.receipts.map(s=>s.status),windowMs,requests:r.requests});await c.close();
  }
  for(const cap of ['north','south']){
    const a=output.find(x=>x.id===`baseline-${cap}-healthy`),b=output.find(x=>x.id===`candidate-${cap}-healthy`);
    const bad=output.find(x=>x.id===`baseline-${cap}-stationary`),recovered=output.find(x=>x.id===`candidate-${cap}-stationary`);
    assert.notEqual(a.final,bad.final);assert.equal(a.final,b.final);assert.equal(a.final,recovered.final);
    assert.deepEqual(bad.statuses,[503]);assert.deepEqual(recovered.statuses,[503,200]);
    for(const [name,count] of Object.entries(a.requests))if(!name.endsWith('-satellite.jpg'))assert.equal(recovered.requests[name],count);
  }
  console.log(JSON.stringify({engine:browser.version(),output},null,2));
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
