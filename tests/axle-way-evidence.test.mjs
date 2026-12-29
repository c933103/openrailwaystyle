import test from 'node:test';
import assert from 'node:assert/strict';
import encode from 'vt-pbf';
import {installLabelProtocols,readTile} from '../styles/tile-labels.mjs';
import {encodeLoadingGauges} from '../styles/loading-gauge-list.mjs';
import {axleLoad} from '../styles/axle-load.mjs';

const normalize = (tags, i) => ({type:2,geometry:[[[0,i],[100,i]]],tags:{id:`${i+1}-0`,...tags}});
async function corrected(rows, tags, source='railway_line_high', custom) {
  const list=custom ?? (rows && encodeLoadingGauges(rows.map((r,i)=>[i+1,JSON.stringify(r)])));
  const {axleTile}=installLabelProtocols({addProtocol(){}},{},async()=>list ? {ok:true,json:async()=>list} : {ok:false,status:503},
    {dataRoot:new URL('https://example.org/data/')});
  const bytes=encode.fromGeojsonVt({[source]:{features:tags.map(normalize)}},{version:2,extent:4096});
  const layer=readTile(await axleTile(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))).layers[source];
  return tags.map((_,i)=>layer.feature(i).properties);
}

test('matched raw axle fields cannot fill in a measurement or reconcile conflicting classes', async()=>{
  const encoded=entries=>encodeLoadingGauges(entries.map(([id,value])=>[id,JSON.stringify(value)]));
  const list=encoded([[1,{track_class:'E5',axle_system:'en'}],[2,{track_class:'E5',axle_load:'20',axle_system:'en'}],
    [3,{track_class:'D4',axle_system:'en'}],[4,{axle_load:'20'}]]);
  list.observations={schema:1,ways:6,supplementalOnly:2,...encoded([
    [1,[9,[['track_class','D4']]]],[2,[3,[['track_class','D4']]]],[3,[4,[['track_class','D4']]]],
    [4,[7,[['axle_load:conditional','22 @ (maxspeed < 30)']]]],
    [5,[5,[['axle:load','18'],['construction:axle_load','32,5']]]],[6,[12,[['route_availability','10']]]],
  ])};
  const tags=Array.from({length:8},()=>({axle_load:25,track_class:'E5',axle_fields:'spoof',axle_scope:'fake'}));
  tags[6].state='disused';
  tags[7].osm_id=1;
  for(const source of ['branch_lines','railway_line_high']) {
    const p=await corrected([],tags,source,list);
    assert.deepEqual(p.map(t=>t.axle_tonnes),[undefined,20,22.5,20,undefined,undefined,25,25]);
    assert.equal(p[1].axle_per_metre,undefined);
    assert.equal(p[0].track_class,'E5');
    assert.equal(p[0].axle_lookup,'matched');
    assert.match(p[0].axle_fields,/D4/);
    assert.equal(p[2].axle_per_metre,8);
    assert.match(p[3].axle_fields,/conditional/);
    assert.equal(p[4].axle_load,undefined);
    assert.equal(p[4].track_class,undefined);
    assert.equal(p[5].axle_lookup,'matched');
    assert.equal(p[6].axle_lookup,'state');
    assert.equal(p[7].axle_lookup,'missing');
    assert.equal(p[7].axle_fields,undefined);
    assert.ok(p.every(t=>t.axle_scope===undefined));
  }
  const group=await corrected([],tags,'track_railway_line_low',list);
  assert.ok(group.every(p=>!p.axle_fields&&!p.axle_lookup&&!p.axle_scope));
});

