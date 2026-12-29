import test from 'node:test';
import assert from 'node:assert/strict';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {now, table, feed} from './fixtures/service-frequency/matching-fixture.mjs';
import {createTimetableMatcher, indexTimetableSections, bindTimetableSections, summarizeBoundTimetableSections} from '../scripts/timetable-frequency.mjs';
import {buildTiles, LAYER} from '../scripts/service-routes.mjs';
import {timetableExplanation, frequencyAvailability, installFrequencyExpiry} from '../styles/service-frequency.mjs';

function match(t, ...feeds) {
  const matcher = createTimetableMatcher(t, {now});
  for (const f of feeds) matcher.addFeed(f);
  return matcher.finish();
}
function published(t, artifact, at = now) {
  const {sections, reasons} = bindTimetableSections(t, artifact);
  const tiles = buildTiles(t, {timetables: sections, reasons, headways: {routes: [], source: {}}, now: at});
  return [...tiles].filter(([key]) => key.startsWith('12/')).flatMap(([, bytes]) => {
    const layer = new VectorTile(new Pbf(bytes)).layers[LAYER];
    return Array.from({length: layer.length}, (_, i) => layer.feature(i).properties);
  });
}
function differentSource() {
  const b = feed();
  b.source.id = 'second';
  b.source.sha256 = 'b'.repeat(64);
  return b;
}

test('no compiled routes, no identity, unconfirmed path and a verified match are separate states', () => {
  const t = table(), missing = feed(), uncertain = feed();
  missing.agencies[0].agency_name = 'Unrelated network';
  uncertain.segments = [];
  for (const [reason, feeds, words] of [
    [undefined, [], /^$/], [undefined, [{...feed(), routes: [], segments: []}], /^$/],
    ['no_identity', [missing], /No compiled timetable route/],
    ['unconfirmed', [uncertain], /could not verify/],
    ['matched', [uncertain, feed()], /matched the OSM service group/],
  ]) {
    const a = match(t, ...feeds), rows = published(t, a);
    assert.ok(rows.length);
    assert.equal(a.sections.length, reason === 'matched' ? 3 : 0);
    for (const p of rows) {
      assert.equal(p.frequency_match, reason);
      assert.match(timetableExplanation(p, now), words);
      if (reason !== 'matched') {
        assert.equal(p.frequency_am, undefined);
        assert.equal(p.frequency_status, 'unknown');
        assert.equal(frequencyAvailability(p, 'am', now).status, 'unknown');
      }
    }
  }
});

test('the matcher retains both corroborated candidates without assigning trains to either', () => {
  const t = table(), other = structuredClone(t.routes.get('r10'));
  other.key = 'r20';
  Object.assign(other.evidence.view, {relation: 20, key: 'r20', group: 'separate'});
  t.routes.set('r20', other);
  for (const w of t.ways.values()) w.routes.japan.push('r20');
  const a = match(t, feed());
  assert.equal(a.sections.length, 0);
  assert.deepEqual(a.diagnostics.services, [{relation: 10, reason: 'ambiguous'}, {relation: 20, reason: 'ambiguous'}]);
  const rows = published(t, a);
  assert.equal(new Set(rows.map(p => p.id)).size, 2);
  assert.ok(rows.every(p => p.frequency_am === undefined && /more than one/.test(timetableExplanation(p, now))));
});

test('independent archives and multiple same-feed routes stay outside the applied inventory', () => {
  const t = table(), f = feed();
  f.routes.push({...f.routes[0], route_id: 'second'});
  f.segments.push(...structuredClone(f.segments).map(s => ({...s, route_id: 'second'})));
  for (const [feeds, reason, words] of [
    [[feed(), differentSource()], 'independent_sources', /Several timetable sources/],
    [[f], 'multiple_routes', /Multiple routes/],
  ]) {
    const a = match(t, ...feeds);
    assert.equal(a.diagnostics.withheld.length, 3);
    assert.equal(a.feeds.length, 0);
    assert.equal(a.records.length, 0);
    const bound = bindTimetableSections(t, a);
    assert.equal(bound.sections.size, 0);
    assert.equal(bound.staleSections, 0);
    assert.deepEqual(summarizeBoundTimetableSections(bound, now),
      {boundWays: 0, boundSections: 0, appliedWays: 0, appliedSections: 0, appliedRelations: 0});
    const rows = published(t, a);
    assert.ok(rows.length);
    for (const p of rows) {
      assert.equal(p.frequency_conflict, reason);
      assert.match(timetableExplanation(p, now), words);
      assert.equal(p.frequency_am, undefined);
      assert.equal(p.frequency_sources, undefined);
      assert.equal(frequencyAvailability(p, 'am', now).status, 'unknown');
    }
  }
});

