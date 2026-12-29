import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {waitForMapReady, waitForMapViewport} from '../scripts/browser-map-ready.mjs';
import {setDefaultTimeout} from '../scripts/wait-until.mjs';

test('viewport readiness polls the requested map until movement, style and tile work end', async () => {
  const states = [[true,true,true], [false,false,true], [false,true,false], [false,true,true]];
  const page = {evaluate:async (condition, key) => {
    const [moving,loaded,tiles] = states.shift();
    const map = {isMoving:()=>moving, loaded:()=>loaded, areTilesLoaded:()=>tiles};
    return runInNewContext(`(${condition})(key)`, {window:{fixture:map},key});
  }};
  assert.equal(await waitForMapViewport(page, 'fixture'), true);
  assert.equal(states.length, 0);
});

test('a stuck viewport has the page deadline and renderer errors are still fatal', async () => {
  const page = {setDefaultTimeout() {}, evaluate:() => new Promise(() => {})};
  setDefaultTimeout(page, 100);
  await assert.rejects(waitForMapViewport(page, 'reviewMap'), /Timed out after 100 ms/);
  const error = new Error('missing fixture map');
  await assert.rejects(waitForMapViewport({evaluate:async () => { throw error; }}, 'reviewMap'),
    thrown => thrown === error);
});

test('map readiness keeps the real selector, attached state and 60 second gate', async () => {
  const calls = [];
  await waitForMapReady({waitForSelector: async (...args) => calls.push(args), locator: () => assert.fail('no diagnostic on success')}, [], {log: () => assert.fail('no diagnostic on success')});
  assert.deepEqual(calls, [['body[data-map-ready="true"]', {state: 'attached', timeout: 60000}]]);
});

test('startup timeout reports page errors and status but rethrows the original failure', async () => {
  const timeout = new Error('original readiness timeout'), errors = ['missing export'], messages = [];
  const page = {
    waitForSelector: async () => { throw timeout; },
    locator: selector => { assert.equal(selector, '#map-status'); return {textContent: async options => { assert.deepEqual(options, {timeout: 1000}); return 'Map libraries could not load.'; }}; },
  };
  await assert.rejects(waitForMapReady(page, errors, {log: (...args) => messages.push(args)}), error => error === timeout);
  assert.deepEqual(messages, [['MAP_STARTUP_DIAGNOSTIC', JSON.stringify({errors, status: 'Map libraries could not load.'})]]);
  assert.deepEqual(errors, ['missing export']);
});

test('unreadable page or failed logging cannot hide or replace a readiness failure', async () => {
  const timeout = new Error('original readiness timeout');
  await assert.rejects(waitForMapReady({
    waitForSelector: async () => { throw timeout; },
    locator: () => ({textContent: async () => { throw new Error('page closed'); }}),
  }, [], {log: () => { throw new Error('logging failed'); }}), error => error === timeout);
});
