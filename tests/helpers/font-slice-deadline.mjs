import assert from 'node:assert/strict';

// Both font collections share the same 30 ms wait and 10 ms notification
// delay in these fixtures. Flush the fake face's promises without spending
// either budget on the time the test process waits for a CPU.
export async function checkSliceDeadline(t, {loader, defer, notified, early, late}) {
  t.mock.timers.enable({apis: ['setTimeout']});
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const advance = async ms => { t.mock.timers.tick(ms); await settle(); };
  const request = slice => loader.ensure(new Set([slice.request]));

  let released = false;
  const first = request(early).then(() => { released = true; });
  await settle();
  await advance(29);
  assert.equal(released, false);
  defer.get(early.key)();
  await settle();
  assert.equal(released, true, 'an available face releases glyphs before the deadline');
  await first;

  released = false;
  const second = request(late).then(() => { released = true; });
  await settle();
  await advance(29);
  assert.equal(released, false, 'still waiting for the missing face');
  await advance(1);
  assert.equal(released, true, 'the deadline releases glyphs even without the face');
  await second;
  await advance(30);
  assert.deepEqual(notified, [], 'neither an on-time face nor a timeout triggers a redraw');

  defer.get(late.key)();
  await settle();
  await advance(9);
  assert.deepEqual(notified, [], 'the notification delay has not elapsed');
  await advance(1);
  assert.deepEqual(notified, [[late.key]], 'only the late face needs a redraw');
  await request(late);
  await advance(30);
  assert.equal(notified.length, 1, 'a loaded slice does not report again');
}
