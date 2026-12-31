// Apply compiled, calendar-aware timetable counts to existing OSM sections.
// No acquisition and no GTFS geometry is ever added to the map.
import {createHash} from 'node:crypto';
import {geometryLines} from './service-geometry.mjs';
import {drawnGeometry, serviceRoutes, wayRoutes} from './service-routes.mjs';
import {drawnRelation, relationCoverage} from './service-relations.mjs';
import {FREQUENCY_PROFILES} from '../styles/service-frequency.mjs';
import {TIMETABLE_MATCHER_REVISION} from './timetable-frequency-version.mjs';
import {operatorBindingIndex,operatorBindingForAgency} from './timetable-operator-bindings.mjs';
import {feedBindingIndex,feedBindingForSource} from './timetable-feed-bindings.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Preserve JSON.stringify([...routes, ...ways]) in insertion order without
// materialising the entire worldwide table as one array and string.
export function tableDigest(table) {
  const digest = createHash('sha256').update('[');
  let first = true;
  for (const rows of [table.routes, table.ways]) for (const row of rows.values()) {
    if (!first) digest.update(',');
    first = false;
    digest.update(JSON.stringify(row));
  }
  return digest.update(']').digest('hex');
}
const text=value=>String(value||'').normalize('NFKC').toLocaleLowerCase('und').replace(/[\s\p{P}]/gu,'');
const reference=value=>String(value||'').normalize('NFKC').toLocaleLowerCase('und').replace(/\s/gu,'');
// The existing GTFS route type 2 bucket covers rail as well as commuter rail.
const osmKind=value=>value==='light_rail'?'tram':value==='rail'?'commuter':value;
// Some feeds declare complete native and Latin names in one agency_name.
// Keep the complete declaration and its whitespace-separated script runs.
// Never extract individual words, remove corporate suffixes or use arbitrary
// agency IDs: each alias must still pass route identity and full-path checks.
const declaredNames=value=>{
  const name=String(value||''),runs=[];let script,words=[];
  for(const word of name.trim().split(/\s+/u)){
    const next=/\p{L}/u.test(word)?(/[\p{L}&&\P{Script_Extensions=Latin}]/v.test(word)?'native':'latin'):script;
    if(script&&next&&script!==next){runs.push(words.join(' '));words=[];}
    words.push(word);script=next;
  }
  if(words.length)runs.push(words.join(' '));
  return [...new Set([name,...runs].map(text).filter(Boolean))];
};
const agencyNames=(agency,binding=null)=>{
  const name=String(agency.agency_name||''),words=name.match(/[\p{L}\p{N}]+/gu)||[];
  const initials=words.map(w=>Array.from(w)[0]).join('');
  // An ID is not an operator name. Accept a spelled-out agency's acronym
  // only when the feed itself uses exactly that acronym as its agency ID.
  return [...new Set([...declaredNames(name),...(initials.length>=3&&text(initials)===text(agency.agency_id)?[text(agency.agency_id)]:[]),...(binding?.osm_operators||[]).map(text)])];
};
const kind=type=>{const n=Number(type);return n===0||n===5||n>=900&&n<1000?'tram':n===12||n===405?'monorail':n===7||n===1400?'funicular':n===1||n>=400&&n<500?'subway':'commuter';};
const coord=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=85;
const metres=(a,b)=>Math.hypot((b[0]-a[0])*111320*Math.cos((a[1]+b[1])*Math.PI/360),(b[1]-a[1])*110574);
const interpolate=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
function distance(p,a,b,span=false){
  const sx=111320*Math.cos(p[1]*Math.PI/180),dx=(b[0]-a[0])*sx,dy=(b[1]-a[1])*110574;
  const length=dx*dx+dy*dy,projection=length?((p[0]-a[0])*sx*dx+(p[1]-a[1])*110574*dy)/length:0;
  if(span&&(projection<-.000001||projection>1.000001))return Infinity;
  const t=Math.max(0,Math.min(1,projection));
  return Math.hypot((p[0]-a[0])*sx-t*dx,(p[1]-a[1])*110574-t*dy);
}
// 50 m sampling, 120 m tolerance, spatially indexed. Very long edges, polar
// paths and antimeridian jumps stay unmatched; work per edge is bounded.
const CELL=.002, cell=p=>[Math.floor(p[0]/CELL),Math.floor(p[1]/CELL)];
function spatial(edges){
  const cells=new Map();
  for(const edge of edges){
    const [a,b]=edge.geometry,n=Math.ceil(metres(a,b)/50);
    if(n>2000||!n)continue;
    const seen=new Set();
    for(let i=0;i<=n;i++)seen.add(cell(interpolate(a,b,i/n)).join(','));
    for(const key of seen){if(!cells.has(key))cells.set(key,[]);cells.get(key).push(edge);}
  }
  return (p)=>{
    const [x,y]=cell(p),rx=Math.ceil(120/(CELL*111320*Math.cos(p[1]*Math.PI/180)))+1,out=new Set();
    if(rx>8)return [];
    for(let dx=-rx;dx<=rx;dx++)for(let dy=-2;dy<=2;dy++)for(const e of cells.get(`${x+dx},${y+dy}`)||[])out.add(e);
    return [...out];
  };
}
const edges=lines=>lines.flatMap(line=>line.slice(1).map((b,i)=>({geometry:[line[i],b]}))).filter(e=>e.geometry.every(coord));
function covered(edge,lookup){
  const [a,b]=edge.geometry,n=Math.ceil(metres(a,b)/50);
  if(!n||n>2000)return false;
  for(let i=0;i<=n;i++){const p=interpolate(a,b,i/n);if(!lookup(p).some(e=>distance(p,...e.geometry)<=120))return false;}
  return true;
}
const identity=r=>({relation:r.relation,kind:r.kind,ref:r.ref,label:r.label,names:r.names,operator:r.operator,network:r.network,timetable:r.timetable});
export function sectionBinding(way,route,service,routes){
  return hash({way:way.id,lines:geometryLines(drawnGeometry(way)),route:identity(route),relations:wayRoutes(way,routes).filter(k=>service.get(k)===route).sort()});
}

