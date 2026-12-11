import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {Worker,isMainThread,parentPort} from 'node:worker_threads';
import {performance} from 'node:perf_hooks';
import {PMTiles,FileSource} from 'pmtiles';
import {flatVectorTile,createFlatVectorLayerCache} from './flat-vector.mjs';
const layers={tracks:['railway_line_high','railway_text_km'],stations:['standard_railway_text_stations','standard_railway_grouped_station_areas']};
const decode=(data,names,cache,frame)=>{let tile=flatVectorTile(data,cache);return names.map(n=>tile.layer(n,frame));};
const digest=(p)=>createHash('sha256').update(JSON.stringify(p)).digest('hex');
if(!isMainThread){parentPort.on('message',({rows,hold})=>{if(hold){parentPort.postMessage({accepted:rows[0].data.byteLength});return;}const start=performance.now();const out=rows.map(r=>decode(r.data,r.names));parentPort.postMessage({out,decodeMs:performance.now()-start});});}
else {
 const manifest={"schema":1,"region":"tokyo","grid":[11,1818,806,1820,807],"bounds":[139.5703125,35.6037187406973,139.921875,35.7465122599185],"source":{"asset":"kanto-261201.osm.pbf","sourceDate":"2026-12-01","url":"https://download.geofabrik.de/asia/japan/kanto/kanto-261201.osm.pbf","bytes":527686816,"md5":"bcf77296432d64581e548e21622125b6","sha256":"9de3759cd783c3651f52db2dcce5eaaa71f862aeb3545c8f062206dd1565eba3"},"importer":"8f4ef2057c175ad6d74e876d5b642036e31a19f3","license":"ODbL-1.0","attribution":"© OpenStreetMap contributors","archives":{"tracks":{"file":"tracks-4278ad807cf2a5ede57bbfb24ac1cd71d26061d446932cb8b2b7903baf7e7513.pmtiles","bytes":3588511,"sha256":"4278ad807cf2a5ede57bbfb24ac1cd71d26061d446932cb8b2b7903baf7e7513","tiles":1605,"minzoom":7,"maxzoom":16},"stations":{"file":"stations-57bf3af7591e0075f0ed79f11a5fabf3e30fd49112c40b3b0a3c8d73662a1d0e.pmtiles","bytes":681650,"sha256":"57bf3af7591e0075f0ed79f11a5fabf3e30fd49112c40b3b0a3c8d73662a1d0e","tiles":865,"minzoom":7,"maxzoom":16}},"generation":"86deea88516f5ea34d77775e32b53c91126e0ae6dd095c9065830d73037f2720"};const rows=[];
 for(const [kind,a] of Object.entries(manifest.archives)){
  const raw=await readFile(new URL(a.file,import.meta.url)); if(raw.length!==a.bytes||createHash('sha256').update(raw).digest('hex')!==a.sha256)throw Error('archive mismatch '+kind);
  const archive=new PMTiles(new FileSource(new File([raw],a.file)));
  for(const z of [14,16]){
   const n=2**z, x=Math.floor((139.76699672+180)/360*n), y=Math.floor((1-Math.asinh(Math.tan(35.68020429*Math.PI/180))/Math.PI)/2*n);
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    const t=await archive.getZxy(z,x+dx,y+dy);
    if(t?.data.byteLength)rows.push({id:[kind,z,x+dx,y+dy],names:layers[kind],data:t.data});
   }
  }
 }
 const hash=digest(rows.map(r=>decode(r.data,r.names)));
 const features=rows.flatMap(r=>decode(r.data,r.names)).flat();
 const keys=Object.fromEntries(Object.entries(layers).map(([k,v])=>[k,rows.filter(r=>r.id[0]===k).length]));
 const stats=(v)=>{const a=[...v].sort((a,b)=>a-b);return [a[Math.ceil(a.length*.50)-1],a[Math.ceil(a.length*.95)-1]].map(x=>Number(x.toFixed(3)));};
 const worker=new Worker(new URL(import.meta.url));const msg=(w,p)=>new Promise((res,rej)=>{const bad=e=>{w.off('message',good);rej(e);};const good=v=>{w.off('error',bad);res(v);};w.once('message',good);w.once('error',bad);w.postMessage(p,p.rows.map(r=>r.data));});
 worker.setMaxListeners(0);
 const series={js:[],copy:[],worker:[],decode:[],resident:[]};
 const bounded=createFlatVectorLayerCache();
 let misses=0, hits=0;
 const observed={read(m,n,f,frame){let did=false;const v=bounded.read(m,n,()=>{did=true;return f();},frame);if(v.length){if(did)misses++;else hits++;}return v;},clear:x=>bounded.clear(x)};
 const views=rows.map(r=>flatVectorTile(r.data,observed));
 for(let i=-5;i<30;i++){
  let start=performance.now();const result=rows.map(r=>decode(r.data,r.names));let js=performance.now()-start;
  if(i===0){hits=0;misses=0;} const frame={};start=performance.now();const resident=views.map((v,k)=>rows[k].names.map(n=>v.layer(n,frame)));let hit=performance.now()-start;
  start=performance.now();const copy=rows.map(r=>({...r,data:r.data.slice(0)}));let copied=performance.now()-start;
  const w=await msg(worker,{rows:copy});let total=performance.now()-start;
  if(digest(result)!==hash||digest(resident)!==hash||digest(w.out)!==hash||copy.some(r=>r.data.byteLength!==0))throw Error('parity or transfer');
  if(i>=0){series.js.push(js);series.copy.push(copied);series.worker.push(total);series.decode.push(w.decodeMs);series.resident.push(hit);}
 }
 await worker.terminate();
 const failing=new Worker(new URL(import.meta.url));
 const row=rows.find(r=>r.id[0]==='tracks'&&r.id[1]===16); const expected=digest(decode(row.data,row.names));const input={...row,data:row.data.slice(0)};
 const receipt=await msg(failing,{rows:[input],hold:true});await failing.terminate();
 if(!receipt.accepted||input.data.byteLength||digest(decode(row.data,row.names))!==expected)throw Error('fallback failure');
 console.log(JSON.stringify({node:process.version, pin:'4f2e4803469d08ae243ed7f8ce6a6d08403d1764',tiles:keys,bytes:rows.reduce((s,r)=>s+r.data.byteLength,0),features:features.length,vertices:features.reduce((s,f)=>s+f.paths.reduce((p,l)=>p+l.length,0),0),canonicalDigest:hash,nonempty_layer_calls:{hits,misses},p50_p95_ms:Object.fromEntries(Object.entries(series).map(([k,v])=>[k,stats(v)])), postTransferFailure:{id:row.id,workerAccepted:receipt.accepted,sentBytesAfter:input.data.byteLength,resident:row.data.byteLength,fallbackDigest:expected}, caveats:'Node host, batched tile preparation only; no browser paint/network/Wasm; resident arm uses single cache and successive repeated frames; worker returns full structured-cloned features'},null,2));
}

