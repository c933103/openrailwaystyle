import test from 'node:test';
import assert from 'node:assert/strict';
import {energyNetworkKind, isNetworkTrack} from '../scripts/energy-network-data.mjs';

test('explicit energy types precede material hints across all mapped lifecycle stages', () => {
  for (const state of ['construction','proposed','disused','abandoned','razed','demolished','removed']) {
    const key = name => state + ':' + name;
    for (const [tags, kind, domain] of [
      [{railway:'fuel',fuel:'hydrogen'},'fuel','hydrogen'],
      [{railway:'signal','railway:signal:electricity':'pantograph_up'},'electricity_signal','electricity'],
      [{power:'line'},'line','electricity'],
      [{man_made:'goods_conveyor'},'coal_conveyor','coal'],
      [{industrial:'refinery'},'refinery','fuel'],
    ]) {
      const staged=Object.fromEntries(Object.entries(tags).map(([k,v])=>[key(k),v]));
      const result=energyNetworkKind(Object.freeze({resource:'coal',power:'pole',...staged}));
      assert.deepEqual([result.kind,result.domain,result.state],[kind,domain,state]);
    }
    assert.deepEqual(energyNetworkKind({[key('resource')]:'sand; LIGNITE'}),
      {kind:'coal_extraction',domain:'coal',minzoom:9,state});
    assert.equal(energyNetworkKind({[key('voltage')]:'380000',fuel:'hydrogen'}),null);
    assert.equal(isNetworkTrack({type:'way',tags:{railway:'rail',[state]:'no; YES'}}),false);
  }
});

test('a staged line can inherit electrical evidence without changing the current tag object', () => {
  const tags=Object.freeze({'disused:power':'line',voltage:'220000',frequency:'50','disused:frequency':'16.7'});
  const {kind,state,voltage,railwayFrequency,minzoom}=energyNetworkKind(tags);
  assert.deepEqual([kind,state,voltage,railwayFrequency,minzoom],['line','disused',220000,'16.7',5]);
  assert.equal(tags.frequency,'50');
  assert.equal(isNetworkTrack({type:'way',tags:{railway:'disused; LIGHT_RAIL'}}),true);
  assert.equal(isNetworkTrack({type:'node',tags:{railway:'rail'}}),false);
});

test('only recorded types on the feature establish its domain', () => {
  const record=Object.assign(Object.create({railway:'fuel'}),{power:'transformer'});
  assert.equal(energyNetworkKind(record).kind,'transformer');
  assert.equal(energyNetworkKind(Object.assign(Object.create(null),{power:'cable'})).kind,'cable');
  assert.equal(energyNetworkKind({power:'tower','tower:type':'termination'}),null);
});
