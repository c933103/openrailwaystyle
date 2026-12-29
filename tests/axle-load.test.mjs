import test from 'node:test';
import assert from 'node:assert/strict';
import {axleLoad,axlePaint,axleLabel,explicitAxleLoad,formatAxleLoad,SHORT_TON} from '../styles/axle-load.mjs';
import {readFile} from 'node:fs/promises';
import {installLabelProtocols,readTile} from '../styles/tile-labels.mjs';
import encode from 'vt-pbf';
import {encodeLoadingGauges} from '../styles/loading-gauge-list.mjs';
import {createExpression} from '@maplibre/maplibre-gl-style-spec';
const style=JSON.parse(await readFile(new URL('../styles/world.style.json',import.meta.url)));
test('axle loads distinguish reference categories, restricted variants and non-load classes',()=>{
 for(const [track_class,t,m] of [['A',16,5],['B2',18,6.4],['C3',20,7.2],['D4',22.5,8],['D4L',22.5,8],['E6',25,10],['CM2',21,6.4],['CE',20,8]]) {
  const a=axleLoad({track_class});assert.equal(a.tonnes,t);assert.equal(a.perMetre,m);
 }
 assert.equal(axleLoad({track_class:'D4L'}).restricted,true);
 for(const track_class of ['1','4','9','excepted','D','C1','D99','D4unknown'])assert.equal(axleLoad({track_class}),null,track_class);
 assert.equal(axleLoad({track_class:'C2',axle_system:'fi'}),null);
 assert.equal(axleLoad({track_class:'A',country:'FI'}),null);
 assert.equal(axleLoad({track_class:'C2',axle_system:'unknown'}),null);
});
test('explicit limits take precedence, units convert and malformed values stay unknown',()=>{
 assert.equal(explicitAxleLoad('22.5'),22.5);assert.equal(explicitAxleLoad('22.5 t'),22.5);
 assert.equal(explicitAxleLoad('25 st'),25*SHORT_TON);assert.equal(explicitAxleLoad('50000 lbs'),22.6796185);
 assert.equal(explicitAxleLoad('20000 kg'),20);
 for(const value of ['','none','0','-1','20;22','22 tons','22.5 t garbage','1e2'])assert.equal(explicitAxleLoad(value),null);
 assert.equal(axleLoad({axle_load:'25',track_class:'D4'}).tonnes,25);
 assert.equal(axleLoad({axle_load:'25',maxaxleload:'20',track_class:'D4'}).tonnes,20);
 assert.equal(axleLoad({axle_load:'18',maxaxleload:'20'}).tonnes,18);
 assert.equal(axleLoad({axle_load:'invalid',maxaxleload:'20'}).source,'maxaxleload');
 assert.equal(axleLoad({axle_load:'25',maxaxleload:'20'}).physical,25);
 assert.equal(axleLoad({maxaxleload:'20',track_class:'D4'}).tonnes,20);
 assert.equal(axleLoad({maxaxleload:'25',track_class:'D',axle_system:'fi'}).tonnes,25);
 assert.match(formatAxleLoad(axleLoad({maxaxleload:'25 st'}),'imperial'),/^25 short tons/);
 assert.equal(axlePaint()[0],'case');assert.equal(axleLabel('imperial').at(-1),'');
});
test('a single decimal comma is consistent across source fields, conversion and class fallback',()=>{
 for(const [raw,expected] of [['22,5','22.5'],['32,50 t','32.5 t'],['21,25 tonnes','21.25 tonnes'],
    ['25,5 st','25.5 st'],['22500,5 kg','22500.5 kg'],['50000,25 lb','50000.25 lb']]){
   for(const key of ['axle_load','maxaxleload']){
     assert.deepEqual(axleLoad({[key]:raw}),axleLoad({[key]:expected}));
   }
 }
 for(const input of ['22,500 kg','50,000 lb','22, 5','32,5;22,5','22,5,20','1.000,5','1,000.5',
   '22,5-25','22,','22,5 tons','0,00','-22,5',[22,5],{},'22,5000'])
   assert.equal(explicitAxleLoad(input),null);
 const both=axleLoad({axle_load:'32,5',maxaxleload:'22,5',track_class:'A'});
 assert.equal(both.physical,32.5);
 assert.equal(both.legal,22.5);
 assert.equal(both.tonnes,22.5);
 assert.equal(axleLoad({axle_load:'22,500 kg',maxaxleload:'32,5'}).tonnes,32.5);
 assert.equal(axleLoad({axle_load:'22,500 kg',track_class:'A'}).tonnes,16);
 assert.equal(axleLoad({axle_load:'22,500 kg',track_class:'A',axle_system:'fi'}),null);
});
test('a shared highway does not turn an unqualified legal weight into a railway limit',()=>{
 for(const key of ['highway','axle_highway']){
   for(const value of ['service','tertiary','cycleway',' pedestrian ']){
     const road={[key]:value,maxaxleload:'5'};
     assert.equal(axleLoad(road),null);
     assert.deepEqual(axleLoad({...road,axle_load:'22.5'}),axleLoad({axle_load:'22.5'}));
     assert.deepEqual(axleLoad({...road,track_class:'C2'}),axleLoad({track_class:'C2'}));
     assert.equal(axleLoad({...road,track_class:'C2',axle_system:'fi'}),null);
   }
 }
 assert.equal(axleLoad({axle_highway:'',highway:'track',maxaxleload:'18'}),null);
 assert.equal(axleLoad({axle_highway:'',maxaxleload:'5',axle_load:'22.5'}).tonnes,5);
});
test('no derived capacity, label or colour leaks through a shared-way limit',async()=>{
 const rows=[
   [17558685,{axle_load:'22.5',maxaxleload:'5',axle_highway:'tertiary'}],
   [690722664,{maxaxleload:'22.5',axle_highway:'service'}],
   [700000000,{maxaxleload:'18',axle_highway:''}],
 ];
 const list=encodeLoadingGauges(rows.map(([id,tags])=>[id,JSON.stringify({...tags,axle_system:'en'})]));
 const {axleTile}=installLabelProtocols({addProtocol(){}},{},async()=>({ok:true,json:async()=>list}),{dataRoot:new URL('https://example.org/data/')});
 for(const source of ['railway_line_high','branch_lines']){
   const features=rows.map(([id])=>({type:2,geometry:[[[0,0],[50,50]]],
     tags:{id:id+'-0',axle_load:'25',track_class:'E5',axle_native:'5 t',axle_tonnes:5,axle_units:'metric',axle_per_metre:7}}));
   const bytes=encode.fromGeojsonVt({[source]:{features}},{version:2,extent:4096});
   const layer=readTile(await axleTile(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))).layers[source];
   const [bridge,spur,rail]=rows.map((_,i)=>layer.feature(i).properties);
   assert.equal(bridge.axle_tonnes,22.5);
   assert.equal(bridge.axle_native,'22.5 t');
   assert.equal(bridge.maxaxleload,'5');
   assert.equal(bridge.axle_highway,'tertiary');
   assert.equal(spur.maxaxleload,'22.5');
   assert.equal(spur.axle_highway,'service');
   for(const key of ['track_class','axle_load','axle_tonnes','axle_native','axle_units','axle_per_metre']) assert.equal(spur[key],undefined);
   assert.equal(rail.axle_tonnes,18);
 }
});
test('decimal capacity and limits survive the joined railway tiles with raw values intact',async()=>{
 const tags=[{axle_load:'32,5'},{maxaxleload:'32,5'}, {axle_load:'22,5',maxaxleload:'22,500 kg'}, {maxaxleload:'22,500 kg'}];
 const ids=[554706192,1454738394,345788632,4];
 const rows=tags.map((tag,i)=>[ids[i],JSON.stringify({...tag,axle_system:'en'})]);
 const list=encodeLoadingGauges(rows.sort((a,b)=>a[0]-b[0]));
 const {axleTile}=installLabelProtocols({addProtocol(){}},{},async()=>({ok:true,json:async()=>list}),{dataRoot:new URL('https://example.org/data/')});
 for(const source of ['railway_line_high','branch_lines']){
   const bytes=encode.fromGeojsonVt({[source]:{features:ids.map(id=>({type:2,geometry:[[[0,0],[50,50]]],tags:{id:id+'-0'}}))}},{version:2,extent:4096});
   const f=readTile(await axleTile(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))).layers[source];
   for(let i=0;i<ids.length;i++){
     const p=f.feature(i).properties;
     for(const [key,value] of Object.entries(tags[i]))assert.equal(p[key],value);
     assert.equal(p.axle_tonnes,[32.5,32.5,22.5,undefined][i]);
     assert.equal(p.axle_native,['32.5 t','32.5 t','22.5 t',undefined][i]);
   }
 }
});
test('axle lookup is lazy, annotates detailed tiles and is shared with branch tiles',async()=>{
 const protocols={},requests=[],signal=new AbortController().signal;
 const bytes=encode.fromGeojsonVt({railway_line_high:{features:[{type:2,geometry:[[[0,0],[50,50]]],tags:{id:'123-0',track_class:'C2'}}]}},{version:2,extent:4096});
 const list=encodeLoadingGauges([[123,JSON.stringify({track_class:'C2',axle_system:'fi',maxaxleload:'20'})]]);
 const {axleTile}=installLabelProtocols({addProtocol:(k,v)=>protocols[k]=v},{},async url=>{
  requests.push(String(url));return String(url).endsWith('axle-load.json')?{ok:true,json:async()=>list}:{ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)};
 },{dataRoot:new URL('https://example.org/data/')});
 assert.equal(requests.length,0);
 const r=await protocols.atlasaxle({type:'arrayBuffer',url:'atlasaxle://https://example.org/tile'}, {signal});
 const p=readTile(r.data).layers.railway_line_high.feature(0).properties;
 assert.equal(p.axle_tonnes,20);assert.equal(p.axle_system,'fi');
 assert.equal(p.axle_native,'20 t');assert.equal(p.axle_units,'metric');
 await axleTile(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
 assert.equal(requests.filter(x=>x.endsWith('axle-load.json')).length,1);
 assert.equal(style.layers.find(l=>l.id==='axle-tracks').source,'axleRail');
 assert.equal(style.layers.find(l=>l.id==='axle-branch-overview').source,'axleBranch');
 assert.equal(style.layers.find(l=>l.id==='axle-labels').source,'axleRail');
});
test('map line labels preserve native kg/lb units and convert only the other system',()=>{
 for(const units of ['metric','imperial']){
  const compiled=createExpression(axleLabel(units));assert.equal(compiled.result,'success');
  const label=props=>{const a=axleLoad(props);return compiled.value.evaluate({zoom:15},{type:2,properties:{axle_tonnes:a.tonnes,axle_native:a.nativeLabel,axle_units:a.nativeUnits}});};
  assert.equal(label({axle_load:'22500 kg'}),units==='metric'?'22,500 kg':'24.8 short tons');
  assert.equal(label({axle_load:'50000 lb'}),units==='imperial'?'50,000 lb':'22.68 t');
 }
});


