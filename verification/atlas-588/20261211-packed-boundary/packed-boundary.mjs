import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {Worker,isMainThread,parentPort} from 'node:worker_threads';
import {performance} from 'node:perf_hooks';
import {PMTiles,FileSource} from 'pmtiles';
import {flatVectorTile,createFlatVectorLayerCache} from './flat-vector.mjs';
const layers={tracks:['railway_line_high','railway_text_km'],stations:['standard_railway_text_stations','standard_railway_grouped_station_areas']};
const decode=(data,names,cache,frame)=>{let tile=flatVectorTile(data,cache);return names.map(n=>tile.layer(n,frame));};
const digest=(p)=>createHash('sha256').update(JSON.stringify(p)).digest('hex');
// Encode geometry only. Keep the source feature order, ID, tags and extent
// unchanged. Use Float64 so fractional and large coordinates survive exactly.
function pack(out) {
  let points=0, paths=0;
  for(const tile of out)for(const layer of tile)for(const f of layer){
    paths+=f.paths.length;
    for(const path of f.paths)points+=path.length;
  }
  const xy=new Float64Array(points*2), count=new Uint32Array(paths);
  let i=0,j=0;
  const meta=out.map(tile=>tile.map(layer=>layer.map(f=>{
    const {id,type,properties,extent,paths}=f;
    for(const path of paths){
      count[j++]=path.length;
      for(const p of path){xy[i++]=p.x;xy[i++]=p.y;}
    }
    return {id,type,properties,extent,pathCount:paths.length};
  })));
  return {xy,count,meta};
}
function unpack({xy,count,meta}) {
  let i=0,j=0;
  return meta.map(tile=>tile.map(layer=>layer.map(({id,type,properties,extent,pathCount})=>{
    const paths=[];
    for(let p=0;p<pathCount;p++){
      const end=i+count[j++]*2, path=[];
      while(i<end)path.push({x:xy[i++],y:xy[i++]});
      paths.push(path);
    }
    return {id,type,properties,extent,paths};
  })));
}
if(!isMainThread){parentPort.on('message',({rows,hold,packed})=>{
  if(hold){parentPort.postMessage({accepted:rows[0].data.byteLength});return;}
  const start=performance.now();
  const out=rows.map(r=>decode(r.data,r.names)), decoded=performance.now();
  if(packed){const p=pack(out); parentPort.postMessage({packed:p,decodeMs:decoded-start,packMs:performance.now()-decoded},[p.xy.buffer,p.count.buffer]);}
  else parentPort.postMessage({out,decodeMs:decoded-start});
});}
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
 const modes=['object','packed'];
 const series={js:[],object:[],packed:[],objectDecode:[],packedDecode:[],buildPacked:[],reconstruct:[]};
 const one=rows.filter(r=>r.id[1]===16&&r.id[2]===Math.floor((139.76699672+180)/360*2**16)&&r.id[3]===Math.floor((1-Math.asinh(Math.tan(35.68020429*Math.PI/180))/Math.PI)/2*2**16));
 const batches=process.argv.includes('--one')?one:rows;
 if(!batches.length) throw Error('empty selection');
 const expectedBatch=digest(batches.map(r=>decode(r.data,r.names)));
 const expectedGeom=pack(batches.map(r=>decode(r.data,r.names)));
 const special=[[[{id:undefined,type:2,properties:{name:'東京',empty:'',v:-2,u:1.125,b:true},extent:4096,paths:[[],[{x:-0,y:2**41+0.25},{x:-5.5,y:0.5}]]}]]];
 const round=unpack(pack(special))[0][0][0];
 if(round.id!==undefined||!Object.is(round.paths[1][0].x,-0)||round.paths[1][0].y!==2**41+0.25||digest([[[round]]])!==digest(special))throw Error('precision/shape');
 for(let i=-8;i<48;i++){
   const t=performance.now();const js=batches.map(r=>decode(r.data,r.names));const jsMs=performance.now()-t;
   if(digest(js)!==expectedBatch)throw Error('js parity');
   if(i>=0)series.js.push(jsMs);
   for(const mode of i%2===0?modes:[...modes].reverse()){
     const start=performance.now(), copy=batches.map(r=>({...r,data:r.data.slice(0)}));
     const msg0=await msg(worker,{rows:copy,packed:mode==='packed'});
     const recv=performance.now(), result=msg0.packed?unpack(msg0.packed):msg0.out;
     const end=performance.now();
     if(digest(result)!==expectedBatch||copy.some(r=>r.data.byteLength!==0))throw Error('payload parity/transfer');
     if(i>=0){
       series[mode].push(end-start);series[mode+'Decode'].push(msg0.decodeMs);
       if(msg0.packed){series.buildPacked.push(msg0.packMs);series.reconstruct.push(end-recv);}
     }
   }
 }
 await worker.terminate();
 const failing=new Worker(new URL(import.meta.url));
 const row=rows.find(r=>r.id[0]==='tracks'&&r.id[1]===16); const expected=digest(decode(row.data,row.names));const input={...row,data:row.data.slice(0)};
 const receipt=await msg(failing,{rows:[input],hold:true});await failing.terminate();
 if(!receipt.accepted||input.data.byteLength||digest(decode(row.data,row.names))!==expected)throw Error('fallback failure');
 console.log(JSON.stringify({node:process.version, pin:'4f2e4803469d08ae243ed7f8ce6a6d08403d1764',tiles:keys,bytes:rows.reduce((s,r)=>s+r.data.byteLength,0),features:features.length,vertices:features.reduce((s,f)=>s+f.paths.reduce((p,l)=>p+l.length,0),0),canonicalDigest:hash,sample:process.argv.includes('--one')?'central z16':'full z14/z16',selectedTiles:batches.map(x=>x.id),selectedInputBytes:batches.reduce((n,r)=>n+r.data.byteLength,0),selectedCanonicalDigest:expectedBatch,packedGeometryBytes:expectedGeom.xy.byteLength+expectedGeom.count.byteLength,packedMetadataJsonBytesApprox:Buffer.byteLength(JSON.stringify(expectedGeom.meta)),p50_p95_ms:Object.fromEntries(Object.entries(series).map(([k,v])=>[k,stats(v)])), postTransferFailure:{id:row.id,workerAccepted:receipt.accepted,sentBytesAfter:input.data.byteLength,resident:row.data.byteLength,fallbackDigest:expected}, caveats:'Node only; includes input copy, worker round trip, geometry packing/transfer and object rebuilding. No mounted Canvas/frame/network or Wasm measurement. Metadata JSON length is a scale indicator, not an observed wire byte count.'},null,2));
}