// A reviewed stop crosswalk belongs to one complete group of OSM revisions.
// Include every ordered member, even a role or stop on a different working.
// The acquisition time and which mirror delivered a revision do not matter.
export function serviceGroupDigest(table,route){
  const revisions=[];
  if(!route?.ref||!route.relations?.length)return null;
  for(const id of route.relations){
    const key='r'+id,member=table.routes.get(key),e=member&&drawnRelation(member);
    if(!e?.snapshot||!e.complete||e.conflict||e.view?.active===false||e.view?.relation!==id||
      !e.version||!e.eligible?.length||e.tags?.ref!==route.ref||!e.tags.operator||
      relationCoverage(e,key,table.ways).reasons.length||
      e.supplemental?.revisions?.some(r=>r.conflict))return null;
    const calls=e.members.filter(m=>m.type==='node'&&['stop','stop_entry_only','stop_exit_only'].includes(m.role));
    if(calls.length<2)return null;
    revisions.push([id,e.version,e.tags.route,e.tags.ref,e.tags.operator,e.members.map(m=>[m.type,m.ref,m.role])]);
  }
  return hash(revisions);
}
function metadataMatch(osm,route,agency,source,binding,feedBinding){
  if(osmKind(osm.kind)!==kind(route.route_type))return false;
  const ids=new Set([route.route_id,...(route.source_route_ids||[])]);
  // OSM GTFS IDs are meaningful only with an explicit feed namespace.
  const hasId=feed=>(osm.timetable?.bindings||[osm.timetable]).some(b=>b?.feed===feed&&b.routeIds?.some(id=>ids.has(id)));
  if(hasId(source.id))return {};
  // A second, time-limited review must not shorten a match that is
  // already justified independently by the source declarations.
  const independent=operatorMatch(osm,route,agency,binding);
  if(independent&&!independent.operatorBinding)return independent;
  if(feedBinding&&hasId(feedBinding.osm_feed))return {feedBinding};
  return independent;
}
function operatorMatch(osm,route,agency,binding){
  const operators=new Set([osm.operator,osm.network,...(osm.timetable?.operators||[])].map(text).filter(Boolean));
  const declared=agencyNames(agency).some(n=>operators.has(n));
  if(!declared&&!agencyNames(agency,binding).some(n=>operators.has(n)))return false;
  const decision={operatorBinding:declared?null:binding};
  const refs=String(osm.ref||'').split(';').map(reference).filter(Boolean);
  if(reference(route.route_short_name)&&refs.length)return refs.includes(reference(route.route_short_name))?decision:false;
  const names=new Set([osm.label,...Object.values(osm.names||{})].map(text).filter(Boolean));
  return text(route.route_long_name)&&names.has(text(route.route_long_name))?decision:false;
}
function record(feed,route,agency,segment,{operatorBinding,feedBinding}){
  const binding=operatorBinding||feedBinding;
  const s=feed.source,checked=s.checked||s.retrieved;
  const until=Math.min(Date.parse(checked+'T00:00:00Z')/1000+(s.review_after_days??30)*86400,s.valid_until??Infinity,route.valid_until??Infinity,segment.valid_until??Infinity,binding?binding.untilMillis/1000-.001:Infinity);
  const profiles={};
  for(const p of FREQUENCY_PROFILES){
    const v=segment.profiles?.[p];if(!v)continue;
    const required=segment.expected_directions;
    if(!Array.isArray(required)||!required.length||required.some(d=>d!==0&&d!==1))continue;
    const rates=[v.forward_tph,v.backward_tph];
    if(required.some(d=>typeof rates[d]!=='number'||!Number.isFinite(rates[d])||rates[d]<0))continue;
    const rate=Math.min(...required.map(d=>rates[d]));
    if(v.display_tph!==rate||!['scheduled','headway_estimate'].includes(v.quality))continue;
    profiles[p]={rate,high:rate,quality:v.quality,...(rates[0]!=null?{forward:rates[0]}:{}),...(rates[1]!=null?{backward:rates[1]}:{})};
  }
  const windows=Object.entries(feed.profiles).map(([p,w])=>`${p}: ${w.start.slice(0,5)}–${w.end.slice(0,5)}`).join('; ');
  return {properties:{frequency_id:`${s.id}:${route.route_id}`,frequency_source:s.name,frequency_url:s.terms_url,
    frequency_checked:checked,frequency_credit:s.attribution,frequency_license:s.license,frequency_date:s.service_date,
    frequency_timezone:agency.agency_timezone,frequency_until:Number.isFinite(until)?until:0,
    frequency_definition:`Agency-local reference windows (${agency.agency_timezone}): ${windows}. ${s.count_anchor||'Departure at the preceding served stop; no inferred pass times'}.`,frequency_note:s.note||'',
    ...(operatorBinding?{frequency_operator_binding:operatorBinding.id,frequency_operator_evidence:JSON.stringify(operatorBinding.evidence)}:{}),
    ...(feedBinding?{frequency_feed_binding:feedBinding.id,frequency_feed_evidence:JSON.stringify(feedBinding.evidence)}:{})},profiles};
}
// Compare counts and their entire time context, not a route name or just AM.
const measurements=new WeakMap();
const measurement=r=>{if(!measurements.has(r))measurements.set(r,hash([r.profiles,r.properties.frequency_date,r.properties.frequency_timezone,r.properties.frequency_definition]));return measurements.get(r);};
function aligned(a,b,c,d){
  const sx=Math.cos((a[1]+b[1])*Math.PI/360),x=(b[0]-a[0])*sx,y=b[1]-a[1],u=(d[0]-c[0])*sx,v=d[1]-c[1];
  return Math.abs(x*u+y*v)>=.5*Math.hypot(x,y)*Math.hypot(u,v);
}
function position(p,a,b){
  const sx=Math.cos((a[1]+b[1])*Math.PI/360),dx=(b[0]-a[0])*sx,dy=b[1]-a[1],length=dx*dx+dy*dy;
  return length?((p[0]-a[0])*sx*dx+(p[1]-a[1])*dy)/length:0;
}
function select(edge,lookup){
  const [a,b]=edge.geometry,n=Math.ceil(metres(a,b)/50);if(!n||n>2000)return null;
  const nearby=p=>{
    const near=lookup(p).filter(e=>aligned(a,b,...e.geometry)).map(e=>({e,d:distance(p,...e.geometry,true)})).filter(v=>v.d<=120).sort((a,b)=>a.d-b.d);
    return near.length?near.filter(v=>v.d<=near[0].d+.5).map(v=>v.e):[];
  };
  const candidates=new Set(),boundaries=new Set([0,1]),probes=[];
  for(let i=0;i<=n;i++)for(const e of lookup(interpolate(a,b,i/n)))if(aligned(a,b,...e.geometry))candidates.add(e);
  if(candidates.size>5000)return null;
  // Every supplied interval contributes its projected boundary. Midpoints
  // between these boundaries catch rate changes shorter than the spatial
  // sampling step, including a narrow interval inside an otherwise uniform edge.
  for(const e of candidates)for(const p of e.geometry){const t=position(p,a,b);if(t>0&&t<1)boundaries.add(t);}
  const sorted=[...boundaries].sort((a,b)=>a-b);
  for(let i=1;i<sorted.length;i++)probes.push((sorted[i-1]+sorted[i])/2);
  for(let i=0;i<n;i++)probes.push((i+.5)/n);
  let selected;
  for(const t of probes){
    const records=nearby(interpolate(a,b,t)).map(e=>e.record);
    if(!records.length||new Set(records.map(measurement)).size!==1)return null;
    const chosen=records.reduce((a,b)=>a.properties.frequency_until<=b.properties.frequency_until?a:b);
    if(selected&&measurement(selected)!==measurement(chosen))return null;
    if(!selected||chosen.properties.frequency_until<selected.properties.frequency_until)selected=chosen;
  }
  // A shared endpoint may touch the next interval, but the selected profile
  // must itself reach both ends. Coverage by a different profile is insufficient.
  if(!selected||![a,b].every(p=>nearby(p).some(e=>measurement(e.record)===measurement(selected))))return null;
  return selected;
}

