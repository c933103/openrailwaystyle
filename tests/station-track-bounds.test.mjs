import test from 'node:test';
import assert from 'node:assert/strict';
import {stationTracks} from '../styles/track-count.mjs';

const rail = (...parts) => ({group:'rail', parts});

test('distant track parts never enter exact station sampling, including on shared ways', () => {
  for (const [x,y,metres] of [[0,0,1],[-2000,324,0.4],[4096,4100,2]]) {
    const near = [[x-300,y],[x+300,y]];
    const zone = {inside: (a,b) => Math.abs(a-x)<=50 && Math.abs(b-y)<=40};
    const reference = stationTracks([rail(near)], [zone], metres);
    assert.equal(reference[0].tracks, 1);
    // Both endpoints are outside, but the first part crosses the station.
    // Each other part is entirely outside a different side of its box.
    const parts = [-1,1].flatMap(k => [
      [[x-200,y+500*k],[x+200,y+500*k]],
      [[x+500*k,y-200],[x+500*k,y+200]],
    ]);
    let far = 0;
    const bounded = {bounds:[x-50,y-40,x+50,y+40], inside(a,b) {
      if (Math.abs(a-x)===500 || Math.abs(b-y)===500) far++;
      return zone.inside(a,b);
    }};
    assert.deepEqual(stationTracks([rail(near,...parts)], [bounded], metres), reference);
    assert.equal(far, 0);
  }
});

test('boundary probes, bends and holes retain unbounded counts and positions', () => {
  const lines = [
    rail([[-420,30],[450,30]]), rail([[-420,-30],[0,-30],[450,-30]]),
    rail([[-270,195],[0,10],[350,140]]), rail([[-600,-120],[-600,100]]),
  ];
  const inside = (x,y) => Math.abs(x)<=120 && Math.abs(y)<=30 && Math.abs(x)>20;
  for (const scale of [.25,1,1.8]) {
    const plain = stationTracks(lines,[{inside}],scale);
    assert.ok(plain[0]?.tracks>=2);
    assert.deepEqual(stationTracks(lines,[{inside,bounds:[-120,-30,120,30]}],scale),plain);
  }
});
