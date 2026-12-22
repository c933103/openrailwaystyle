import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm, utimes, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createPolarOsm, summarizePolarOsm} from '../scripts/polar-osm.mjs';

const now = () => Date.parse('2026-12-21T00:00:00Z');
const recent = '2026-12-19T00:00:00Z', old = '2026-11-17T00:00:00Z';
const body = stamp => JSON.stringify({osm3s:{timestamp_osm_base:stamp},elements:[]});

async function fixture(t, west, cached, mtime) {
  const cache = await mkdtemp(join(tmpdir(), 'polar-osm-'));
  t.after(() => rm(cache,{recursive:true, force:true}));
  const query = 'fixture', version = createHash('sha1').update(query).digest('hex').slice(0,8);
  const file = join(cache, 'polar-' + (west === null ? 'osm' : 'carto') + '-north-' + version + '.json');
  await writeFile(file, cached);
  await utimes(file, new Date(mtime), new Date(mtime));
  const warnings = [];
  const osm = createPolarOsm({cache, days:28, now, warn:m => warnings.push(m)});
  return {file, warnings, inputs:osm.inputs, read:load => osm.read('north', west, query, load)};
}

for (const west of [null, -90]) {
  test('Dec 19 mtime cannot hide Nov 17 OSM base, west=' + west, async t => {
    const {file,warnings,inputs,read} = await fixture(t, west, body(old), recent);
    let calls = 0;
    await read(async () => { calls++; return body(recent); });
    assert.equal(calls, 1);
    assert.match(warnings[0], /Expired polar OSM base 2026-11-17/);
    assert.deepEqual(inputs,[{cap:'north',west,disposition:'download',timestamp_osm_base:recent}]);
    assert.equal(await readFile(file,'utf8'),body(recent));
  });
  test('current OSM base survives old mtime without a request, west=' + west, async t => {
    const {inputs,warnings,read} = await fixture(t, west, body(recent), old);
    await read(() => assert.fail('unexpected request'));
    assert.equal(inputs[0].disposition,'cache');
    assert.equal(inputs[0].timestamp_osm_base,recent);
    assert.deepEqual(warnings,[]);
  });
}

test('expired cache is no fallback for bad or unavailable downloads', async t => {
  const {file,inputs,read} = await fixture(t,90,body(old),recent);
  for (const bad of [body(old), body('2026-11-23T00:00:00Z'), body('2026-12-21T00:00:01Z'),
    body('2026-11-31T00:00:00Z'), body('invalid'), body(undefined), body(null),
    '{"elements":[]}', '{', '{"osm3s":{"timestamp_osm_base":"2026-12-19T00:00:00Z"}}',
    JSON.stringify({...JSON.parse(body(recent)), elements:[{type:'way',id:1}]}),
    JSON.stringify({...JSON.parse(body(recent)), elements:[{type:'node',id:1,lat:89}]}),
    JSON.stringify({...JSON.parse(body(recent)), elements:[{id:1}], remark:'runtime timeout'})]) {
    await assert.rejects(read(async () => bad));
  }
  await assert.rejects(read(async () => { throw new Error('offline'); }), /offline/);
  assert.equal(await readFile(file,'utf8'),body(old));
  assert.deepEqual(inputs,[]);
});

test('recheck the exact ten inputs and the oldest quadrant at the end of the build', () => {
  const inputs = ['north','south'].flatMap(cap => [null,-180,-90,0,90].map(west =>
    ({cap, west, disposition:west === null ? 'download' : 'cache', timestamp_osm_base:recent})));
  inputs[8].timestamp_osm_base='2026-11-23T00:00:01Z';
  const check = data => summarizePolarOsm(data,28,now());
  assert.deepEqual(check(inputs), {oldestOsmBase:'2026-11-23T00:00:01.000Z', cached:8, downloaded:2});
  assert.throws(() => summarizePolarOsm(inputs,28,now()+1000), /Expired/);
  assert.throws(() => check(inputs.slice(1)), /Incomplete/);
  assert.throws(() => check([...inputs.slice(1),inputs[1]]), /duplicate/);
  assert.throws(() => check([...inputs.slice(1),{...inputs[0],disposition:'stale'}]), /Invalid/);
  for (const days of [0, -1, NaN, Infinity]) assert.throws(() => summarizePolarOsm(inputs,days,now()), /MAX_AGE/);
});
