import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {featureFilter} from '@maplibre/maplibre-gl-style-spec';
import encode from 'vt-pbf';
import {unifyWebglStationNames} from '../styles/webgl-station-tiers.mjs';
import {installLabelProtocols,readTile} from '../styles/tile-labels.mjs';
const template=JSON.parse(await readFile(new URL('../styles/world.style.json',import.meta.url)));
const names=style=>style.layers.filter(l=>l.id.startsWith('station-')&&l.id.endsWith('-names'));
const tier=id=>id.replace(/^station-(stationMed|detail)-/,'station-common-');
const eligible=(style,zoom,p)=>names(style).filter(l=>zoom>=l.minzoom&&zoom<(l.maxzoom??24)&&featureFilter(l.filter).filter({zoom},{type:1,properties:p})).map(l=>tier(l.id));
test('one WebGL label identity preserves exact tier selection AND order at every transition',()=>{
 const style=unifyWebglStationNames(structuredClone(template));
 assert.equal(style.sources.stations.minzoom,6);
 assert.equal(style.sources.stations.url,template.sources.stations.url+'#minzoom=6&stationtiers=1');
 assert.deepEqual(style.sources.stationMed,template.sources.stationMed);
 const list=names(style);assert.equal(list.filter(l=>l.source==='stations'&&l.id.startsWith('station-detail-')).length,7);
 assert.ok(list.filter(l=>l.id.startsWith('station-detail-')).every(l=>l.minzoom===6&&!l.maxzoom));
 for(const zoom of [3,4,5.99,6,6.99,7,7.99,8,8.01,9.99,10,11,12,17,22])
 for(const station of ['train','subway','light_rail','monorail','tram',undefined])
 for(const station_size of ['large','normal','small',undefined])
 for(const feature of ['station','halt','tram_stop',undefined])
 for(const state of ['present','abandoned',undefined]){
  const p={id:'node-2000-train-station',station,station_size,feature,state,tier:6};
  assert.deepEqual(eligible(style,zoom,p),eligible(template,zoom,p),JSON.stringify({zoom,p}));
 }
 assert.deepEqual(unifyWebglStationNames(structuredClone(style)),style);
});
const origin='https://openrailwaymap.app';
const med='standard_railway_text_stations_med',detail='standard_railway_text_stations';
const props={id:'node-123-train-station',osm_id:123,osm_type:'node',feature:'station',station:'train',station_size:'large',name:'Station', 'name:en':'Station English'};
function fixture(layer,id=1){
 const p={...props,id:'node-'+id+'-train-station',osm_id:id};
 const bytes=encode.fromGeojsonVt({[layer]:{features:[{id,type:1,geometry:[[1000,1500]],tags:p}]},...(layer===detail?{standard_railway_grouped_stations:{features:[{type:1,geometry:[[50,50]],tags:{id:p.id,name:'Unrelated'}}]}}:{})},{version:2,extent:4096});
 return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
}
test('actual adapter shares physical baselines with medium markers and detail consumers, preserving names and geometry',async()=>{
 const handler={},requests=[];
 const api=installLabelProtocols({addProtocol:(id,fn)=>handler[id]=fn},{},async url=>{
  requests.push(url);const u=new URL(url),key=u.pathname.split('/');
  const layer=key[1]===med?med:detail;const id=1000+Number(key[3])*10+Number(key[4]);
  assert.ok(layer===med?Number(key[2])===7:Number(key[2])>=8,'wrong provider tier requested');
  return {ok:true,status:200,arrayBuffer:async()=>fixture(layer,id)};
 });
 const read=(url,type='arrayBuffer')=>handler.atlasstation({url:'atlasstation://en/'+url,type},new AbortController());
 try{
  const meta=(await read(origin+'/'+detail+'#minzoom=6&stationtiers=1','json')).data;
  assert.equal(meta.minzoom,6);assert.equal(meta.maxzoom,16);assert.match(meta.tiles[0],/#stationtiers=1$/);
  const [unified,marker]=await Promise.all([read(origin+'/'+detail+'/7/3/4#stationtiers=1'),read(origin+'/'+med+'/7/3/4')]);
  const ul=readTile(unified.data).layers,ml=readTile(marker.data).layers;
  assert.deepEqual(Object.keys(ul),[detail]);assert.equal(ul[detail].extent,ml[med].extent);
  assert.deepEqual(ul[detail].feature(0).properties,ml[med].feature(0).properties);
  assert.deepEqual(ul[detail].feature(0).loadGeometry(),ml[med].feature(0).loadGeometry());
  assert.equal(ul[detail].feature(0).properties.atlas_name,'Station English');
  assert.equal(requests.length,1,'same actual bytes reused, no hidden detail request');
  const [parent,baseline]=await Promise.all([read(origin+'/'+detail+'/6/2/2#stationtiers=1'),read(origin+'/'+med+'/6/2/2#underzoom=7')]);
  const a=readTile(parent.data).layers[detail],b=readTile(baseline.data).layers[med];
  assert.equal(a.length,4);assert.equal(a.length,b.length);
  for(let i=0;i<a.length;i++){assert.deepEqual(a.feature(i).properties,b.feature(i).properties);assert.deepEqual(a.feature(i).loadGeometry(),b.feature(i).loadGeometry());}
  assert.equal(requests.length,5,'four real medium children coalesced');
  const [close,old]=await Promise.all([read(origin+'/'+detail+'/8/6/8#stationtiers=1'),read(origin+'/'+detail+'/8/6/8')]);
  assert.deepEqual(new Uint8Array(close.data),new Uint8Array(old.data));
  assert.equal(requests.length,6,'same actual detail bytes reused');
  assert.match(requests.at(-1),/standard_railway_text_stations,standard_railway_grouped_stations,/);
 }finally{api.dispose();}
});
test('medium route preserves translation choice and typed identities, and rejects invalid coordinates and upstream failure',async()=>{
 const handler={},calls=[];
 const bytes=(layer,rows)=>{const b=encode.fromGeojsonVt({[layer]:{features:rows.map((p,i)=>({type:1,id:i+1,geometry:[[1000+200*i,1500]],tags:p}))}},{version:2});return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);};
 const api=installLabelProtocols({addProtocol:(id,fn)=>handler[id]=fn},{},async url=>{
  const u=new URL(url);calls.push(u.href);
  if(u.pathname.endsWith('/7/4/4'))return {ok:false,status:404};
  assert.ok(u.pathname.startsWith('/'+med+'/7/'));
  const lang=u.searchParams.get('lang');
  const rows=['node','way'].map(type=>({id:type+'-123-train-station',osm_type:type,osm_id:123,feature:'station',name:type==='node'?'Local node':'Local way',...(lang==='en'?{'name:en':type==='node'?'English node':'English way'}:{})}));
  return {ok:true,status:200,arrayBuffer:async()=>bytes(med,rows)};
 },{tileRetries:[]});
 const read=(lang,tile)=>handler.atlasstation({url:'atlasstation://'+lang+'/'+origin+'/'+detail+'/'+tile+'#stationtiers=1'},new AbortController());
 try{
  const a=readTile((await read('en','7/3/4')).data).layers[detail];
  assert.deepEqual(Array.from({length:a.length},(_,i)=>[a.feature(i).properties.id,a.feature(i).properties.atlas_name]),[['node-123-train-station','English node'],['way-123-train-station','English way']]);
  const local=readTile((await read('local','7/3/4')).data).layers[detail];
  assert.deepEqual(Array.from({length:local.length},(_,i)=>local.feature(i).properties.atlas_name),['Local node','Local way']);
  await assert.rejects(read('en','7/4/4'));
  await assert.rejects(read('en','5/1/1'),/Invalid tiered station tile/);
  assert.ok(calls.every(url=>!url.includes('/'+detail+'/')));
 }finally{api.dispose();}
});