test('axle extraction rejects partial, duplicate and malformed CSV while accepting empty regions',async()=>{
 const {axleRows}=await import('../scripts/axle-load-csv.mjs');
 assert.deepEqual(axleRows('way\t123\t\t22.5\t\tD4\ncount\t0\t1\t\t\t\n',3),[[123,'22.5','','D4']]);
 assert.deepEqual(axleRows('count\t0\t0\n',0),[]);
 for(const body of ['way\t123\t\t22.5\t\tD4','way\t123\t\t22.5\t\tD4\ncount\t0\t2','<html>error</html>','way\t1\t\nway\t1\t\ncount\t0\t2']) assert.throws(()=>axleRows(body,3));
});


test('axle display preserves matching raw units and converts only between unit systems',()=>{
 const metric=axleLoad({axle_load:'22500 kg'}),imperial=axleLoad({axle_load:'50000 lb'});
 assert.equal(metric.tonnes,22.5);assert.equal(imperial.tonnes,22.6796185);
 assert.equal(metric.colour,axleLoad({axle_load:'22.5 t'}).colour);
 assert.equal(formatAxleLoad(metric,'metric'),'22,500 kg');
 assert.equal(formatAxleLoad(imperial,'imperial'),'50,000 lb');
 assert.equal(formatAxleLoad(imperial,'metric'),'22.68 t (50,000 lb)');
 assert.equal(formatAxleLoad(metric,'imperial'),'24.8 short tons (22,500 kg)');
 for(const raw of ['22.5','22.5 t','22.5 tonnes'])assert.equal(formatAxleLoad(axleLoad({axle_load:raw}),'metric'),'22.5 t');
 for(const raw of ['25 st','25 short tons'])assert.equal(formatAxleLoad(axleLoad({axle_load:raw}),'imperial'),'25 short tons');
 assert.equal(formatAxleLoad(axleLoad({axle_load:'18 t',maxaxleload:'50000 lbs'}),'metric'),'18 t','the controlling capacity supplies the native unit');
 assert.equal(formatAxleLoad(axleLoad({axle_load:'25 t',maxaxleload:'50000 lbs'}),'imperial'),'50,000 lb','the lower legal limit supplies the native unit');
 assert.equal(formatAxleLoad(axleLoad({axle_load:'invalid',maxaxleload:'50000 pounds'}),'imperial'),'50,000 lb');
});