test('a disagreement in one segment does not hide neighbouring rates and expires independently', () => {
  const t = table(), a = feed(), b = feed();
  a.source.input_signature = b.source.input_signature = 'c'.repeat(64);
  b.source.id = 'second';
  b.source.valid_until = now / 1000 + 1;
  b.segments[0].profiles.am = {forward_tph: 30, backward_tph: 30, display_tph: 30, quality: 'scheduled'};
  const artifact = match(t, a, b);
  assert.equal(artifact.sections.length, 2);
  assert.equal(artifact.diagnostics.withheld.length, 1);
  const rows = published(t, artifact), conflict = rows.find(p => p.frequency_conflict);
  assert.equal(conflict.frequency_conflict, 'different_profiles');
  assert.match(timetableExplanation(conflict, now), /disagreed/);
  assert.equal(conflict.frequency_am, undefined);
  assert.ok(rows.some(p => Number.isFinite(p.frequency_am) && !p.frequency_conflict));
  assert.doesNotMatch(timetableExplanation(conflict, now + 1001), /disagreed/);
  assert.ok(published(t, artifact, now + 1001).every(p => !p.frequency_conflict));
  const fromHeadway = {...conflict, frequency_am: 6, frequency_high_am: 6, frequency_until: now / 1000 + 3600};
  assert.equal(frequencyAvailability(fromHeadway, 'am', now).status, 'available');
  let stamp = now, delay, refreshes = 0;
  const expiry = installFrequencyExpiry({features: () => [{properties: fromHeadway}], active: () => true,
    now: () => stamp, refresh: () => refreshes++, setTimer: (_, ms) => {delay = ms;}, clearTimer() {}});
  expiry.update();
  assert.ok(delay > 0 && delay < 1100);
  stamp += 1100; expiry.update(); assert.equal(refreshes, 1);
  expiry.pause();
});

test('a changed OSM snapshot or an older matcher cannot certify missing frequency reasons', () => {
  const t = table(), a = match(t, feed(), differentSource());
  assert.equal(bindTimetableSections(t, a).reasons.services.size, 1);
  const old = structuredClone(a); delete old.diagnostics; old.matcher_revision = 11;
  assert.equal(bindTimetableSections(t, old).reasons, undefined);
  t.ways.get(1).version = 999;
  assert.equal(bindTimetableSections(t, a).reasons, undefined);
  assert.ok(published(t, a).every(p => !p.frequency_match && !p.frequency_conflict));
  assert.equal(timetableExplanation({frequency_match: 'invented'}, now), '');
});

test('reject duplicate, overlapping, malformed and measurement-bearing diagnostic rows', () => {
  const a = match(table(), feed(), differentSource());
  for (const change of [
    d => d.services.push(d.services[0]), d => {d.services[0].reason = 'made_up';},
    d => {d.withheld[0].until = Infinity;}, d => {d.withheld[0].edge = -1;},
    d => {d.withheld[0].profiles = {am: {rate: 40}};}, d => {d.withheld[0].reason = 'invented';},
    d => {d.withheld[1] = d.withheld[0];}, d => {d.withheld[0].relation = 999;},
    d => {d.services = [];}, d => d.withheld.pop(),
  ]) {
    const copy = structuredClone(a); change(copy.diagnostics);
    assert.throws(() => indexTimetableSections(copy), /[Ii]nvalid|[Dd]uplicate/);
  }
  const overlapping = match(table(), feed());
  overlapping.diagnostics.withheld.push(a.diagnostics.withheld[0]);
  overlapping.matching.conflictingSections = 1;
  assert.throws(() => indexTimetableSections(overlapping), /Duplicate/);
});
