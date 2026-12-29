import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {powerFacilityName,powerFacilityEnergyRows,POWER_FACILITY_LEGEND,POWER_FACILITY_EXPLANATION,POWER_FACILITY_KINDS} from '../styles/power-facilities.mjs';
import {powerFacilitiesGeoJSON} from '../scripts/power-facility-data.mjs';

const rows=properties=>Object.fromEntries(powerFacilityEnergyRows(properties));
test('electricity equipment identified by frequency or land use keeps its mapped function',()=>{
 const kinds={substation:'Electrical substation',transformer:'Transformer',plant:'Power station',
  generator:'Generator',converter:'Power converter',frequency_converter:'Power converter'};
 for(const [power,label] of Object.entries(kinds)){
  const base={power,power_kind:power==='frequency_converter'?'converter':power};
  for(const frequency of ['16.7','50; 16.67','16.666','16.66','16.667']){
   const p={...base,frequency};
   assert.equal(powerFacilityName(p),label);
   assert.equal(rows(p)['Railway connection'],'Unconfirmed (frequency only)');
   assert.equal(rows({...p,landuse:'railway'})['Railway connection'],'Unconfirmed (frequency and railway land use)');
  }
  for(const frequency of ['16.6667','16','50','unknown']){
   // A record outside the selection vocabulary cannot establish use.
   const p={...base,frequency};
   assert.equal(powerFacilityName(p),label);
   assert.equal(rows(p)['Railway connection'],'Unconfirmed (no matching railway-use tags)');
  }
  assert.equal(powerFacilityName({...base,landuse:' Railway '}),label);
  assert.equal(rows({...base,landuse:'railway'})['Railway connection'],'Unconfirmed (railway land use only)');
  const former={...base,frequency:'16.7','disused:power':power,power:undefined};
  assert.equal(powerFacilityName(former),label);
  for(const proof of [{usage:'railway'},{usage:'traction'},{railway:'rail'}]){
   const p={...base,frequency:'16.7',landuse:'railway',...proof};
   assert.equal(powerFacilityName(p),POWER_FACILITY_KINDS[p.power_kind].label);
   assert.equal(rows(p)['Railway connection'],undefined);
  }
 }
});
test('distribution, explicit traction and a provider or storage record retain distinct meanings',()=>{
 const p={power_kind:'substation',power:'substation',frequency:'16.7',substation:'distribution'};
 assert.equal(rows(p)['Substation function'],'distribution');
 assert.equal(powerFacilityName({...p,substation:'traction'}),'Traction substation');
 assert.equal(rows({...p,substation:'traction'})['Railway connection'],undefined);
 assert.equal(rows({...p,'disused:railway':'yes',power_state:'present'})['Railway connection'],'Unconfirmed (frequency only)');
 assert.equal(rows({...p,'disused:railway':'yes',power_state:'disused'})['Railway connection'],undefined);
 assert.equal(rows({...p,power_kind:'transformer',power:'transformer',transformer:'traction'})['Railway connection'],undefined);
 assert.equal(rows({feature:'substation',frequency:'16.7'})['Railway connection'],undefined);
 assert.equal(rows({power_kind:'fuel_tank',landuse:'railway',frequency:'16.7'})['Railway connection'],undefined);
 assert.match(POWER_FACILITY_EXPLANATION,/frequency or railway land use alone/i);
});
test('facility labels preserve the same servicing meaning for snapshot and provider points',()=>{
 for(const [kind,label] of [['fuel','Train refuelling point'],['coaling_facility','Steam engine coaling'],['fuel_tank','Railway fuel tank']]){
  assert.equal(powerFacilityName({power_kind:kind}),label);
  assert.equal(powerFacilityName({feature:kind}),label);
  assert.equal(powerFacilityName({feature:`general/${kind}`,type:'facility'}),label);
 }
 assert.equal(powerFacilityName({power_kind:'unknown'}),'Railway energy supply');
 assert.equal(powerFacilityName({feature:'unrecognized'}),'Railway energy supply');
});
test('generation sources never substitute for train fuel or suppress another source',()=>{
 for(const source of ['hydro','solar','wind','coal','gas','diesel']){
  assert.deepEqual(rows({'plant:source':source,'generator:source':'other'}),{'Plant energy source':source,'Generator energy source':'other'});
  assert.deepEqual(rows({fuel:'hydrogen','plant:source':source,content:'diesel'}),{'Recorded supplies':'hydrogen','Fuel tag':'hydrogen','Plant energy source':source,'Stored contents':'diesel'});
 }
 assert.deepEqual(rows({content:'diesel'}),{'Stored contents':'diesel'});
 assert.deepEqual(rows({}),{});
});
test('supply projection preserves missing, multiple, negative and conflicting evidence',()=>{
 assert.deepEqual(rows({power_kind:'fuel'}),{'Recorded supplies':'Not recorded'});
 assert.deepEqual(rows({feature:'general/fuel'}),{'Recorded supplies':'Not recorded'});
 assert.deepEqual(rows({'disused:railway':'fuel'}),{'Recorded supplies':'Not recorded'});
 assert.deepEqual(rows({fuel:'diesel; hydrogen','fuel:diesel':'yes','fuel:adblue':'yes'}),{'Recorded supplies':'diesel, hydrogen, adblue','Fuel tag':'diesel; hydrogen','Fuel tags':'fuel:adblue=yes; fuel:diesel=yes'});
 for(const flag of ['yes','no','unknown'])assert.deepEqual(rows({power_kind:'fuel',fuel:flag,'fuel:diesel':'yes'}),{'Recorded supplies':'diesel','Fuel tag':flag,'Fuel tags':'fuel:diesel=yes'});
 assert.deepEqual(rows({power_kind:'fuel',fuel:'diesel','fuel:diesel':'no','fuel:hydrogen':'unknown'}),{'Recorded supplies':'diesel','Fuel tag':'diesel','Fuel tags':'fuel:diesel=no; fuel:hydrogen=unknown'});
 assert.deepEqual(rows({power_kind:'fuel',fuel:'  ','fuel:diesel':'no'}),{'Recorded supplies':'Not recorded','Fuel tags':'fuel:diesel=no'});
 assert.deepEqual(rows({'fuel:hydrogen':' YES '}),{'Recorded supplies':'hydrogen','Fuel tags':'fuel:hydrogen= YES '});
 assert.deepEqual(rows({'fuel:diesel:payment':'yes'}),{'Fuel tags':'fuel:diesel:payment=yes'});
});
test('point presentation keeps exact source tags and mapped snapshot properties',()=>{
 const tags={railway:'fuel',fuel:'no','fuel:diesel':'yes','plant:source':'solar',content:'water'};
 const data=powerFacilitiesGeoJSON({elements:[{type:'node',id:7,lon:0,lat:0,tags}]});
 const p=data.features[0].properties,before=structuredClone(p);
 assert.equal(p.power_mark,'F');assert.equal(p.power_group,'fuel');assert.equal(p.power_state,'present');
 assert.equal(rows(p)['Recorded supplies'],'diesel');assert.equal(rows(p)['Plant energy source'],'solar');
 for(const [key,value] of Object.entries(tags))assert.equal(p[key],value);
 assert.deepEqual(p,before,'display projection never rewrites source evidence');
});
test('supply dots keep servicing labels and distinguish storage at the same colour',()=>{
 const docs=readFileSync(new URL('../docs/power-facilities.md',import.meta.url),'utf8');
 for(const [kind,label,mark] of [
  ['substation','Electricity supply','E'],
  ['charging_station','Battery charging','B'],
  ['fuel','Train refuelling point (fuel type where mapped)','F'],
  ['fuel_tank','Railway fuel tank','F'],
  ['coaling_facility','Steam engine coaling','C'],
  ['water_crane','Steam engine water','W'],
  ['water_tank','Railway water storage','W'],
 ]){
  const sample=POWER_FACILITY_LEGEND.filter(row=>row.label===label);
  assert.equal(sample.length,1,label);
  assert.equal(sample[0].symbol,'dot');
  assert.equal(sample[0].color,POWER_FACILITY_KINDS[kind].color);
  assert.equal(POWER_FACILITY_KINDS[kind].mark,mark);
 }
 for(const {symbol,label} of POWER_FACILITY_LEGEND)if(symbol==='dot')assert.ok(docs.includes(label),label);
});
test('static and runtime help stay aligned with the facility drawing and coverage limits',()=>{
 const html=readFileSync(new URL('../styles/index.html',import.meta.url),'utf8');
 assert.equal(html.match(/<p id="help-power">([^<]*)<\/p>/)?.[1],POWER_FACILITY_EXPLANATION);
 assert.match(POWER_FACILITY_EXPLANATION,/drawn as they are mapped/);
 assert.match(POWER_FACILITY_EXPLANATION,/storage alone does not establish/);
 assert.match(POWER_FACILITY_EXPLANATION,/whole electricity grid.*not yet/);
 assert.match(POWER_FACILITY_EXPLANATION,/Missing facilities do not establish an absence/);
});
test('railway-use water storage does not claim steam servicing without an explicit facility tag',()=>{
 for(const [kind,storage,label] of [['water_tank','storage_tank','Railway water tank'],['water_tower','water_tower','Railway water tower']]){
  for(const prefix of ['', 'disused:', 'construction:']){
   const storageTags={[prefix+'man_made']:storage,content:'water',usage:'railway'};
   const features=powerFacilitiesGeoJSON({elements:[{type:'way',id:71,center:{lon:0,lat:0},tags:storageTags}]}).features;
   assert.equal(features.length,1);assert.equal(features[0].properties.power_kind,kind);
   assert.equal(features[0].properties.power_mark,'W');
   assert.equal(powerFacilityName(features[0].properties),label);
   assert.equal(powerFacilityName({...features[0].properties,[prefix+'railway']:kind}),`Steam locomotive water ${kind==='water_tank'?'tank':'tower'}`);
  }
  assert.equal(powerFacilityName({power_kind:kind}),`Steam locomotive water ${kind==='water_tank'?'tank':'tower'}`,'legacy category-only snapshots keep their specific source classification');
  assert.equal(powerFacilityName({feature:`general/${kind}`}),`Steam locomotive water ${kind==='water_tank'?'tank':'tower'}`,'provider facility classifications remain specific');
 }
});
test('non-fuel additives and unknown supplies are recorded without calling them fuel types',()=>{
 for(const supply of ['adblue','diesel_exhaust_fluid','deicing','additive','unfamiliar_supply']){
  const result=rows({power_kind:'fuel',[`fuel:${supply}`]:'yes'});
  assert.equal(result['Recorded supplies'],supply);
  assert.equal(result['Fuel type'],undefined);
  assert.equal(result['Fuel tags'],`fuel:${supply}=yes`);
 }
 assert.deepEqual(rows({fuel:'diesel;adblue','fuel:hydrogen':'yes'}),{'Recorded supplies':'diesel, adblue, hydrogen','Fuel tag':'diesel;adblue','Fuel tags':'fuel:hydrogen=yes'});
});

test('network inspector keeps the evidence qualifier and all raw fuel values',()=>{
 const result=rows({supply_tier:'rail_served',siding_evidence:'Track within 35 m; connection unverified',generation_source:'solar',pipeline_substance:'hydrogen','fuel:diesel':'no'});
 assert.equal(result['Supply role'],'Rail-related site');
 assert.equal(result['Siding evidence'],'Track within 35 m; connection unverified');
 assert.equal(result['Generation source'],'solar');
 assert.equal(result['Pipeline substance'],'hydrogen');
 assert.equal(result['Fuel tags'],'fuel:diesel=no');
});
