import test from 'node:test';
import assert from 'node:assert/strict';
import {isGaugeWay} from '../scripts/build-extract-lifecycle.mjs';
import {isAxleWay,hasAxleFields} from '../scripts/build-extract-axle-load.mjs';
import {AXLE_RAIL_FILTER} from '../scripts/axle-load-lookup.mjs';
import {createAxlePartCache} from '../scripts/axle-load-parts.mjs';
import {loadingQuery} from '../scripts/loading-gauge-evidence.mjs';
import {axleLoad} from '../styles/axle-load.mjs';
import {LOADING_KEYS} from '../styles/loading-gauge-list.mjs';

test('all individual track modes carry independent axle and loading observations through both selectors',()=>{
  const tracks=['rail','light_rail','narrow_gauge','subway','monorail','funicular','tram','preserved','miniature'];
  const pattern=new RegExp(AXLE_RAIL_FILTER.match(/railway~"([^"]+)"/)[1]);
  for(const railway of [...tracks,'Rail','rail;tram','disused','abandoned','proposed','construction',
    'platform','station','tram_stop','tram_crossing','turntable','switch','pit','yes','']){
    const track=tracks.includes(railway);
    assert.equal(pattern.test(railway),track,railway);
    for(const type of ['way','node','relation']){
      const selected=track&&type==='way';
      const item=key=>({type,tags:{railway,[key]:'value'}});
      for(const key of ['axle_load','maxaxleload','railway:track_class']){
        assert.equal(isAxleWay(item(key)),selected,railway+' '+type+' '+key);
        assert.equal(isGaugeWay(item(key)),false);
      }
      assert.equal(hasAxleFields(item('maxaxleload:conditional')),selected);
      for(const key of ['loading_gauge',...LOADING_KEYS]){
        assert.equal(isGaugeWay(item(key)),selected,railway+' '+type+' '+key);
        assert.equal(isAxleWay(item(key)),false);
        assert.ok(loadingQuery.includes('way'+AXLE_RAIL_FILTER+'["'+key+'"]'));
      }
    }
  }
  assert.equal(axleLoad({track_class:'11',axle_system:'en'}),null);
  assert.equal(axleLoad({axle_load:'14',maxaxleload:'5',axle_highway:'tertiary'}).tonnes,14);
});

test('a cached axle part cannot outlive a change of track selector with the same CSV columns',async()=>{
  const parts={},requests=[];
  const load=createAxlePartCache({parts,now:()=>10000,save:async()=>{},query:async text=>{
    requests.push(text);
    return 'way\t'+requests.length+'\t\t14\t\t\t\ncount\t0\t1\t\t\t\t\n';
  }});
  const prior='way[axle_load][railway=rail];',updated='way[axle_load]'+AXLE_RAIL_FILTER+';';
  assert.equal((await load('capacity',prior,4)).rows[0][0],1);
  assert.equal((await load('capacity',updated,4)).rows[0][0],2);
  assert.equal((await load('capacity',updated,4)).downloaded,0);
  assert.deepEqual(requests,[prior,updated]);
});

test('an independent whole-way lifecycle flag vetoes both live capacity joins',()=>{
  const states=['proposed','construction','disused','abandoned','razed','demolished','removed'];
  const active={railway:'subway',loading_gauge:'G1',axle_load:'21','axle_load:conditional':'18 @ (wet)'};
  const selected=tags=>[isAxleWay,isGaugeWay,hasAxleFields].map(fn=>fn({type:'way',tags}));
  for(const state of states){
    for(const railway of ['rail','subway','tram','miniature','preserved']){
      for(const tags of [{[state]:'yes'},{[state]:'yes',highway:'secondary'},{[state]:'yes',removed:'yes'}]){
        assert.deepEqual(selected({...active,railway,...tags}),[false,false,false]);
      }
    }
    assert.deepEqual(selected({...active,[state]:'no'}),[true,true,true]);
    assert.deepEqual(selected({...active,[state+':railway']:'narrow_gauge'}),[true,true,true]);
    assert.ok(AXLE_RAIL_FILTER.includes('['+state+'!="yes"]'),state);
    assert.ok(loadingQuery.includes('['+state+'!="yes"]'),state);
  }
  assert.deepEqual(selected({...active,construction:'bridge'}),[true,true,true]);
});
