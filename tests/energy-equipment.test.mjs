import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {PanelDensity} from '../scripts/energy-density.mjs';
import {energyNetworkGeoJSON} from '../scripts/energy-network-data.mjs';
import {buildExtractEnergyNetwork,networkTiles} from '../scripts/build-extract-energy-network.mjs';
import {currentFilter} from '../scripts/extract-release.mjs';
import {validateEnergyNetwork} from '../scripts/validate-energy-network.mjs';
import {decodeBundle} from '../styles/tile-bundles.mjs';
import {createEnergyNetworkProtocol} from '../styles/energy-network.mjs';
import {measureEnergyNetwork} from '../scripts/measure-energy-network.mjs';

const panel=(id,lon=.01,lat=.01,method='solar_photovoltaic_panel')=>({
  type:'node',id,lon,lat,tags:{power:'generator','generator:type':method,'generator:source':'solar'}
});
const elements=Array.from({length:1024},(_,i)=>panel(i+1,.002+(i%32)*.0004,.002+Math.floor(i/32)*.0004));
const rows=features=>({*rows(){
  for(const feature of features)yield [String(feature.properties.energy_minzoom),JSON.stringify(feature)];
}});
const mapped=(density,features)=>[...density.apply(rows(features)).rows()].map(([min,value])=>{
  const f=JSON.parse(value);
  assert.equal(min,String(f.properties.energy_minzoom));
  return f;
});

test('dense panel selection preserves individual objects, sparse panels and ordinary sources at their own scales',()=>{
  const extra=[
    panel(1025,.01,.01,'solar_thermal_collector'),
    panel(1026,-1,-1),
    panel(1027,.01,.01,'solar_photovoltaic_panel;unknown'),
    {...panel(1028),tags:{power:'plant','plant:source':'solar'}},
    {...panel(1029),tags:{power:'generator','generator:source':'solar'}},
  ];
  const {features}=energyNetworkGeoJSON([...elements,...extra]);
  const density=new PanelDensity();
  const first=features.filter(f=>Number(f.properties.osm_id)<=1024);
  for(const f of first)density.observe(f);
  assert.deepEqual(mapped(density,first),first);
  for(const f of features)if(!first.includes(f))density.observe(f);
  const assigned=mapped(density,features);
  assert.equal(assigned.filter(f=>f.properties.energy_minzoom===20).length,1025);
  for(const [i,f] of features.entries()){
    const expected=structuredClone(f);
    if(Number(f.properties.osm_id)<=1025)expected.properties.energy_minzoom=20;
    assert.deepEqual(assigned[i],expected);
  }
});

test('all buffered copies follow a single tier, including a wrapped boundary and a real panel polygon',()=>{
  const density=new PanelDensity();
  const {features}=energyNetworkGeoJSON([...elements.map(e=>({...e,lon:179.99})),
    panel(1025,-179.99999),panel(1026,-179.997),
    {type:'way',id:1,tags:panel(1).tags,geometry:[
      {lon:179.97,lat:.01},{lon:179.98,lat:.01},{lon:179.98,lat:.011},{lon:179.97,lat:.01}
    ]}]);
  for(const f of features)density.observe(f);
  const derived=mapped(density,features);
  assert.deepEqual(derived.filter(f=>f.properties.energy_minzoom===14).map(f=>f.id),['node-1026']);
  assert.equal(derived.at(-1).id,'way-1');
  assert.deepEqual(derived.at(-1).geometry,features.at(-1).geometry);
  assert.equal(networkTiles({type:'FeatureCollection',features:derived.filter(f=>f.id==='node-1026')},{minZoom:20,maxZoom:20}).size,0);
});

test('old candidates issue no equipment requests and new clients reject an incomplete fourth tier',async()=>{
  for(const [schema,maxzoom] of [[2,14],[3,14],[4,14],[4,20]]){
    const paths=[];
    const protocol=createEnergyNetworkProtocol({root:new URL('https://example.invalid/'),active:()=>true,
      fetcher:async url=>{paths.push(new URL(url).pathname);return Response.json({schema,dataset:'energy-network',format:'atlas-tile-bundle-1',complete:true,minzoom:5,maxzoom});}});
    const result=await protocol({url:'energynetwork://equipment/20/0/0'},new AbortController());
    assert.equal(result.data.byteLength,0);
    assert.deepEqual(paths,['/manifest.json']);
  }
});

test('the export, tiles, viewport bound and client agree across a density transition',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'atlas-panel-density-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const root=join(dir,'candidate');
  const data=[...elements,panel(1100),panel(1101,.03,.02),
    {...panel(1102),tags:{power:'plant','plant:source':'solar'}}];
  const report={schema:1,regions:1,oldestTimestamp:'2026-11-01T00:00:00Z',
    newestTimestamp:'2026-11-01T00:00:00Z',missingNodeRefs:0,missingRegions:[],
    selectionFilters:{region:currentFilter('region'),gap:currentFilter('gap/0')}};
  const read=async(pbf,{onElement})=>{for(const e of data)onElement(e);return {withoutGeometry:0};};
  const manifest=await buildExtractEnergyNetwork('fixture',report,root,{read});
  assert.equal(manifest.schema,4);
  assert.equal(manifest.denseCells,1);
  assert.deepEqual(await validateEnergyNetwork(root),manifest);
  const exported=JSON.parse(gunzipSync(await readFile(join(root,'energy-network.geojson.gz'))));
  const expected=energyNetworkGeoJSON(data);
  for(const f of expected.features)if(Number(f.properties.osm_id)<=1100)f.properties.energy_minzoom=20;
  assert.deepEqual(exported,expected);
  const files=new Set();
  const protocol=createEnergyNetworkProtocol({root:new URL('https://test.invalid/'),active:()=>true,fetcher:async url=>{
    const file=new URL(url).pathname.slice(1);
    files.add(file);
    return new Response(await readFile(join(root,file)));
  }});
  for(const [name,minZoom,maxZoom] of [['detail',12,14],['equipment',20,20]]){
    const tiles=networkTiles(expected,{minZoom,maxZoom});
    const index=JSON.parse(await readFile(join(root,name,'index.json')));
    const paths=index.bundles.map(key=>index.zoom+'/'+key).concat(index.children??[]);
    assert.ok(tiles.size);
    for(const path of paths){
      const packed=gunzipSync(await readFile(join(root,name,path+'.bundle.gz')));
      const decoded=decodeBundle(packed);
      for(const [key,value] of decoded){
        assert.deepEqual(Buffer.from(value),tiles.get(key),key);
        tiles.delete(key);
        const tile=await protocol({url:'energynetwork://'+name+'/'+key},new AbortController());
        assert.deepEqual(Buffer.from(tile.data),Buffer.from(value));
      }
    }
    assert.equal(tiles.size,0);
  }
  assert.ok(files.has('detail/index.json')&&files.has('equipment/index.json'));
  const {tiers}=await measureEnergyNetwork(root);
  const equipment=tiers.find(t=>t.zoom===20),detail=tiers.find(t=>t.zoom===14);
  assert.ok(equipment.bytes>detail.bytes);
  assert.equal(equipment.detailBytes,detail.bytes-(await readFile(join(root,'manifest.json'))).length);
  assert.equal(equipment.metadataBytes,detail.metadataBytes+(await readFile(join(root,'equipment/index.json'))).length);
});