export function createTimetableMatcher(table,{now=Date.now(),operatorBindings,feedBindings}={}){
  const operatorIndex=operatorBindingIndex(operatorBindings);
  const feedIndex=feedBindingIndex(feedBindings);
  const service=serviceRoutes(table),groups=new Map(),metadata=new Map(),observations=new Map(),summaries=[];
  for(const route of new Set(service.values()))groups.set(route,{route,ways:[],lines:[]});
  for(const way of table.ways.values())for(const r of new Set(wayRoutes(way,table.routes).map(k=>service.get(k)).filter(Boolean))){const g=groups.get(r);g.ways.push(way);g.lines.push(...geometryLines(drawnGeometry(way)));}
  const file=(key,g)=>{if(!metadata.has(key))metadata.set(key,new Set());metadata.get(key).add(g);};
  for(const g of groups.values()){
    const r=g.route;
    for(const operator of new Set([r.operator,r.network,...(r.timetable?.operators||[])].map(text).filter(Boolean))){
      for(const ref of String(r.ref||'').split(';').map(reference).filter(Boolean))file(`${osmKind(r.kind)}|${operator}|ref:${ref}`,g);
      for(const name of new Set([r.label,...Object.values(r.names||{})].map(text).filter(Boolean)))file(`${osmKind(r.kind)}|${operator}|name:${name}`,g);
    }
    for(const binding of r.timetable?.bindings||[r.timetable])if(binding?.feed)for(const id of binding.routeIds||[])file(`gtfs|${binding.feed}|${id}`,g);
  }
  function addFeed(feed){
    if(feed.schema!==1||!Array.isArray(feed.routes)||!Array.isArray(feed.agencies)||!Array.isArray(feed.segments))throw new Error('Invalid compiled timetable');
    const feedBinding=feedBindingForSource(feedIndex,feed.source,now);
    const namespaces=feedBinding?[feed.source.id,feedBinding.osm_feed]:[feed.source.id];
    const agencies=new Map(feed.agencies.map(a=>[a.agency_id||'single-agency',a]));
    const segments=Map.groupBy(feed.segments,s=>s.route_id),matched=new Set(),applied=new Set();
    const summary={id:feed.source.id,name:feed.source.name,source:feed.source,feedRoutes:feed.routes.length,mappedRoutes:0,routesWithProfiles:0,pathSegments:feed.segments.length,availableSegments:0,unmatchedRoutes:0,ambiguousRoutes:0,matchingReasons:{},unmatchedExamples:[]};
    for(const route of feed.routes){
      const agencyId=route.agency_id||(agencies.size===1?agencies.keys().next().value:'single-agency'),agency=agencies.get(agencyId);if(!agency)throw new Error('Broken timetable agency');
      const operatorBinding=operatorBindingForAgency(operatorIndex,feed.source,agency,now,route);
      const sourceSegments=(segments.get(route.route_id)||[]).filter(s=>s.geometry?.length>=2&&s.geometry.every(coord));
      const keys=[...agencyNames(agency,operatorBinding).flatMap(n=>{const prefix=`${kind(route.route_type)}|${n}|`;return [prefix+'ref:'+reference(route.route_short_name),prefix+'name:'+text(route.route_long_name)];}),
        ...namespaces.flatMap(ns=>[route.route_id,...(route.source_route_ids||[])].map(id=>`gtfs|${ns}|${id}`))];
      const candidates=[...new Set(keys.flatMap(key=>[...(metadata.get(key)||[])]))].filter(g=>metadataMatch(g.route,route,agency,feed.source,operatorBinding,feedBinding));
      for(const g of candidates){
        g.lookup ||= spatial(edges(g.lines));
        g.considered=true;
      }
      // Full supplied path coverage prevents a short common corridor from
      // certifying an unrelated service or a same-ref branch in another place.
      const pathEdges=sourceSegments.flatMap(s=>edges([s.geometry]));
      const pathMetres=pathEdges.reduce((n,e)=>n+metres(...e.geometry),0);
      const candidatesCovered=candidates.filter(g=>pathEdges.length&&pathMetres>=500&&pathEdges.every(e=>covered(e,g.lookup)));
      // Check the reviewed group only after ambiguity. Never use a preferred
      // relation list to hide a competing, independently corroborated route.
      const group=candidatesCovered.length===1?candidatesCovered[0]:null;
      const decision=group&&metadataMatch(group.route,route,agency,feed.source,operatorBinding,feedBinding);
      const review=decision?.operatorBinding?.service;
      const changed=review&&(group.route.ref!==review.ref||
        !review.through_relations.every(id=>group.route.relations.includes(id))||
        serviceGroupDigest(table,group.route)!==review.group_sha256);
      if(!group||changed){
        if(candidatesCovered.length>1)for(const g of candidatesCovered)g.ambiguous=true;
        summary[candidatesCovered.length>1?'ambiguousRoutes':'unmatchedRoutes']++;
        const reason=!pathEdges.length?'no_usable_path_segments':pathMetres<500?'path_below_spatial_threshold':
          changed?'reviewed_service_group_changed':
          !candidates.length?'no_osm_service_identity_candidate':!candidatesCovered.length?'candidate_path_not_corroborated':'multiple_corroborated_osm_services';
        summary.matchingReasons[reason]=(summary.matchingReasons[reason]||0)+1;
        // Bounded, feed-scoped GTFS samples for diagnosing missing identities.
        // Candidate counts do not prove that a service has been matched.
        if(summary.unmatchedExamples.length<12){
          const short=value=>Array.from(String(value??'')).slice(0,128).join('');
          summary.unmatchedExamples.push({route_id:short(route.route_id),agency_id:short(agencyId),ref:short(route.route_short_name),
            name:short(route.route_long_name),reason,identity_candidates:candidates.length,corroborated_candidates:candidatesCovered.length});
        }
        continue;
      }
      group.matched=true;
      matched.add(route.route_id);
      const intern=new Map();
      const indexed=sourceSegments.flatMap(s=>{
        const value=record(feed,route,agency,s,decision),key=hash(value);if(!intern.has(key))intern.set(key,value);
        return edges([s.geometry]).map(e=>({...e,record:intern.get(key)}));
      }),lookup=spatial(indexed);
      // Short workings may diverge onto separate terminal tracks close
      // enough to pass the spatial checks. Only the reviewed through paths
      // can carry the combined rate. Keep all OSM ways for Equal width.
      const through=review&&new Set(review.through_relations.map(id=>'r'+id));
      for(const way of group.ways){
        if(through&&!wayRoutes(way,table.routes).some(key=>through.has(key)))continue;
        const lines=geometryLines(drawnGeometry(way)),binding=sectionBinding(way,group.route,service,table.routes);
        for(let line=0;line<lines.length;line++)for(let edge=0;edge<lines[line].length-1;edge++){
          const result=select({geometry:lines[line].slice(edge,edge+2)},lookup);if(!result)continue;
          const key=`${way.id}:${group.route.relation}:${line}:${edge}`;
          if(!observations.has(key))observations.set(key,{way:way.id,relation:group.route.relation,line,edge,binding,values:[]});
          observations.get(key).values.push({result,source:feed.source.id,route:route.route_id,archive:feed.source.sha256,signature:feed.source.input_signature,scope:hash([agency.agency_id,[...new Set([route.route_id,...(route.source_route_ids||[])])].sort()])});
          if(review)observations.get(key).group=review.group_sha256;
          if(result.properties.frequency_until*1000>=now&&Object.keys(result.profiles).length){applied.add(route.route_id);summary.availableSegments++;}
        }
      }
    }
    summary.mappedRoutes=matched.size;summary.routesWithProfiles=applied.size;summaries.push(summary);
  }
  function finish(){
    const rows=[],records=[],byRecord=new Map(),usedSources=new Set(),appliedBySource=new Map();
    // Explanations describe this matching run over this exact OSM table.
    // An empty input is not evidence that a service had no candidate.
    const diagnostics={services:[],withheld:[]};
    if(summaries.some(s=>s.feedRoutes>0))for(const g of groups.values()){
      if(!g.ways.length)continue;
      const reason=g.matched?'matched':g.ambiguous?'ambiguous':g.considered?'unconfirmed':'no_identity';
      diagnostics.services.push({relation:g.route.relation,reason});
    }
    diagnostics.services.sort((a,b)=>a.relation-b.relation);
    for(const item of observations.values()){
      // Different route records in one feed may be separate services. Never
      // sum or collapse them merely because their rates happen to agree.
      const values=item.values.filter(v=>v.result.properties.frequency_until*1000>=now);
      if(!values.length)continue;
      const perSource=Map.groupBy(values,v=>v.source);
      const duplicateEvidence=values.every(v=>/^[a-f0-9]{64}$/.test(v.archive||'')&&/^[a-f0-9]{64}$/.test(v.signature||''))&&new Set(values.map(v=>hash([v.archive,v.signature,v.scope]))).size===1;
      const reason=[...perSource.values()].some(v=>new Set(v.map(x=>x.route)).size>1)?'multiple_routes':
        perSource.size>1&&!duplicateEvidence?'independent_sources':
        new Set(values.map(v=>measurement(v.result))).size>1?'different_profiles':null;
      if(reason){
        const {way,relation,line,edge}=item;
        // No measurements, sources or shape coordinates leave this branch.
        const until=Math.min(...values.map(v=>v.result.properties.frequency_until));
        diagnostics.withheld.push({way,relation,line,edge,reason,until});
        continue;
      }
      const result=structuredClone(values.reduce((a,b)=>a.result.properties.frequency_until<=b.result.properties.frequency_until?a:b).result);
      for(const kind of ['operator','feed']){
        const pin=`frequency_${kind}_binding`,proof=`frequency_${kind}_evidence`;
        const bindings=[...new Set(values.flatMap(v=>String(v.result.properties[pin]||'').split(';').filter(Boolean)))].sort();
        const evidence=[...new Set(values.flatMap(v=>JSON.parse(v.result.properties[proof]||'[]')))].sort();
        if(bindings.length)result.properties[pin]=bindings.join(';');
        if(evidence.length)result.properties[proof]=JSON.stringify(evidence);
      }
      const sources=[...new Set(values.map(v=>v.source))].sort();
      result.properties.frequency_sources=sources.join(';');
      // A duplicate source can supply the shorter expiry. Its selection
      // must not discard the other source's stop-group constraint.
      if(item.group)result.stop_group_sha256=item.group;
      const key=hash(result);if(!byRecord.has(key)){byRecord.set(key,records.length);records.push(result);}
      const binding=item.group?hash([item.binding,item.group]):item.binding;
      rows.push({way:item.way,relation:item.relation,line:item.line,edge:item.edge,binding,record:byRecord.get(key)});
      if(Object.keys(result.profiles).length)for(const source of sources){
        usedSources.add(source);if(!appliedBySource.has(source))appliedBySource.set(source,{routes:new Set(),sections:0});
        const stats=appliedBySource.get(source);stats.sections++;
        for(const value of values.filter(v=>v.source===source))stats.routes.add(value.route);
      }
    }
    const order=(a,b)=>a.way-b.way||a.relation-b.relation||a.line-b.line||a.edge-b.edge;
    rows.sort(order);diagnostics.withheld.sort(order);
    return {schema:1,matcher_revision:TIMETABLE_MATCHER_REVISION,osm_sha256:tableDigest(table),records,sections:rows,diagnostics,
      feeds:summaries.filter(s=>usedSources.has(s.id)).map(s=>({...s,routesWithProfiles:appliedBySource.get(s.id).routes.size,availableSegments:appliedBySource.get(s.id).sections})),matching:{feeds:summaries.map(({source,...s})=>({...s,routesWithProfiles:appliedBySource.get(s.id)?.routes.size||0,availableSegments:appliedBySource.get(s.id)?.sections||0})),sections:rows.length,conflictingSections:diagnostics.withheld.length}};
  }
  return {addFeed,finish};
}
export function indexTimetableSections(artifact){
  if(artifact?.schema!==1||!Array.isArray(artifact.records)||!Array.isArray(artifact.sections))throw new Error('Invalid applied timetable artifact');
  const byWay=new Map(),seen=new Set();
  for(const record of artifact.records){
    if(!record||!record.properties||!record.profiles||!Number.isFinite(record.properties.frequency_until)||typeof record.properties.frequency_sources!=='string')throw new Error('Invalid timetable record');
    for(const [key,p] of Object.entries(record.profiles)){
      if(!FREQUENCY_PROFILES.includes(key)||!p||![p.rate,p.high].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0)||!['scheduled','headway_estimate'].includes(p.quality)||['forward','backward'].some(k=>p[k]!==undefined&&(typeof p[k]!=='number'||!Number.isFinite(p[k])||p[k]<0)))throw new Error('Invalid timetable rate');
    }
  }
  for(const row of artifact.sections){
    if(!Number.isSafeInteger(row.way)||!Number.isSafeInteger(row.relation)||!Number.isInteger(row.line)||row.line<0||!Number.isInteger(row.edge)||row.edge<0||!Number.isInteger(row.record)||!artifact.records[row.record]||! /^[a-f0-9]{64}$/.test(row.binding))throw new Error('Invalid timetable section');
    const key=`${row.way}:${row.relation}:${row.line}:${row.edge}`;if(seen.has(key))throw new Error('Duplicate timetable section');seen.add(key);
    if(!byWay.has(row.way))byWay.set(row.way,[]);byWay.get(row.way).push({...row,record:artifact.records[row.record]});
  }
  validateDiagnostics(artifact,seen);
  return byWay;
}

