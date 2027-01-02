// Enrich the already published OSM snapshot. No Overpass or viewer requests.
// The Service view draws OSM routes only (service-routes.mjs): timetable
// feeds add no lines. The worldwide assembly supplies calendar-aware counts
// bound to matched OSM service sections; changed bindings remain unknown.
import {readFile,mkdir,writeFile,readdir,rm} from 'node:fs/promises';
import {gunzipSync,gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {createTimetableMatcher,bindTimetableSections,summarizeBoundTimetableSections} from './timetable-frequency.mjs';
import {consumeFrequencyTiles} from './service-routes.mjs';
import {readServiceTable} from './service-routes-files.mjs';
import {loadTimetableServices} from './gtfs-service.mjs';
import {describeFrequencyInventory,writeFrequencyCredits} from './frequency-credits.mjs';
import {serviceAcquisitionForBuild} from './service-status-manifest.mjs';
import {FREQUENCY_PROFILES} from '../styles/service-frequency.mjs';
const directory=process.argv[2] || 'styles/data/service-routes';
const catalog=JSON.parse(await readFile(new URL('../styles/service-headways.json',import.meta.url),'utf8'));
let raw;
try{raw=await readFile(`${directory}/service-routes.ndjson.gz`);}catch(error){if(error.code==='ENOENT'){raw=gzipSync('');}else throw error;}
const acquisition=await serviceAcquisitionForBuild(directory,raw);
const fixture=process.argv.includes('--fixtures');
const {registry,feeds}=await loadTimetableServices(fixture?new URL('../tests/fixtures/service-frequency/registry.json',import.meta.url):undefined);
const table=await readServiceTable(raw);
let applied={schema:1,records:[],sections:[],feeds:[],matching:{}};
let global;
if(!fixture){
  try{global=JSON.parse(await readFile('styles/data/service-frequency/manifest.json','utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(global&&global.schema!==3)throw new Error('Invalid worldwide frequency snapshot');
  if(global?.applied_profiles){
    if(global.applied_profiles.file!=='profiles.json.gz')throw new Error('Invalid applied profile path');
    const bytes=await readFile('styles/data/service-frequency/profiles.json.gz');
    if(createHash('sha256').update(bytes).digest('hex')!==global.applied_profiles.sha256)throw new Error('Applied timetable digest mismatch');
    applied=JSON.parse(gunzipSync(bytes,{maxOutputLength:512_000_000}).toString());
    if(applied.osm_sha256!==global.applied_profiles.osm_sha256)throw new Error('Applied timetable OSM binding mismatch');
  }
}
if(fixture){const matcher=createTimetableMatcher(table);for(const feed of feeds)matcher.addFeed(feed);applied=matcher.finish();}
const now=Date.now(),bound=bindTimetableSections(table,applied),coverage=summarizeBoundTimetableSections(bound,now);
const reasonCounts={};
if(bound.reasons){
  const counts=values=>Object.fromEntries([...Map.groupBy(values,key=>key)].map(([key,rows])=>[key,rows.length]));
  reasonCounts.serviceReasons=counts(bound.reasons.services.values());
  reasonCounts.sectionReasons=counts([...bound.reasons.withheld.values()].flat().filter(r=>r.until*1000>=now).map(r=>r.reason));
}
const {geometry,tiles}=consumeFrequencyTiles(table,{headways:catalog,timetables:bound.sections,reasons:bound.reasons,now});
const usable=(record,profile)=>Number.isFinite(record.profiles?.[profile]?.rate)&&record.profiles[profile].rate>=0;
const sources=new Set([...bound.sections.values()].flat()
  .filter(s=>s.record.properties.frequency_until*1000>=now&&FREQUENCY_PROFILES.some(p=>usable(s.record,p)))
  .flatMap(s=>s.record.properties.frequency_sources.split(';')));
const timetable={summary:applied.feeds.filter(f=>sources.has(f.id))};
// A rebuild replaces the whole tile set: tiles from an earlier build (for
// example the fixture build) would otherwise stay servable without an index entry.
async function clearTileDirectories(root){
  let names;try{names=await readdir(root);}catch(error){if(error.code==='ENOENT')return;throw error;}
  for(const name of names)if(/^\d+$/.test(name))await rm(`${root}/${name}`,{recursive:true,force:true});
}
await clearTileDirectories(directory);
await mkdir(directory,{recursive:true});
const keys=[];let bytes=0;
for(const [key,data] of tiles){
  await mkdir(`${directory}/${key.slice(0,key.lastIndexOf('/'))}`,{recursive:true});
  const gz=gzipSync(data,{level:9});await writeFile(`${directory}/${key}.pbf.gz`,gz);keys.push(key);bytes+=gz.length;
}
await writeFile(`${directory}/index.json`,JSON.stringify({tiles:keys.sort()}));
const retained=global?.catalogue_provenance?.regional_recovery?.regions;
const regionalNote=Array.isArray(retained)&&retained.length
  ? ' Some regional source lists were unreadable. The last verified definitions were used for '+retained.map(row=>
      row.file+' (source revision '+new Date(row.retained_at*1000).toISOString().slice(0,10)+')').join(', ')+'. These dates refer to the catalogue, independently of the timetables.'
  : '';
const matchingNote=bound.alignment?.matches===false
  ? 'The timetable was matched to a different OSM route table. Only unchanged section bindings can be used. Route match explanations are withheld until the tables agree.'
  : bound.reasons ? 'Matching explanations cover compiled routes on the same OSM snapshot.'
  : 'No snapshot-bound route match explanations are available.';
const availability=coverage.boundSections&&!coverage.appliedSections
  ? `Section records that still match the map: ${coverage.boundSections}. None has a usable rate at build time. `
  : '';
const gaps=global?[{region:'Worldwide',status:global.applied_profiles?(coverage.appliedWays?'Partial matched timetable coverage':'No currently applicable OSM timetable frequencies'):'Awaiting matched timetable snapshot',reason:`${describeFrequencyInventory(global)} ${availability}${coverage.appliedWays} OSM ways, ${coverage.appliedRelations} OSM route relations and ${coverage.appliedSections} section records have currently usable timetable-derived profiles; ${coverage.boundWays} OSM ways carry section evidence (including unavailable profiles). ${bound.staleSections} changed section bindings were withheld. Unmatched and conflicting timetable counts are withheld. ${matchingNote}${regionalNote} Details: data/service-frequency/inventory.json.`}]:registry.gaps;
// The periods some applied source covers; the viewer offers only these.
const profiles=FREQUENCY_PROFILES.filter(p=>catalog.routes.some(r=>r.match&&r.profiles?.[p])||[...bound.sections.values()].some(rows=>rows.some(s=>s.record.properties.frequency_until*1000>=now&&usable(s.record,p))));
await writeFile(`${directory}/frequency-manifest.json`,JSON.stringify({schema:3,...acquisition,matcherAlignment:bound.alignment,matching:{...applied.matching,staleSections:bound.staleSections,...coverage,...reasonCounts},geometry,profiles,worldwide:global?{catalogue_entries:global.catalogue_entries,countries_scanned:global.countries_scanned,counts:global.counts,catalogue_sha256:global.catalogue_sha256}:null,headways:{source:catalog.source,auditedWholeRouteProfiles:catalog.routes.filter(r=>r.match).length},feeds:timetable.summary,gaps,tiles:keys.length,tileBytes:bytes,scope:global?.scope||'Worldwide snapshot not assembled; other routes unknown. No new extraction.'},null,2)+'\n');
console.log('[frequency-matching] '+JSON.stringify({
  osmSnapshot:global?.applied_profiles?.osm_sha256??null,alignment:bound.alignment,
  ...coverage,staleSections:bound.staleSections,
  conflictingSections:applied.matching?.conflictingSections??0,
  servicesWithMatchReasons:bound.reasons?.services.size??0,
  identityMatchedFeeds:applied.matching?.feeds?.filter(f=>f.mappedRoutes>0).length??0,
  feedsWithUsableProfiles:timetable.summary.length,
}));
console.log(`Rebuilt ${keys.length} service tiles from cached OSM routes (${bytes} bytes) with matched timetable counts and published headways; timetables add no lines; no extraction.`);

await writeFrequencyCredits(timetable.summary,gaps,catalog,process.argv[3],{global:!!global,fixtures:fixture});
