import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>JSON.parse(readFileSync(name+'-proof.json'));
const station=rows=>rows.filter(t=>t.scope==='provider'&&t.path.startsWith('/standard_railway_text_stations,'));
function requestSummary(rows,byVariant) {
  assert.equal(rows.length,Object.values(byVariant).reduce((a,b)=>a+b,0));
  const counts={};
  for(const row of rows) {
    const k=row.search||'(native)';
    assert.equal(row.status,200);
    (counts[k]??=[]).push(row.path);
  }
  assert.deepEqual(Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,v.length])),byVariant);
  for(const paths of Object.values(counts)) assert.equal(new Set(paths).size,paths.length);
  if(counts['?lang=en']) assert.deepEqual([...counts['(native)']].sort(),[...counts['?lang=en']].sort());
  return rows.reduce((a,b)=>a+b.bytes,0);
}
const expectedEnglish={'(native)':9,'?lang=en':9}, expectedNative={'(native)':9};
const metrics=[];
for(const control of ['english','local','baseline']){
 const cases=read(control);
 assert.deepEqual(cases.map(c=>c.renderer),['canvas','webgl']);
 for(const c of cases){
   assert.ok(c.cold.rail>0);
   assert.deepEqual(c.cold.names,[control==='english'?'EnglishVisited':'VisitedStop']);
   const all=station(c.wire), phase=s=>all.filter(t=>t.phase===c.renderer+'-'+s), cold=phase('online');
   const bytes=requestSummary(cold,control==='local'?expectedNative:expectedEnglish);
   assert.equal(new Set(c.coldFetches.map(f=>new URL(f.url).search)).size,control==='local'?1:2);
   const info={control,renderer:c.renderer,name:c.cold.names[0],coldFullUrls:cold.length,coldBodyBytes:bytes};
   if(control==='baseline'){
     assert.equal(phase('warm').length,0);
     assert.equal(phase('rail-fault-known-after-restart').filter(t=>t.status===200).length,0);
     assert.deepEqual(c.known.names,[]);
     assert.deepEqual(c.stationary.names,['VisitedStop']);
     assert.equal(c.onlineEvents,0);
     assert.equal(requestSummary(phase('rail-restored-stationary'),expectedEnglish),bytes);
     info.warmWire=0;
     info.stationaryRecoveryFullUrls=phase('rail-restored-stationary').length;
     info.sameViewMs=Math.round(c.stationaryMs);
   }
   metrics.push(info);
 }
}
console.log(JSON.stringify(metrics,null,2));
