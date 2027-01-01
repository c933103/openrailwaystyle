import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomBytes} from 'node:crypto';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {gunzipSync,gzipSync} from 'node:zlib';
import {BUNDLE_FORMAT,encodeBundle,decodeBundle} from '../styles/tile-bundles.mjs';
import {createEnergyNetworkProtocol} from '../styles/energy-network.mjs';
import {energyBundleLookup,ENERGY_TIERS} from '../scripts/energy-network-schema.mjs';
import {partitionEnergyBundle,ENERGY_BUNDLE_LIMIT} from '../scripts/energy-partitions.mjs';
import {measureEnergyNetwork} from '../scripts/measure-energy-network.mjs';
import {validateEnergyNetwork} from '../scripts/validate-energy-network.mjs';
import {energyCandidateCameras} from '../scripts/energy-viewport-acceptance.mjs';

const root='5/2/3', pack=entries=>gzipSync(encodeBundle(entries),{level:9});
const index=(bundles=[],children=[])=>({format:BUNDLE_FORMAT,zoom:5,bundles,children});
const source=()=>new Map([[root,randomBytes(1600)],['6/4/6',randomBytes(1000)],
  ['6/5/7',randomBytes(1400)],['7/8/12',randomBytes(220000)],['7/9/13',randomBytes(170000)]]);
const original={schema:2,dataset:'energy-network',complete:true,minzoom:5,maxzoom:14,
  format:BUNDLE_FORMAT,selectionFilters:{region:'test',gap:'test'}};

test('a small bundle stays byte-identical and a single oversized tile still fails closed',()=>{
  const data=pack([[root,randomBytes(120000)]]);
  assert.equal([...partitionEnergyBundle(root,data)][0][1],data);
  for(const key of [root,'7/8/12'])
    assert.throws(()=>[...partitionEnergyBundle(root,pack([[key,randomBytes(410000)]]))],/350 KB/);
  assert.throws(()=>[...partitionEnergyBundle(root,pack([['6/7/6',randomBytes(410000)]]))],/outside parent/);
});

test('split even when the parent tile is empty, and reject malformed or out-of-tier paths',()=>{
  const entries=[['7/8/12',randomBytes(220000)],['7/9/13',randomBytes(170000)]];
  assert.deepEqual([...partitionEnergyBundle(root,pack(entries))].map(([k])=>k),entries.map(([k])=>k));
  const lookup=energyBundleLookup(index([],['7/8/12']),ENERGY_TIERS.overview,3);
  assert.equal(lookup(5,2,3),null);
  assert.equal(lookup(7,8,12),'7/8/12');
  for(const bad of [index(['2/3','2/3']),index(['32/1']),index(['02/1']),index([],['6/64/6']),
    index([],['6/4/6','6/4/6']),index([],['5/2/3']),index([],['8/16/24']),index([],['../4/6']),
    index([],'6/4/6'),index([],['6/4/6?x']),index([],[['6/4/6']]),{...index(),zoom:6}])
    assert.throws(()=>energyBundleLookup(bad,ENERGY_TIERS.overview,3),/energy bundle/);
  assert.throws(()=>energyBundleLookup(index([],['6/4/6']),ENERGY_TIERS.overview,2),/energy bundle/);
});

test('the reader retrieves every original byte from the deepest containing bundle only',async()=>{
  const tiles=source(), pieces=new Map(partitionEnergyBundle(root,pack(tiles)));
  assert.equal(pieces.size,tiles.size);
  const files=new Map(), calls=[];
  files.set('manifest.json',JSON.stringify({...original,schema:3}));
  files.set('overview/index.json',JSON.stringify(index(['2/3'],[...pieces.keys()].filter(k=>k!==root))));
  for(const [key,body]of pieces){
    assert.ok(body.length<ENERGY_BUNDLE_LIMIT);
    files.set('overview/'+key+'.bundle.gz',body);
    assert.equal(decodeBundle(gunzipSync(body)).size,1);
  }
  let active=true;
  const reader=createEnergyNetworkProtocol({root:new URL('https://fixture.invalid/'),active:()=>active,
    fetcher:async url=>{
      const path=new URL(url).pathname.slice(1);
      calls.push(path);assert.ok(files.has(path),path);
      return new Response(files.get(path));
    }});
  const tile=async k=>Buffer.from((await reader({url:'energynetwork://overview/'+k},new AbortController())).data);
  for(const [key,bytes]of tiles){
    const before=calls.length;
    assert.deepEqual(await tile(key),bytes);
    assert.equal(calls.length-before,before===0?3:1);
    assert.equal(calls.at(-1),'overview/'+key+'.bundle.gz');
  }
  const again=await tile(root);again.fill(0);
  assert.deepEqual(await tile(root),tiles.get(root));
  assert.equal((await tile('7/25/31')).length,0);
  active=false;
  assert.equal((await tile('7/8/12')).length,0);
  assert.equal(calls.length,2+pieces.size);
});