function validateDiagnostics(artifact,seen){
  const d=artifact.diagnostics;
  if(d===undefined&&!(artifact.matcher_revision>=12))return;
  const exact=(value,keys)=>value&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
  const id=v=>Number.isSafeInteger(v)&&v>0;
  const offset=v=>Number.isSafeInteger(v)&&v>=0;
  if(!exact(d,['services','withheld'])||!Array.isArray(d.services)||!Array.isArray(d.withheld)||
    !/^[a-f0-9]{64}$/.test(artifact.osm_sha256)||d.withheld.length!==artifact.matching?.conflictingSections)
    throw new Error('Invalid timetable matching diagnostics');
  const services=new Map();
  for(const row of d.services){
    if(!exact(row,['relation','reason'])||!id(row.relation)||services.has(row.relation)||
       !['matched','ambiguous','unconfirmed','no_identity'].includes(row.reason))throw new Error('Invalid service matching reason');
    services.set(row.relation,row.reason);
  }
  for(const row of artifact.sections)if(services.get(row.relation)!=='matched')throw new Error('Inconsistent timetable matching reason');
  for(const row of d.withheld){
    if(!exact(row,['way','relation','line','edge','reason','until'])||!id(row.way)||services.get(row.relation)!=='matched'||
       !offset(row.line)||!offset(row.edge)||!Number.isFinite(row.until)||row.until<=0||
       !['multiple_routes','independent_sources','different_profiles'].includes(row.reason))throw new Error('Invalid withheld timetable section');
    const key=`${row.way}:${row.relation}:${row.line}:${row.edge}`;
    if(seen.has(key))throw new Error('Duplicate timetable section');
    seen.add(key);
  }
}

