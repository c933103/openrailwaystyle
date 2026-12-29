import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gunzipSync, gzipSync} from 'node:zlib';
import {speedRecords} from '../scripts/speed-tags.mjs';
import {parseLine} from '../scripts/extract-elements.mjs';
import {SPEED_BYTES, speedWay, speedLookup, speedRows, readSpeedPart} from '../styles/speed-tags.mjs';

const oldest = '2026-11-26T21:21:01Z', newest = '2026-12-23T12:12:49Z';
const index = '20261223T121403Z-51311169920';
const manifest = {complete: true, oldestSource: oldest, newestSource: newest, extract: {index}};
const condition = '50 @ (06:00-22:00); 40 @ (22:00-06:00)';
const fixture = {schema: 1, parts: 64, part: 0, count: 2, index, complete: true, oldest, newest,
  dictionary: [[['railway','tram'],['maxspeed:conditional',condition]], [['railway','monorail']]],
  ways: [64,14,0,128,1,1]};
const dir = async t => {
  const root = await mkdtemp(join(tmpdir(), 'speeds-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  return root;
};

test('speed evidence includes way versions before selection and missing geometry, never nodes or relations', async t => {
  const s = speedRecords(), root = await dir(t);
  const collect = (line, keep = () => true) => parseLine(line, keep, {onWayTags: s.add});
  assert.equal(collect('w64 v14 Trailway=tram,maxspeed:conditional=50%20%@%20%(06:00-22:00);%20%40%20%@%20%(22:00-06:00) Nn1xy'), null);
  assert.equal(collect('w192 v1 Trailway=monorail Nn1x1y2', () => false), undefined);
  collect('n64 v1 Trailway=rail,maxspeed=60 x2 y1');
  collect('r64 v1 Trailway=rail,maxspeed=60 M');
  collect('w256 v1 Trailway=station,maxspeed=120 Nn1x1y2');
  collect('w320 v1 Trailway=abandoned,maxspeed=100 Nn1x1y2');
  assert.deepEqual(s.totals, {schema:1, parts:64, ways:2, withSpeedKeys:1});
  await s.write(root, manifest);
  assert.equal((await readdir(root)).length, 64);
  const data = JSON.parse(gunzipSync(await readFile(join(root, '0.json.gz'))));
  assert.deepEqual(data, fixture);
  const read = readSpeedPart(data, 0);
  assert.deepEqual(read(64).tags, fixture.dictionary[0]);
  assert.equal(read(192).version, 1);
  assert.equal(read(128).tags, undefined);
  assert.equal(read(256).tags, undefined);
  assert.throws(() => read(65), /partition/);
});

test('track modes, state conflicts and shared roads preserve literal keys without evaluating or converting', async t => {
  const s = speedRecords(), root = await dir(t);
  const modes = ['rail','narrow_gauge','light_rail','subway','tram','monorail','funicular','preserved','miniature'];
  for (const [i, railway] of modes.entries()) s.add(1+i*64, 10, {railway, highway:'residential',
    'railway:preferred_direction':'backward', disused:'yes', construction:'yes', abandoned:'no',
    maxspeed:'30 mph', 'maxspeed:forward':'signals', 'railway:maxspeed':'10',
    'maxspeed:freight:conditional':'5 @ (wet)', 'maxspeed:tilting':'35 mph',
    'proposed:maxspeed':'99', 'source:maxspeed':'<a>observed</a>', 'maxspeed:designed':'130',
    'maxspeed:__proto__':'a', 'maxspeedx':'x', 'notmaxspeed':'y', name:'omit'});
  s.add(577, 11, {railway:'rail'});
  s.add(641, 13, {railway:'rail'});
  await s.write(root, {...manifest,complete:false});
  const packed = JSON.parse(gunzipSync(await readFile(join(root, '1.json.gz'))));
  assert.equal(packed.dictionary.length, modes.length+1);
  const read = readSpeedPart(packed, 1);
  for (const [i, railway] of modes.entries()) {
    const record = read(1+i*64);
    assert.equal(record.tags[0][1], railway);
    const rows = speedRows(record, 9), text = JSON.stringify(rows);
    for (const literal of ['Partial coverage','different versions','2026-11-26 to 2026-12-23','road traffic',
      'railway:preferred_direction=backward','maxspeed:forward=signals','railway:maxspeed=10','maxspeed=30 mph',
      'maxspeed:freight:conditional=5 @ (wet)','proposed:maxspeed=99','maxspeed:tilting=35 mph',
      'source:maxspeed=<a>observed</a>','maxspeed:designed=130','maxspeed:__proto__=a','disused=yes','construction=yes'])
      assert.ok(text.includes(literal), literal);
    assert.doesNotMatch(text, /abandoned=|omit|maxspeedx|notmaxspeed|km\/h/);
  }
  assert.equal(read(641).version, 13);
  assert.match(JSON.stringify(speedRows(read(577), 11)), /No maxspeed key/);
  assert.match(JSON.stringify(speedRows(read(65+640))), /no match/);
});

test('a mislabeled, duplicate, truncated or corrupt partition never reports a missing way', async t => {
  for (const changed of [{complete:0},{schema:2},{part:1},{parts:63},{index:''},{oldest:'bad'},
    {oldest:'2027-01-01T00:00:00Z'},{count:1},{ways:[64,14,0]},{ways:[64,14,0,0,1,1]},
    {ways:[64,14,0,1,1,1]},{ways:[64,14,0,128,0,1]},{ways:[64,14,0,128,1,10]},
    {dictionary:[[],[]]},{dictionary:[[['railway','rail'],['railway','tram']]]},
    {dictionary:[[['railway',1]]]}]) {
    assert.throws(() => readSpeedPart({...structuredClone(fixture),...changed},0), /Invalid/);
  }
  const s = speedRecords(), root = await dir(t);
  assert.throws(() => s.add(64, 0, {railway:'rail'}), /versioned/);
  for (let i=0;i<2;i++) s.add(64,1,{railway:'tram'});
  await assert.rejects(s.write(root, manifest), /Invalid way speed record/);
});

test('select a single unambiguous track, without guessing from proximity, chain or rendered ID', () => {
  const selected = (properties, source = 'railway') => speedWay({id:5, source, properties});
  assert.equal(selected({id:'475364618-0'}), 475364618);
  assert.equal(selected({osm_type:'way',osm_id:'64',id:'way-64',state:'present'}, 'branchLines'), 64);
  assert.equal(selected({id:5}, 'railway'),5);
  for (const id of [5,'5-0','way-5'])
    assert.equal(selected({id}, 'speed'),undefined,'a grouped speed line only has a representative ID');
  assert.equal(speedWay({source:'railway',sourceLayer:'speed_railway_line_low',properties:{id:'5-0'}}),undefined);
  for (const p of [{},{id:0},{id:'way-1-x'},{id:1,osm_id:2},{id:'chain-5',osm_id:5},
    {id:1,osm_way_count:2},{id:5,osm_type:'node'},{id:'node-5'},{id:2,state:'disused'},
    {id:'9007199254740992'}]) assert.equal(selected(p),undefined);
  assert.equal(selected({id:5}, 'openmaptiles'),undefined);
});

test('request one part on demand, share pending reads, retry failures and accept HTTP-decoded data', async t => {
  let calls = 0;
  const get = speedLookup(async (url, options) => {
    calls++;
    assert.equal(url, 'data/speed-tags/0.json.gz');
    assert.equal(options.cache, 'no-cache');
    if (calls === 1) return new Response('', {status:404});
    if (calls === 2) return new Response('bad data');
    return Response.json(fixture);
  });
  assert.equal(calls, 0);
  await assert.rejects(get(64), /unavailable/);
  await assert.rejects(get(64), SyntaxError);
  const [a,b,c] = await Promise.all([get(64),get(192),get(128)]);
  assert.equal(calls,3);
  assert.deepEqual([a.flagged,b.flagged,c.flagged],[false,false,false]);
  assert.ok(a.rows.some(([title,value]) => title === 'Condition' && value === 'maxspeed:conditional='+condition));
  assert.match(JSON.stringify(b),/No maxspeed/);
  assert.match(JSON.stringify(c),/no match/);
  await assert.rejects(get(-1), /Invalid/);
  const root = await dir(t), s = speedRecords();
  s.add(1, 5, {railway:'light_rail', 'maxspeed:backward':'40 knots', construction:'yes'});
  await s.write(root, manifest);
  const gzip = speedLookup(async url => new Response(await readFile(join(root, url.split('/').pop()))));
  const result = await gzip(1);
  assert.equal(result.flagged, true);
  assert.match(JSON.stringify(result.rows), /maxspeed:backward=40 knots/);
});

test('reject partial and oversized bodies, including decoded gzip, and bound a stalled request', async () => {
  const huge = Buffer.alloc(SPEED_BYTES+1, 32);
  for (const response of [new Response(huge), new Response(gzipSync(huge))]) {
    await assert.rejects(speedLookup(async () => response)(64), /large|limit|exceed/i);
  }
  await assert.rejects(speedLookup(async () => Response.json(fixture,{status:206}))(64), /unavailable/);
  let aborted;
  const get = speedLookup((url, {signal}) => {
    aborted = signal;
    return new Promise(() => {});
  }, 15);
  await assert.rejects(get(64), {name:'TimeoutError'});
  assert.ok(aborted.aborted);
});