test('malformed and absent secondary lists leave the independently checked primary fields usable', async()=>{
  const main=encodeLoadingGauges([[1,JSON.stringify({axle_load:'19'})]]);
  const secondary={schema:1,ways:1,supplementalOnly:0,...encodeLoadingGauges([[1,JSON.stringify([2,[['track_class','D4']]])]])};
  for (const observations of [undefined,null,{...secondary,ways:2},{...secondary,supplementalOnly:1},{...secondary,schema:0},
    ...[[2,[['other','bad']]],[0,[['track_class','D4']]],[2,[['maxaxleload','10']]],[2,[['track_class','D4'],['track_class','D4']]]].map(entry=>({...secondary,values:[JSON.stringify(entry)]}))]){
    const [p]=await corrected([],[{axle_load:60}],'railway_line_high',{...main,observations});
    assert.equal(p.axle_tonnes,19);
    assert.equal(p.axle_scope,observations===undefined?'base':'unavailable');
    assert.equal(p.axle_fields,undefined);
  }
});

test('a lookup is the whole observation, including deliberately absent fields',async()=>{
  const rows=[
    {track_class:'D',axle_system:'fi'}, {track_class:'C1',axle_system:'fi'},
    {track_class:'C2',axle_system:'fi',maxaxleload:'24'},
    {track_class:'D4',axle_system:'en'}, {maxaxleload:'21',axle_system:'en',axle_highway:''},
    {axle_load:'25',track_class:'C2',axle_system:'fi'},
    {axle_load:'unresolved',track_class:'CM4',axle_system:'en'}
  ];
  const tiles=rows.map(row=>({track_class:row.track_class??'C2',axle_load:20,
    'railway:track_class':'B1',maxaxleload:'9',axle_highway:'path',axle_system:'en',
    axle_tonnes:10,axle_native:'10 t',axle_per_metre:5,axle_units:'metric'}));
  for(const source of ['railway_line_high','branch_lines']){
    const output=await corrected(rows,tiles,source);
    for(const [i,p] of output.entries()){
      assert.deepEqual(axleLoad(p),axleLoad(rows[i]));
      assert.equal(p.axle_load,rows[i].axle_load);
      assert.equal(p.track_class,rows[i].track_class);
      assert.equal(p.maxaxleload,rows[i].maxaxleload);
      assert.equal(p.axle_tonnes,axleLoad(rows[i])?.tonnes);
      assert.equal(p.axle_lookup,'matched');
      assert.equal(p['railway:track_class'],undefined);
    }
    assert.equal(output[3].axle_per_metre,8);
    assert.equal(output[4].axle_per_metre,undefined);
    assert.equal(output[0].axle_native,undefined);
  }
});

test('the provider cannot resolve a national class when the record is missing or unavailable',async()=>{
  const codes=['A','B1','B2','C1','C2','D'];
  const ambiguous=codes.map(track_class=>({track_class,axle_load:20,axle_lookup:'matched',axle_system:'en'}));
  const tags=[...ambiguous,{track_class:'D4',axle_load:22.5},{axle_load:22},{track_class:'D4L'}];
  for(const [source,rows,status] of [
    ['railway_line_high',[],'missing'],
    ['railway_line_high',null,'unavailable'],
    ['track_railway_line_low',null,undefined],
  ]){
    const entries=await corrected(rows,tags,source);
    assert.deepEqual(entries.map(p=>p.axle_tonnes),[...codes.map(()=>undefined),22.5,22,22.5]);
    for(const [i, p] of entries.entries()){
      assert.equal(p.axle_lookup,status);
      if(i<codes.length){
        assert.equal(p.track_class,codes[i]);
        assert.equal(p.axle_system,'unknown');
        assert.equal(p.axle_load,undefined);
        assert.equal(axleLoad(p),null);
      }
    }
  }
});

test('a current way record is not evidence about another lifecycle state', async()=>{
  const ways=['present','proposed','construction','abandoned','disused','razed'].map(state=>({state,track_class:'D4'}));
  const entries=await corrected(ways.map(()=>({maxaxleload:'12',axle_system:'en'})),ways);
  assert.equal(entries[0].axle_tonnes,12);
  for (const p of entries.slice(1)){
    assert.equal(p.axle_lookup,'state');
    assert.equal(p.maxaxleload,undefined);
    assert.equal(p.axle_tonnes,22.5);
  }
});