// Candidate competition can change if a *different* OSM service changes.
// Suppress explanations on a changed snapshot, even when individual applied
// sections can still bind safely. Older artifacts cannot certify a cause.
function boundReasons(artifact,alignment){
  const d=artifact.diagnostics;
  if(!d?.services.length||!alignment?.matches)return undefined;
  return {services:new Map(d.services.map(r=>[r.relation,r.reason])),withheld:Map.groupBy(d.withheld,r=>r.way)};
}

export function bindTimetableSections(table,artifact){
  const index=indexTimetableSections(artifact),bound=new Map();
  const selected = artifact.osm_sha256 ? tableDigest(table) : null;
  const alignment = selected ? {selected, aggregate:artifact.osm_sha256, matches:selected===artifact.osm_sha256} : null;
  const reasons=boundReasons(artifact,alignment);
  let staleSections=0;
  if (!index.size) return {sections:bound,staleSections,reasons,alignment};
  const service=serviceRoutes(table),groups=new Map();
  for(const [id,sections] of index){
    const way=table.ways.get(id);if(!way){staleSections+=sections.length;continue;}
    const routes=new Map(wayRoutes(way,table.routes).map(k=>service.get(k)).filter(Boolean).map(r=>[r.relation,r]));
    const pins=new Map([...routes].map(([id,r])=>[id,sectionBinding(way,r,service,table.routes)]));
    const lines=geometryLines(drawnGeometry(way)),valid=[];
    for(const row of sections){
      const route=routes.get(row.relation),review=row.record.stop_group_sha256;
      let pin=pins.get(row.relation);
      if(review!==undefined){
        if(route&&!groups.has(route))groups.set(route,serviceGroupDigest(table,route));
        pin=pin&&groups.get(route)&&groups.get(route)===review?hash([pin,review]):null;
      }
      if(row.binding!==pin||!lines[row.line]?.[row.edge+1]){staleSections++;continue;}
      valid.push(row);
    }
    if(valid.length)bound.set(id,valid);
  }
  return {sections:bound,staleSections,reasons,alignment};
}

