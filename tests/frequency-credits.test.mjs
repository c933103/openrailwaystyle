import test from 'node:test';
import {JSDOM} from 'jsdom';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {writeFrequencyCredits} from '../scripts/frequency-credits.mjs';
import {createExpression} from '@maplibre/maplibre-gl-style-spec';
import {frequencyAvailability,frequencyBundle,serviceFrequencyPaint} from '../styles/service-frequency.mjs';
test('source credit links allow HTTP(S) and render unsafe URL labels as text',async()=>{
 const temp=await mkdtemp(join(tmpdir(),'atlas-credits-'));
 try{
  for(const url of ['javascript:alert(1)','data:text/html,<script>alert(1)</script>','file:///tmp/feed','/relative','HTTPS://example.org/feed?q="&x=1']){
   const source={terms_url:url,url,processed_url:url,license:'Credit <name>',feed_info:{},geometry_audit:{}};
   const file=join(temp,'credits.html');
   await writeFrequencyCredits([{id:'safe',name:'Rail',source}],[],{source:{url}},file);
   const html=await readFile(file,'utf8');
   assert.doesNotMatch(html,/href="(?:javascript:|data:|file:|\/relative)/i);
   assert.match(html,/Credit &lt;name&gt;/);
   if(url.startsWith('HTTPS:'))assert.match(html,/href="https:\/\/example.org\/feed\?q=%22&amp;x=1"/);
  }
 }finally{await rm(temp,{recursive:true,force:true});}
});
test('terms URLs without licence names remain visible in source credits',async()=>{
 const temp=await mkdtemp(join(tmpdir(),'atlas-terms-'));
 try{
  const file=join(temp,'credits.html');
  const target='https://example.org/source?name=rail&lang=en';
  const rows=[
   [target,''], [target,undefined], [target,'  '], [target,'CC BY 4.0'],
   ['',undefined], ['relative',undefined], ['mailto:info@example.org',''], ['', 'Licence by request'],
  ].map(([terms_url,license],i)=>({
   name:'Train '+i,source:{terms_url,license,attribution:'Operator',url:'https://example.org/feed'},
  }));
  await writeFrequencyCredits(rows,[],{source:{}},file);
  const {document}=new JSDOM(await readFile(file,'utf8')).window;
  const credits=[...document.querySelectorAll('section')].slice(0,rows.length);
  assert.equal(credits.length,rows.length);
  for(const [i,section] of credits.entries()){
   const first=section.querySelector('p');
   const links=[...first.querySelectorAll('a')].filter(a=>a.getAttribute('href')!=='data/service-routes/frequency-manifest.json');
   assert.deepEqual(links.map(a=>[a.getAttribute('href'),a.textContent]),i<4
    ? [[target,i===3?'CC BY 4.0':'Source details']] : []);
   if(i>=4)assert.doesNotMatch(first.textContent,/Source details/);
   if(i===7)assert.match(first.textContent,/Licence by request/);
   assert.equal(section.querySelector('a[href="https://example.org/feed"]').textContent,'Original feed');
  }
 }finally{await rm(temp,{recursive:true,force:true});}
});
test('with no timetable applied, the credits describe published headways, not timetables',async()=>{
 const temp=await mkdtemp(join(tmpdir(),'atlas-credits-'));
 try{
  const file=join(temp,'credits.html');
  await writeFrequencyCredits([],[],{source:{url:'https://example.org/headways',name:'Operator headways'},routes:[]},file);
  const html=await readFile(file,'utf8');
  assert.match(html,/published headways/);assert.doesNotMatch(html,/schedule\/reference profiles/);
  assert.match(html,/No timetable rate is in use in this build\. That does not mean trains are absent\./);
  assert.doesNotMatch(html,/No current timetable sections matched/);
 }finally{await rm(temp,{recursive:true,force:true});}
});
test('assembled timetable credits describe the profiles and applied sources',async()=>{
 const temp=await mkdtemp(join(tmpdir(),'atlas-credits-'));
 try{
  const file=join(temp,'credits.html');
  const source={attribution:'Fixture railway',license:'Fixture terms',terms_url:'https://example.org/terms',url:'https://example.org/feed',feed_info:{}};
  await writeFrequencyCredits([{name:'Fixture timetable',mappedRoutes:2,routesWithProfiles:1,source}],[],{source:{name:'Operator headways'}},file);
  const html=await readFile(file,'utf8');
  assert.match(html,/dated weekday schedule\/reference profiles/);
  assert.match(html,/2 mapped routes; 1 with available profiles at assembly/);
  assert.match(html,/href="data\/service-routes\/frequency-manifest\.json"/);
  assert.doesNotMatch(html,/No timetable rate is in use|No current timetable sections matched|Timetable feeds are not applied|not yet matched/);
 }finally{await rm(temp,{recursive:true,force:true});}
});
test('checked-in fallback explains the matching mechanism without claiming an assembled result',async()=>{
 const html=await readFile(new URL('../styles/frequency-credits.html',import.meta.url),'utf8');
 assert.match(html,/Coverage is partial\./);
 assert.match(html,/current timetable counts matched to OpenStreetMap service sections/);
 assert.match(html,/audited whole-route headways where available/);
 assert.match(html,/not live departures or a guarantee of service/);
 assert.match(html,/Sections without a current matched frequency profile are subdued/);
 assert.match(html,/independently available departure board/);
 assert.match(html,/fallback page has not been regenerated from an assembled frequency snapshot/);
 assert.match(html,/Applied timetable sources, current profile availability and coverage are unknown here/);
 assert.match(html,/This is not evidence of no matching timetable or no service/);
 assert.doesNotMatch(html,/Timetable feeds are not applied|not yet matched|so none is applied|No current timetable sections matched this OSM snapshot/);
 // Preserve the audited reference source and its date, without asserting it is current.
 assert.match(html,/https:\/\/www\.mtr\.com\.hk\/en\/customer\/services\/train_service_index\.html/);
 assert.match(html,/checked 2026-10-03/);
 assert.match(html,/Seventeen audited whole-route profiles on OSM geometry/);
});
test('fallback and documentation distinguish subdued measured zero from missing frequency evidence',async()=>{
 const now=Date.parse('2026-10-16T00:00:00Z');
 const paint=serviceFrequencyPaint({serviceWidth:'frequency',frequencyPeriod:'peak',peakPhase:'am'},now);
 const evaluate=(expression,properties)=>{
  const result=createExpression(expression);
  assert.equal(result.result,'success');
  return result.value.evaluate({zoom:12},{type:2,properties});
 };
 for(const [rate,expiry,status,width,opacity] of [[0,1,'available',1.5,.35],[6,1,'available',3,1],[null,1,'unknown',3.5,.45],[0,-1,'expired',3.5,.45]]){
  const timetable={properties:{frequency_until:now/1000+expiry},profiles:rate===null?{}:{am:{rate,quality:'scheduled'}}};
  const properties=frequencyBundle([{ref:'fixture',kind:'subway'}],[[[0,0],[1,1]]],null,[timetable],now)[0];
  const availability=frequencyAvailability(properties,'am',now);
  assert.equal(availability.status,status);
  assert.equal(evaluate(paint.width,properties),width);
  assert.equal(evaluate(paint.opacity,properties),opacity);
  if(rate===0&&expiry>0)assert.match(availability.text,/^0\/h\/direction/);
 }
 for(const path of ['styles/frequency-credits.html','docs/service-frequency.md']){
  const text=(await readFile(new URL('../'+path,import.meta.url),'utf8')).replace(/\s+/g,' ');
  assert.match(text,/Sections without a current matched frequency profile are subdued/);
  assert.match(text,/A measured zero remains an available profile and is drawn as a thin, subdued line; unknown is not zero/);
  assert.doesNotMatch(text,/A subdued line (?:has|means)/);
 }
});
test('display-only URLs from published metadata are not credit destinations',async()=>{
 const {publishedMetadata}=await import('../scripts/assemble-global-frequency.mjs');
 const temp=await mkdtemp(join(tmpdir(),'atlas-published-links-'));
 try{
  const file=join(temp,'credits.html');
  const direct='https://rights.example.test/legal/';
  const summary=publishedMetadata([{name:'Bridge',source:{
   attribution:'Rail & Co.',terms_url:'https://terms.example.test/lookup?id=12',license:'Rail <Licence>',
   url:'https://feed.example.test/route?a=1&b=2',processed_url:'https://copy.example.test/rail.zip',
   rights:{terms_urls:[direct],evidence:[{terms_url:direct},{terms_url:direct}]},
  }}]);
  assert.equal(new URL(summary[0].source.terms_url).searchParams.get('id'),'[redacted]');
  await writeFrequencyCredits(summary,[],{source:{url:'https://operator.example.test/lookup?q=[redacted]'}},file);
  const d=new JSDOM(await readFile(file,'utf8')).window.document;
  const anchors=[...d.links].filter(a=>a.hostname.endsWith('.example.test'));
  assert.deepEqual(anchors.map(a=>[a.href,a.textContent]),[
   [direct,'Additional terms'],['https://copy.example.test/rail.zip','Transitous processed feed'],
  ]);
  assert.match(d.body.textContent,/Rail & Co\. Rail <Licence> \(link unavailable\)/);
  assert.match(d.body.textContent,/Original feed \(link unavailable\)/);
  assert.match(d.body.textContent,/Published average headways \(link unavailable\)/);
 }finally{await rm(temp,{recursive:true,force:true});}
});
test('no guessed links; ordinary URLs stay intact and the source credit survives',async()=>{
 const {createHash}=await import('node:crypto');
 const temp=await mkdtemp(join(tmpdir(),'atlas-credit-target-'));
 try{
  const file=join(temp,'credits.html');
  const ordinary='https://rail.example.test/data?id=5&lang=en#faq';
  const extra=['https://terms.example.test/changed','http://example.test/plain','https://example.test/a?lang=en',
   'https://example.test/a#section','https://example.test/not-listed','relative','data:text/plain,example'];
  const rights={terms_urls:extra.filter(x=>!x.endsWith('not-listed')),evidence:extra.map((terms_url,i)=>({terms_url,
    terms_url_sha256:createHash('sha256').update(i?terms_url:'different').digest('hex')}))};
  const source={terms_url:'https://example.test/info?lang=en&row=%5Bredacted%5D',license:'   ',
   attribution:'Metro',url:ordinary,processed_url:'https://example.test/feed?lang=[redacted]',rights};
  await writeFrequencyCredits([{name:'A',source}],[],{source:{}},file);
  const d=new JSDOM(await readFile(file,'utf8')).window.document;
  const section=d.querySelector('section');
  assert.match(section.textContent,/Metro Source details \(link unavailable\)/);
  assert.match(section.textContent,/Transitous processed feed \(link unavailable\)/);
  assert.deepEqual([...section.querySelectorAll('a')].map(a=>a.getAttribute('href')),
   ['data/service-routes/frequency-manifest.json',ordinary]);
 }finally{await rm(temp,{recursive:true,force:true});}
});

test('Service help distinguishes local evidence, an online list and a missing observation',async()=>{
 const dom=new JSDOM(await readFile(new URL('../styles/index.html',import.meta.url),'utf8'));
 try{
  const doc=dom.window.document;
  const source=doc.getElementById('help-sources').nextElementSibling;
  assert.match(source.querySelector('a[href="frequency-credits.html"]').textContent,/online/i);
  assert.match(source.textContent,/connection/i);
  const guide=doc.getElementById('help-service-frequency');
  assert.ok(guide);
  for(const term of [/By frequency/,/subdued/i,/zero/i,/unknown/i,/expired/i,/Service data status/,/section/i,/period/i,/source/i]){
   assert.match(guide.textContent,term);
  }
 }finally{dom.window.close();}
});