test('a grouped track carries the shared class and capacity without borrowing a way limit or national code',async()=>{
  const requests=[],protocols={};
  const list=encodeLoadingGauges([[123,JSON.stringify({track_class:'B2',axle_system:'fi',maxaxleload:'5'})]]);
  const {axleTile}=installLabelProtocols({addProtocol:(key,fn)=>protocols[key]=fn},{},async url=>{
    requests.push(String(url));
    return {ok:true,json:async()=>list};
  },{dataRoot:new URL('https://example.org/data/')});
  const inputs=[
    {track_class:'D4',axle_load:22.5,loading_gauge:'TSI_GC'},
    {track_class:'D4L'}, {axle_load:25}, {},
    ...['A','B1','B2','C2'].map(track_class=>({track_class,axle_load:20})),
    {track_class:'D2',maxaxleload:'5',axle_tonnes:5,axle_native:'5 t',axle_highway:'tertiary'},
    {axle_load:0}, {track_class:'9'},
  ];
  const features=inputs.map((tags,y)=>({type:2,geometry:[[[0,y],[50,y]]],tags:{id:'123-0',...tags}}));
  const encodeLayers=layers=>{
    const b=encode.fromGeojsonVt(layers,{version:2,extent:4096});
    return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
  };
  const overview={track_railway_line_low:{features},standard_railway_line_low:{features:[features[3]]}};
  const inspect=tile=>{
    const values=features.map((f,i)=>tile.layers.track_railway_line_low.feature(i).properties);
    assert.deepEqual(values.map(p=>p.axle_tonnes),[22.5,22.5,25,undefined,undefined,undefined,undefined,undefined,22.5,undefined,undefined]);
    assert.equal(values[0].loading_gauge,'TSI_GC');
    assert.equal(values[1].axle_per_metre,8);
    assert.equal(values[8].axle_native,'22.5 t');
    for(const p of values.slice(4,8)){
      assert.equal(p.axle_system,'unknown');
      assert.equal(axleLoad(p),null);
    }
    for(const p of [...values,tile.layers.standard_railway_line_low.feature(0).properties]){
      assert.equal(p.id,'123-0');
      assert.equal(p.maxaxleload,undefined);
      assert.equal(p.axle_highway,undefined);
    }
  };
  inspect(readTile(await axleTile(encodeLayers(overview))));
  assert.deepEqual(requests,[]);
  const mixed=readTile(await axleTile(encodeLayers({...overview,railway_line_high:{features:[features[3]]},
    railway_line_low:{features:[features[3]]},railway_text_km:{features:[features[3]]}})));
  inspect(mixed);
  assert.equal(mixed.layers.railway_line_high.feature(0).properties.axle_tonnes,5);
  for(const name of ['railway_line_low','railway_text_km']) assert.equal(mixed.layers[name].feature(0).properties.maxaxleload,undefined);
  assert.deepEqual(requests,['https://example.org/data/axle-load.json']);
  assert.equal(protocols.atlaslg,undefined);
});

test('shared overview geometry comes from the track layer for both load views',()=>{
  for(const [id,src] of [['loading-overview','loadingLow'],['axle-overview','axleLow']]){
    const layer=style.layers.find(l=>l.id===id);
    assert.equal(layer.source,src);
    assert.equal(style.sources[src].url,style.sources.gaugeLow.url);
    assert.equal(layer['source-layer'],'track_railway_line_low');
    assert.equal(layer.metadata['atlas:category'],'track_railway_line_low');
  }
});