test('validate, measure and choose cameras from all partitions without concealing excess viewport demand',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'atlas-energy-split-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const put=async(path,body)=>{
    const file=join(dir,path);await mkdir(dirname(file),{recursive:true});await writeFile(file,body);
  };
  const tiles=source(),pieces=new Map(partitionEnergyBundle(root,pack(tiles)));
  const parts=index(['2/3'],[...pieces.keys()].filter(key=>key!==root));
  const manifest={...original,schema:3,bundles:pieces.size,childBundles:pieces.size-1,tiles:tiles.size,
    largestBundleBytes:Math.max(...[...pieces.values()].map(b=>b.length)),bytes:0};
  for(const [key,b]of pieces){await put('overview/'+key+'.bundle.gz',b);manifest.bytes+=b.length;}
  for(const tier of ['context','detail'])await put(tier+'/index.json',JSON.stringify({
    format:BUNDLE_FORMAT,zoom:ENERGY_TIERS[tier].bundleZoom,bundles:[]}));
  await put('overview/index.json',JSON.stringify(parts));
  await put('manifest.json',JSON.stringify(manifest));
  assert.deepEqual(await validateEnergyNetwork(dir),manifest);
  const report=await measureEnergyNetwork(dir);
  assert.equal(report.withinBudget,false);
  const first=report.tiers[0];
  assert.equal(first.bundles,pieces.size);
  assert.equal(first.bytes-first.metadataBytes,manifest.bytes);
  const cameras=await energyCandidateCameras(dir);
  assert.equal(cameras[0].hotspot,'overview/7/8/12.bundle.gz');
  await put('manifest.json',JSON.stringify({...manifest,tiles:tiles.size-1}));
  await assert.rejects(validateEnergyNetwork(dir),/partition count/);
  await put('manifest.json',JSON.stringify(manifest));
  await put('overview/'+root+'.bundle.gz',pack([[root,tiles.get(root)],['7/8/12',tiles.get('7/8/12')]]));
  await assert.rejects(validateEnergyNetwork(dir),/outside bundle/);
  await put('overview/'+root+'.bundle.gz',pieces.get(root));
  await rm(join(dir,'overview/7/8/12.bundle.gz'));
  await assert.rejects(validateEnergyNetwork(dir),{code:'ENOENT'});
});

test('build and read a dense tier without changing any encoded feature, tile or export',async t=>{
  const {buildExtractEnergyNetwork,networkTiles}=await import('../scripts/build-extract-energy-network.mjs');
  const {currentFilter}=await import('../scripts/extract-release.mjs');
  const {energyNetworkGeoJSON}=await import('../scripts/energy-network-data.mjs');
  const {readFile}=await import('node:fs/promises');
  const dir=await mkdtemp(join(tmpdir(),'atlas-energy-reader-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const root=join(dir,'snapshot');
  // One feature appears in several zooms. Its tag is deliberately longer
  // than a deflate window but each independent tile fits comfortably.
  const element={type:'node',id:20,lon:4.9021,lat:52.3715,tags:{
    power:'generator',name:randomBytes(138000).toString('base64')}};
  const report={schema:1,regions:1,oldestTimestamp:'2026-11-01T00:00:00Z',
    newestTimestamp:'2026-11-01T00:00:00Z',missingNodeRefs:0,missingRegions:[],
    selectionFilters:{region:currentFilter('region'),gap:currentFilter('gap/0')}};
  const read=async(pbf,{onElement})=>{onElement(element);return {withoutGeometry:0};};
  const manifest=await buildExtractEnergyNetwork('fixture',report,root,{read});
  assert.equal(manifest.schema,3);
  assert.ok(manifest.childBundles>0);
  assert.ok(manifest.largestBundleBytes<ENERGY_BUNDLE_LIMIT);
  assert.deepEqual(await validateEnergyNetwork(root),manifest);
  const expected=energyNetworkGeoJSON([element]);
  assert.deepEqual(JSON.parse(gunzipSync(await readFile(join(root,'energy-network.geojson.gz')))),expected);
  const reader=createEnergyNetworkProtocol({root:new URL('https://fixture.invalid/'),active:()=>true,
    fetcher:async url=>new Response(await readFile(join(root,new URL(url).pathname)))});
  let count=0;
  for(const [tier,{minzoom:minZoom,maxzoom:maxZoom}] of Object.entries(ENERGY_TIERS)){
    if(expected.features[0].properties.energy_minzoom>maxZoom)continue;
    const tiles=networkTiles(expected,{minZoom,maxZoom});
    for(const [key,body] of tiles){
      const {data}=await reader({url:'energynetwork://'+tier+'/'+key},new AbortController());
      assert.ok(Buffer.from(data).equals(body),key);count++;
    }
  }
  assert.equal(count,manifest.tiles);
});
