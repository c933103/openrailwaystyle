import test from 'node:test';
import assert from 'node:assert/strict';
import {createRareHanFonts} from '../styles/rare-han.mjs';
import {createWorldFonts} from '../styles/world-font.mjs';

const root = 'https://atlas.example/fonts/';
const fonts = {add() {}, delete() {}};
const index = data => ({ok:true, json:async () => data});
const tick = () => new Promise(resolve => setImmediate(resolve));

test('a font outage schedules one wake-up, and warmed tiles need no further timers', async t => {
  const timers = t.mock.method(globalThis, 'setTimeout');
  t.after(() => { for (const call of timers.mock.calls) clearTimeout(call.result); });
  const blocks = Array.from({length:48}, (_, i) => 512+i);
  let reads = 0, now = 0;
  const loader = createRareHanFonts({root, fonts, now:() => now,
    FontFace:class { async load() { reads++; if (!now) throw new Error('Unavailable'); } },
    fetcher:async () => index({blocks})});
  const wanted = new Set(blocks);
  await loader.ensure(wanted);
  assert.equal(reads, 48);
  assert.equal(timers.mock.calls.filter(call => call.arguments[1] === 60050).length, 1);
  now = 60051;
  await loader.ensure(wanted);
  assert.equal(reads, 96);
  const before = timers.mock.callCount();
  for (let i=0; i<100; i++) await loader.ensure(new Set([...wanted, 0x300]));
  assert.equal(timers.mock.callCount(), before, 'loaded and unlisted blocks need no wait');
  assert.equal(reads, 96);
});

test('a shared font retry wakes again for later slices and redraws the right glyphs', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let now = 0;
  const advance = async ms => { now += ms; t.mock.timers.tick(ms); await tick(); };
  const reads = [], redraws = [];
  const loader = createWorldFonts({root, fonts, now:() => now, retryDelay:200, notifyDelay:5,
    onLoad:keys => redraws.push([...keys]),
    FontFace:class {
      constructor(family, source) { this.source = source; }
      async load() { reads.push(this.source); if (now < 200) throw new Error('Offline'); }
    },
    fetcher:async () => index({families:{arabic:{400:[6, 7]}}})});
  const request = block => ({family:'arabic',weight:400,block});
  await loader.ensure(new Set([request(6)]));
  await advance(100);
  await loader.ensure(new Set([request(7)]));
  await advance(149);
  assert.equal(reads.length, 2);
  await advance(1);
  assert.equal(reads.length, 3);
  assert.equal(loader.isLoaded(request(6)), true);
  assert.equal(loader.isLoaded(request(7)), false);
  assert.deepEqual(redraws, []);
  await advance(5);
  assert.deepEqual(redraws, [['arabic:400:6']]);
  await advance(94);
  assert.equal(reads.length, 3);
  await advance(1);
  assert.equal(reads.length, 4);
  await advance(5);
  assert.deepEqual(redraws, [['arabic:400:6'], ['arabic:400:7']]);
  assert.equal(loader.isLoaded(request(7)), true);
});

for (const failure of ['construct','register','load','manifest']) {
  test('a synchronous font '+failure+' error releases the tile and can recover', async t => {
    t.mock.timers.enable({apis:['setTimeout']});
    let now = 0, loads = 0, attempts = 0;
    const redraws = [], registrations = new Set();
    const fail = step => { if (failure === step && !now) throw new Error('Unavailable'); };
    const loader = createRareHanFonts({root, now:() => now, retryDelay:1000, notifyDelay:10,
      onLoad:blocks => redraws.push([...blocks]),
      fonts:{add(face) { fail('register'); registrations.add(face); }, delete(face) { registrations.delete(face); }},
      FontFace:class {
        constructor() { attempts++; fail('construct'); }
        load() { fail('load'); loads++; return Promise.resolve(this); }
      },
      fetcher:async () => index(!now && failure === 'manifest' ? {} : {blocks:[0x2a7]})});
    const wanted = new Set([0x2a7]);
    await loader.ensure(wanted);
    const failedAttempts = attempts;
    await loader.ensure(wanted);
    assert.equal(attempts, failedAttempts);
    assert.equal(loads, 0);
    assert.equal(registrations.size, 0);
    now = 1050;
    t.mock.timers.tick(now); await tick();
    assert.equal(loads, 1);
    assert.equal(attempts, failedAttempts+1);
    t.mock.timers.tick(10);
    assert.deepEqual(redraws, [[0x2a7]]);
    assert.equal(registrations.size, 1);
  });
}

test('an unresponsive shared font index is aborted only at its own deadline', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let signal;
  const loader = createWorldFonts({root, fonts, FontFace:class {}, wait:30, indexTimeout:60,
    fetcher:async (url, options) => {
      signal = options.signal;
      return {ok:true, json:() => new Promise(() => {})};
    }});
  const tile = loader.ensure(new Set([{family:'arabic',weight:400,block:6}]));
  await tick();
  t.mock.timers.tick(30);
  await tile;
  assert.equal(signal.aborted, false, 'a single tile leaving still allows the font to arrive');
  t.mock.timers.tick(30);
  await tick();
  assert.equal(signal.aborted, true);
});
