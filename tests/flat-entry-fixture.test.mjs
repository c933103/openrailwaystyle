import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {flatEntryFixture} from '../scripts/flat-entry-fixture.mjs';

test('accept root fallback flag in any position and preserve other source bytes',()=>{
  for (const flag of ['data-flat-entry="staged"', "data-flat-entry='staged'", 'DATA-FLAT-ENTRY=staged']) {
    for (const attrs of [flag+' lang="en" data-atlas-reference-worker="1"', 'lang="en" '+flag+' data-atlas-reference-worker="1"', 'lang="en" data-atlas-reference-worker="1" '+flag]) {
      const html='<!doctype html><html '+attrs+'><body><script>const text = "unchanged";</script></body></html>';
      const entry=flatEntryFixture(html);
      assert.equal(entry.staged,true);
      assert.equal(entry.rollback(), html.replace(flag,''));
      assert.equal(flatEntryFixture(entry.rollback()).staged,false);
    }
  }
});

test('wrong, missing or non-root flags cannot qualify the entry',()=>{
  for (const html of ['<html data-flat-entry="off">', '<html data-flat-entry="staged-other">', '<html><body data-flat-entry="staged">', '<!-- <html data-flat-entry="staged"> --><html>', '<html data-other=\'data-flat-entry="staged"\'>']) {
    const entry=flatEntryFixture(html);
    assert.equal(entry.staged,false);
    assert.throws(()=>entry.rollback(), /must enable fallback/);
  }
});

test('actual packaged entry and rollback preserve the independent worker marker',async()=>{
  const page=await readFile(new URL('../styles/index.html',import.meta.url),'utf8');
  const fixture=flatEntryFixture(page);
  assert.equal(fixture.staged,true);
  assert.ok(page.includes('data-atlas-reference-worker="1"'));
  const rollback=fixture.rollback();
  assert.equal(rollback,page.replace('data-flat-entry="staged"',''));
  assert.equal(flatEntryFixture(rollback).staged,false);
  assert.ok(rollback.includes('data-atlas-reference-worker="1"'));
});
