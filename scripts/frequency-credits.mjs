// Static provenance is available from both ordinary Info and watch Info.
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {frequencyCreditTarget} from '../styles/service-frequency.mjs';
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// A display URL in an aggregate is not necessarily a navigation target.
// Never drop a query or try to recover its original values to make a link.
function additionalTerms(rights){
  if(!Array.isArray(rights?.terms_urls)||!Array.isArray(rights?.evidence))return '';
  const declared=new Set(rights.terms_urls);
  for(const entry of rights.evidence){
    const url=entry?.terms_url;
    if(typeof url!=='string'||!declared.has(url)||/[?#]/.test(url))continue;
    let target;
    try{target=new URL(url);}catch{continue;}
    if(target.protocol!=='https:'||target.username||target.password||target.href!==url)continue;
    if(createHash('sha256').update(url,'utf8').digest('hex')!==entry.terms_url_sha256)continue;
    return `; <a href="${escape(url)}">Additional terms</a>`;
  }
  return '';
}
const link=(url,label,rights)=>{
  const target=frequencyCreditTarget(url);
  if(!target)return escape(label);
  // A publisher may provide a link without an SPDX identifier.
  const text=String(label??'').trim()?label:'Source details';
  if(target.unavailable)return escape(text)+' (link unavailable)'+additionalTerms(rights);
  return `<a href="${escape(target.href)}">${escape(text)}</a>`;
};
// Entry outcomes and reasons describe different levels of the same inventory.
// A processed feed is not necessarily usable on any selected OSM section.
export function describeFrequencyInventory({catalogue_entries:total,counts,reason_codes:reasons}){
  const labels = new Map([
    ['compiled','Compiled'], ['no_rail','No rail routes in the feed'],
    ['non_timetable','Not a timetable'], ['source_alias','Duplicate source'],
    ['retry_pending','Awaiting retry'], ['excluded','Excluded'], ['failed','Failed'],
  ]);
  const valid = n=>Number.isSafeInteger(n)&&n>=0;
  const addsUp = (values,expected)=>values && typeof values==='object' && !Array.isArray(values)
    && Object.values(values).every(valid) && Object.values(values).reduce((a,b)=>a+b,0)===expected;
  if(!valid(total)||!addsUp(counts,total))return 'The catalogue breakdown is unavailable.';
  const parts = [`Catalogue entries: ${total}. This is not a count of mapped routes.`];
  for(const [key,label] of labels)if(counts[key])parts.push(`${label}: ${counts[key]}.`);
  const other = Object.keys(counts).filter(key=>!labels.has(key)).reduce((n,key)=>n+counts[key],0);
  if(other)parts.push(`Other outcomes: ${other}.`);
  // Only the statuses counted in countOutcomeReasons have reasons. Earlier
  // editions may have no breakdown or an obsolete blanket filter. Do not
  // reinterpret their exclusions as findings about a publisher's terms.
  const detail = ['excluded','failed','retry_pending','non_timetable','source_alias']
    .reduce((n,key)=>n+(counts[key]??0),0);
  if(detail && addsUp(reasons,detail)){
    const {provider_policy:legacy=0,source_terms_prohibit_derived_use:terms=0,source_access_review:held=0}=reasons;
    if(legacy+terms<=(counts.excluded??0) && held<=(counts.retry_pending??0)){
      if(legacy)parts.push(`Earlier country or domain filter: ${legacy} of the exclusions.`);
      if(terms)parts.push(`Source terms prohibit this use: ${terms} of the exclusions.`);
      if(held)parts.push(`Access review pending: ${held} of the entries awaiting retry.`);
    }
  }
  return parts.join(' ');
}

export async function writeFrequencyCredits(summary,gaps,headways,output='styles/frequency-credits.html',options={}){
  const sections=summary.map(f=>{
    const s=f.source;
    return `<section><h2>${escape(f.name)}</h2><p>${escape(s.attribution)} ${link(s.terms_url,s.license,s.rights)}. Applied section counts are published in the <a href="data/service-routes/frequency-manifest.json">coverage manifest</a>; source feed archives are not redistributed.</p><p>${f.mappedRoutes} mapped routes; ${f.routesWithProfiles} with available profiles at assembly. Service date ${escape(s.service_date)} (${escape(s.day_type)}); feed ${escape(s.feed_info?.feed_version||'version unspecified')}, valid ${escape(s.feed_info?.feed_start_date||'calendar')}–${escape(s.feed_info?.feed_end_date||'calendar')}; retrieved ${escape(s.retrieved)}, verified ${escape(s.checked||s.retrieved)}.</p><p>${escape(s.note)} ${escape(s.count_anchor)}. ${escape(s.geometry)} is path geometry, not an identification of individual physical tracks. ${s.geometry_audit?.matched_railway_patterns?'Matched OpenStreetMap geometry © OpenStreetMap contributors, ODbL-1.0.':''}</p><p>Source ZIP SHA-256: <code>${escape(s.sha256)}</code>. ${link(s.url,'Original feed')}${s.processed_url?`; ${link(s.processed_url,'Transitous processed feed')}`:''}.</p></section>`;
  });
  const m=headways.source;
  // Timetable wording only while timetable profiles are actually applied.
  const intro=summary.length?`<p>Coverage is partial. The same AM peak, PM peak and off-peak width scale is used worldwide. These are dated weekday schedule/reference profiles, not live departures or a guarantee of service. Unknown and expired profiles are subdued; zero is retained separately. Where directions differ, width uses the lower available directional rate. Listed GTFS windows are configured in each agency's local timezone, not claimed operator peak definitions. Profiles expire at the earlier of feed validity and the 30-day source review interval.</p>`
    :`<p>Coverage is partial. Route widths by frequency currently come only from the operator's published headways below, as estimates per direction, not live departures or a guarantee of service. No timetable rate is in use in this build. That does not mean trains are absent. Routes without a published headway are subdued.</p>`;
  const gapsHtml=gaps.map(g=>`<h3>${escape(g.region)}</h3><p><strong>${escape(g.status)}</strong></p><p class="coverage-reason">${escape(g.reason)}</p>`).join('');
  const text=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Service frequency sources · Railway Atlas</title><link rel="icon" href="atlas-icon-192.png?rev=1b3a87900a12" type="image/png" sizes="192x192"><link rel="icon" href="atlas-icon.svg?rev=69d552ce10e7" type="image/svg+xml" sizes="any"><link rel="apple-touch-icon" href="atlas-icon-touch-180.png?rev=3d88aa125da7" sizes="180x180"><meta name="application-name" content="Railway Atlas"><style>body{font:16px/1.5 system-ui;max-width:52rem;margin:auto;padding:1rem;color:#172a35;background:#fafafa;overflow-wrap:anywhere}a{color:#005785}section{border-top:1px solid #ccd4d8;margin-top:1.5rem}</style><a href="index.html">Railway Atlas</a><h1>Service frequency sources</h1>${intro}<p>Matching covers the compiled timetable routes in this snapshot. Where the OSM data still match, service details can explain missing or ambiguous route matches and section conflicts. A confirmed route match does not imply an available count for every section and period. A separate published headway may still apply.</p>${sections.join('')}<section><h2>${escape(m.name)}</h2><p>${link(m.url,'Published average headways')}, checked ${escape(m.checked)}. Seventeen audited whole-route profiles on OSM geometry. Estimates from headway ranges; operator AM/PM/non-peak categories have no invented clock windows. Section-specific rows remain unmatched.</p></section><section><h2>Coverage gaps</h2>${gapsHtml}</section></html>\n`;
  await writeFile(output,text);
}