/**
 * Report current OSM frequency coverage rather than just the ways containing
 * timetable section evidence. Zero trains is a usable observed rate; a missing
 * profile or expired record is not. No new timetable-to-OSM associations occur.
 */
export function summarizeBoundTimetableSections(bound,now=Date.now()){
  if(!(bound?.sections instanceof Map)||!Number.isFinite(now))throw new TypeError('Invalid bound timetable summary input');
  const appliedWays=new Set(),appliedRelations=new Set();
  let boundSections=0,appliedSections=0;
  for(const [way,rows] of bound.sections){
    if(!Array.isArray(rows))throw new TypeError('Invalid bound timetable section rows');
    for(const row of rows){
      boundSections++;
      const record=row.record;
      if(!record?.properties||!record.profiles||!Number.isFinite(record.properties.frequency_until)||!(record.properties.frequency_until*1000>=now))continue;
      if(!FREQUENCY_PROFILES.some(profile=>Number.isFinite(record.profiles[profile]?.rate)&&record.profiles[profile].rate>=0))continue;
      appliedWays.add(way);appliedRelations.add(row.relation);appliedSections++;
    }
  }
  return {boundWays:bound.sections.size,boundSections,appliedWays:appliedWays.size,appliedSections,appliedRelations:appliedRelations.size};
}
