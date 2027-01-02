import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {JSDOM} from 'jsdom';
import {table, feed, now} from './fixtures/service-frequency/matching-fixture.mjs';
import {createTimetableMatcher} from '../scripts/timetable-frequency.mjs';
import {readTable, writeTable} from '../scripts/service-routes.mjs';

// Rebuild through the same input and output paths as the website. Change only
// the release metadata or profile availability, never the mapped geometry.
function rebuild(t, metadata, variant) {
  const root = mkdtempSync(join(tmpdir(), 'atlas-credit-coverage-'));
  t.after(() => rmSync(root, {recursive:true,force:true}));
  const service = join(root,'service'), source = join(root,'styles/data/service-frequency');
  mkdirSync(service); mkdirSync(source,{recursive:true});
  const rows = writeTable(table());
  writeFileSync(join(service,'service-routes.ndjson.gz'),gzipSync(rows));
  const release = {schema:3,...metadata};
  if (variant) {
    const matcher = createTimetableMatcher(readTable(rows),{now});
    matcher.addFeed(feed());
    const artifact = matcher.finish();
    for (const r of artifact.records) {
      r.properties.frequency_until = variant==='expired' ? 1 : 4102444800;
      r.profiles = variant==='missing' ? {} : {am:{rate:0,high:0,quality:'scheduled'}};
    }
    const bytes = gzipSync(JSON.stringify(artifact));
    release.applied_profiles = {file:'profiles.json.gz',sha256:createHash('sha256').update(bytes).digest('hex'),osm_sha256:artifact.osm_sha256};
    writeFileSync(join(source,'profiles.json.gz'),bytes);
  }
  writeFileSync(join(source,'manifest.json'),JSON.stringify(release));
  const credits = join(root,'credits.html');
  execFileSync(process.execPath,[join(process.cwd(),'scripts/rebuild-service-frequency.mjs'),service,credits],{cwd:root});
  const result = JSON.parse(readFileSync(join(service,'frequency-manifest.json')));
  const doc = new JSDOM(readFileSync(credits,'utf8')).window.document;
  const gap = result.gaps[0];
  assert.equal(doc.querySelector('h3').textContent,gap.region);
  assert.equal(doc.querySelector('h3 + p strong').textContent,gap.status);
  assert.equal(doc.querySelector('.coverage-reason').textContent,gap.reason);
  assert.deepEqual(result.worldwide.counts,metadata.counts);
  return {result,gap,text:doc.body.textContent};
}

test('catalogue outcomes separate historical filters, source terms and pending access from map matches',t=>{
  const metadata = {catalogue_entries:11,counts:{compiled:1,excluded:3,retry_pending:4,source_alias:1,no_rail:1,non_timetable:1},
    reason_codes:{provider_policy:2,source_terms_prohibit_derived_use:1,source_access_review:3,source_http_404:1,duplicate_static_source:1,non_timetable_format:1}};
  const {gap,text}=rebuild(t,metadata);
  assert.match(gap.reason,/Earlier country or domain filter: 2/);
  assert.match(gap.reason,/Source terms prohibit this use: 1/);
  assert.match(gap.reason,/Access review pending: 3/);
  assert.match(gap.reason,/Compiled: 1/);
  assert.match(gap.reason,/not a count of mapped routes/);
  assert.doesNotMatch(text,/Outcomes: \{|No current timetable sections matched/);
  assert.match(text,/Awaiting matched timetable snapshot/);
});

test('no inferred licence decision when the catalogue lacks complete reason counts',t=>{
  for (const reason_codes of [undefined,{provider_policy:1},{source_terms_prohibit_derived_use:3},{provider_policy:-1,source_terms_prohibit_derived_use:3},{source_access_review:2}]) {
    const {gap}=rebuild(t,{catalogue_entries:2,counts:{excluded:2},reason_codes});
    assert.match(gap.reason,/Excluded: 2/);
    assert.doesNotMatch(gap.reason,/Earlier country or domain filter|Source terms prohibit this use/);
  }
});

test('matching sections survive expiry or missing profiles without being described as unmatched',t=>{
  for (const variant of ['expired','missing','zero']) {
    const {result,gap,text}=rebuild(t,{catalogue_entries:1,counts:{compiled:1}},variant);
    assert.equal(result.matching.boundSections,3);
    assert.equal(result.matching.appliedSections,variant==='zero'?3:0);
    assert.doesNotMatch(text,/No current timetable sections matched/);
    if (variant==='zero') {
      assert.equal(result.feeds.length,1);
      assert.match(text,/dated weekday schedule/);
      assert.doesNotMatch(text,/none has a usable rate/);
    } else {
      assert.equal(result.feeds.length,0);
      assert.match(gap.reason,/Section records that still match the map: 3\. None has a usable rate/);
      assert.match(text,/does not mean trains are absent/);
    }
  }
});

test('future outcomes are counted without inventing reasons or accepting an inconsistent subtotal',async()=>{
  const {describeFrequencyInventory}=await import('../scripts/frequency-credits.mjs');
  const inventory={catalogue_entries:3,counts:{compiled:1,excluded:1,future:1}};
  const out=describeFrequencyInventory({...inventory,reason_codes:{source_access_review:1}});
  assert.match(out,/Other outcomes: 1/);
  assert.doesNotMatch(out,/Access review pending|country or domain|Source terms/);
  assert.match(describeFrequencyInventory({...inventory,catalogue_entries:4}),/breakdown is unavailable/);
  assert.match(describeFrequencyInventory({}),/breakdown is unavailable/);
});

test('regional explanations keep long names, status and reasons together without a wide table',async t=>{
  const {writeFrequencyCredits}=await import('../scripts/frequency-credits.mjs');
  const dir=mkdtempSync(join(tmpdir(),'atlas-regional-credits-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'credits.html');
  const rows=[{region:'A & B',status:'Not assessed',reason:'<Unknown>'},{region:'C',status:'Partial',reason:'z'.repeat(250)}];
  await writeFrequencyCredits([],rows,{source:{}},file);
  const d=new JSDOM(readFileSync(file,'utf8')).window.document;
  const headings=Array.from(d.querySelectorAll('h3'));
  assert.deepEqual(headings.map(h=>[h.textContent,h.nextElementSibling.textContent,h.nextElementSibling.nextElementSibling.textContent]),
    rows.map(r=>[r.region,r.status,r.reason]));
  assert.equal(d.querySelector('table'),null);
  assert.match(d.querySelector('style').textContent,/overflow-wrap:anywhere/);
});
