// Read back the entire generation before advancing the public pointer. A
// directory miss can mean "no railway here" only for a complete publication.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {decodeBundle} from '../../styles/tile-bundles.mjs';
import {RAIL_TILE_RANGES} from '../../styles/rail-source-catalog.mjs';

const readJson=path=>JSON.parse(readFileSync(path,'utf8'));
const hex=/^[a-f0-9]{64}$/;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const detail=new Set([...Object.entries(RAIL_TILE_RANGES).filter(([,range])=>range[1]>=10).map(([layer])=>layer),
  'standard_railway_grouped_station_areas']);
const key=(z,family)=>z+'/'+family;
const totals=()=>{
  const counts={};
  for(const [layer,[min,max]] of Object.entries(RAIL_TILE_RANGES)){
    if(max===6 && min===0)for(let z=0;z<=6;z++)counts[key(z,layer.split('_')[0])]=0;
  }
  for(let z=4;z<10;z++)counts[key(z,'stations')]=0;
  for(let z=7;z<10;z++)counts[key(z,'tracks')]=0;
  for(const layer of detail)counts[key(10,layer)]=0;
  return counts;
};

export function verify(root){
  const manifest=readJson(resolve(root,'manifest.json'));
  const input=readJson(resolve(root,'provenance.json'));
  assert.equal(manifest.format,'atlas-rail-1');
  assert.equal(manifest.world,true);
  assert.equal(manifest.source,input.source);
  assert.match(input.source,/^\d{8}T\d{6}Z-[1-9]\d*$/);
  assert.match(input.importer,/^[a-f0-9]{40}$/);
  assert.ok(Date.parse(manifest.fromUTC)<=Date.parse(manifest.throughUTC));
  assert.ok(input.regionCount>0 && [input.indexSha,input.fileSha,input.railSha].every(v=>hex.test(v)));
  assert.ok(manifest.regions.overview);
  assert.equal(Object.keys(manifest.regions).length,manifest.regionCount);
  assert.ok(JSON.stringify(manifest).length+100<128*1024);
  const object=digest=>{
    assert.match(digest,hex);
    const bytes=readFileSync(resolve(root,'objects',digest.slice(0,2),digest));
    assert.equal(sha(bytes),digest,'Rail object checksum');
    assert.ok(bytes.byteLength<=4*1024*1024);
    return gunzipSync(bytes,{maxOutputLength:16*1024*1024});
  };
  const counts=totals();
  let tiles=0,packs=0;
  for(const [region,digest] of Object.entries(manifest.regions)){
    const directory=JSON.parse(object(digest));
    assert.ok(directory.files.length>0 && Object.keys(directory.tiles).length>0);
    const found=new Set();
    for(const [i,file] of directory.files.entries()){
      const members=decodeBundle(object(file));
      assert.ok(members.size);
      packs++;
      for(const [coordinates,bytes] of members){
        const [z,x,y]=coordinates.split('/').map(Number);
        assert.ok(z<=10 && x<2**z && y<2**z);
        assert.equal(region,z<5?'overview':(x>>(z-5))+'-'+(y>>(z-5)));
        const {layers}=new VectorTile(new Pbf(bytes));
        const names=Object.keys(layers);
        assert.ok(names.length);
        const first=names[0];
        const family=z===10?'detail':first.startsWith('standard_railway_text_stations')?'stations':
          first==='railway_line_high'?'tracks':first.split('_')[0];
        const address=family+'/'+coordinates;
        assert.equal(directory.tiles[address],i);
        assert.ok(!found.has(address));
        found.add(address);
        tiles++;
        for(const name of names){
          assert.ok(z===10?detail.has(name):Object.hasOwn(RAIL_TILE_RANGES,name));
          const k=key(z,z===10?name:family);
          assert.ok(Object.hasOwn(counts,k),k);
          counts[k]++;
          const layer=layers[name];
          assert.equal(layer.extent,z===10?4096*1024:4096);
          assert.ok(layer.feature(0).loadGeometry().length);
        }
      }
    }
    assert.equal(found.size,Object.keys(directory.tiles).length);
  }
  assert.ok(Object.values(counts).every(n=>n>0));
  assert.deepEqual(counts,readJson(resolve(root,'counts.json')));
  assert.equal(tiles,manifest.tileCount);
  assert.equal(packs,manifest.packCount);
  return {tiles,packs,source:manifest.source};
}

if(process.argv[1]&&existsSync(process.argv[1])&&pathToFileURL(realpathSync(process.argv[1])).href===import.meta.url)console.log(verify(process.argv[2]));
