import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {flatCamera} from './flat-camera.mjs';
import {createFlatVectorLayerCache,flatVectorTile} from './flat-vector.mjs';
const bytes=JSON.parse(gunzipSync(fs.readFileSync('views.json.gz'))).received;
const n='railway_line_high';
const center=[139.703,35.684], east=[139.756,35.684];
const scenes=[
 ['steady z13.1',Array.from({length:40},(_,i)=>[[center[0]+(i%2?.00075:-.00075),center[1]],13.1])],
 ['steady z12.95',Array.from({length:40},(_,i)=>[[center[0]+(i%2?.00075:-.00075),center[1]],12.95])],
 ['unseen-east and return',[[center,13.1],[east,13.1],[east,13.1],[center,13.1],[center,13.1]]],
 ['rapid reversal',Array.from({length:12},(_,i)=>[i%2?east:center,13.1])],
 ['fractional and detail',[[center,13.1],[center,13.55],[center,15.1],[center,15.1],[center,13.1]]],
];
const buffer=p=>Uint8Array.from(Buffer.from(bytes[p].b64,'base64'));
const hash=u=>createHash('sha256').update(JSON.stringify(u)).digest('hex');
const arms={};
let independent=new Map();
for(const [scene,frames] of scenes)for(const chunk of [0,256,64,16]){
  globalThis.location={search:'?chunk='+chunk};
  const cache=createFlatVectorLayerCache();
  const vectors=new Map(), allFrames=[];
  for(const [idx,[c,z]] of frames.entries()){
    const camera=flatCamera({center:c,zoom:z,width:390,height:660});
    const paths=camera.visibleTiles(Math.floor(z)).map(({x,y,z})=>'/tile/railway/'+z+'/'+x+'/'+y);
    assert(paths.every(p=>bytes[p]), paths.filter(p=>!bytes[p]).join(','));
    const d={};
    const frame=Symbol();
    for(const p of paths){
      if(!vectors.has(p)) vectors.set(p,flatVectorTile(buffer(p),cache));
      globalThis.cacheDiag={};
      const out=vectors.get(p).layer(n,frame);
      const eligible=out.map(f=>[f.id,f.type,f.extent,f.properties,f.paths]);
      const key=scene+' '+idx+' '+p;
      if(!chunk)independent.set(key,hash(eligible));
      else assert.equal(hash(eligible),independent.get(key),key);
      d[p]={n:out.length,decoded:cacheDiag.featureDecodes?.[n]??0,...cacheDiag[n]};
    }
    allFrames.push(d);
  }
  (arms[scene]??={})[chunk]=allFrames;
}
for(const size of [0,256,64,16]){
 globalThis.location={search:'?chunk='+size};
 const cache=createFlatVectorLayerCache();
 const p='/tile/railway/12/3637/1612',q='/tile/railway/12/3638/1612';
 const a=flatVectorTile(buffer(p),cache), initial=hash(a.layer(n,Symbol()));
 a.release(); 
 const b=flatVectorTile(buffer(q),cache), want=hash(flatVectorTile(buffer(q)).layer(n));
 assert.notEqual(initial,want);
 assert.equal(hash(b.layer(n,Symbol())),want);
 globalThis.cacheDiag={}; assert.equal(hash(a.layer(n,Symbol())),initial);
 assert.deepEqual(globalThis.cacheDiag,{featureDecodes:{[n]:1552}});
 assert.equal(hash(b.layer(n,Symbol())),want);
}
console.log(JSON.stringify({node:process.version,orderedOutputsVerified:independent.size*4,arms},null,2));
