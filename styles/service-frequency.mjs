// One scale across periods and individual agency-local hours; unknown is not zero.
export const HOURLY_PROFILES = Array.from({length:24},(_,hour)=>`h${String(hour).padStart(2,'0')}`);
export const FREQUENCY_PROFILES = ['am', 'pm', 'offpeak', 'overnight', ...HOURLY_PROFILES];
export const FREQUENCY_LABELS = {am:'Morning peak',pm:'Evening peak',offpeak:'Off-peak',overnight:'Overnight · 00:00–05:00',...Object.fromEntries(HOURLY_PROFILES.map((profile,hour)=>[profile,`${String(hour).padStart(2,'0')}:00–${String(hour+1).padStart(2,'0')}:00`]))};
const STOPS = [[0,1.5],[1,1.5],[2,2],[4,2.5],[6,3],[12,4],[24,5],[30,5.5]];
export function frequencyWidth(rate) {
  if (rate === null || !Number.isFinite(rate) || rate < 0) return 3.5;
  for (let i=1;i<STOPS.length;i++) if(rate<=STOPS[i][0]) {
    const [a,wa]=STOPS[i-1],[b,wb]=STOPS[i];return wa+(wb-wa)*(rate-a)/(b-a);
  }
  return 5.5;
}
export const selectedFrequencyProfile = settings => settings.frequencyPeriod==='hour' ? HOURLY_PROFILES[Number.isInteger(Number(settings.frequencyHour))&&Number(settings.frequencyHour)>=0&&Number(settings.frequencyHour)<24?Number(settings.frequencyHour):12] : settings.frequencyPeriod==='overnight' ? 'overnight' : settings.frequencyPeriod==='peak' ? (settings.peakPhase==='pm'?'pm':'am') : 'offpeak';
export function matchHeadway(route, lines, catalog) {
  if(catalog?.schema!==1 || catalog.source?.id!=='mtr-hk')return null;
  // Ref alone is never enough. Scope by audited network/kind and Hong Kong
  // geometry; never apply a section row to a complete branched route.
  const points=lines.flat();
  if(!points.length || points.some(([x,y])=>x<113.8||x>114.45||y<22.15||y>22.6))return null;
  return catalog.routes.find(r=>r.scope==='whole_route' && r.match?.ref===route.ref && r.match.network===route.network && r.match.kind===route.kind) || null;
}
const rounded = n=>Math.round(n*1e6)/1e6;
const ATTRIBUTION_FIELDS=['source','url','checked','definition','credit','license','date','timezone','note','sources'];
// Shared by the credits page and service inspector, including older tiles.
// A publication placeholder describes a source but is not a destination.
export function frequencyCreditTarget(value) {
  if(typeof value!=='string')return null;
  let url;
  try{url=new URL(value);}catch{return null;}
  if(url.protocol!=='http:'&&url.protocol!=='https:')return null;
  for(const item of url.searchParams.values())if(item==='[redacted]')return {unavailable:true};
  return {href:url.href};
}
export const frequencyAttribution=(properties,profile)=>Object.fromEntries(ATTRIBUTION_FIELDS.map(field=>{
  const key=`frequency_${field}`;return [key,properties[`${key}_${profile}`]??properties[key]];
}));
const usable=p=>typeof p?.rate==='number'&&Number.isFinite(p.rate)&&p.rate>=0;
// All sources share the scale and bundle spacing. A bundle expires together
// at its earliest source expiry so widths and offsets cannot disagree.
export function profileBundle(records) {
  const until=Math.min(...records.map(r=>r?.properties.frequency_until||0));
  const out=records.map(r=>({...r?.properties,frequency_until:Number.isFinite(until)?until:0}));
  for(const profile of FREQUENCY_PROFILES){
    const rates=records.map(r=>r?.profiles[profile]?.rate ?? null);
    const widths=rates.map(frequencyWidth);
    const gap=records.some(Boolean)?0.5:0,total=widths.reduce((a,b)=>a+b,0)+Math.max(0,records.length-1)*gap;
    let used=0;
    widths.forEach((width,i)=>{
      const offset=used+width/2-total/2;used+=width+gap;
      Object.assign(out[i],{[`frequency_width_${profile}`]:rounded(width),[`frequency_offset_${profile}`]:rounded(offset),[`frequency_label_${profile}`]:Math.max(-255,Math.min(255,Math.round(offset*4)))});
      const p=records[i]?.profiles[profile];
      if(rates[i]!==null){Object.assign(out[i],{[`frequency_${profile}`]:rounded(rates[i]),[`frequency_high_${profile}`]:rounded(p.high??rates[i]),[`frequency_quality_${profile}`]:p.quality||'headway_estimate'});
        if(p.properties)for(const field of ATTRIBUTION_FIELDS)out[i][`frequency_${field}_${profile}`]=p.properties[`frequency_${field}`]??'';
        if(p.headway)out[i][`headway_${profile}`]=p.headway;
        for(const d of ['forward','backward'])if(p[d]!==undefined&&p[d]!==null)out[i][`frequency_${d}_${profile}`]=p[d];
      }
    });
  }
  return out;
}
export function frequencyBundle(routes, lines, catalog, timetables=[], now=Date.now()) {
  const until=catalog?Date.parse(catalog.source.checked+'T00:00:00Z')/1000+catalog.source.review_after_days*86400:0;
  const records=routes.map((route,i)=>{
    const r=matchHeadway(route,lines,catalog);
    const headway=r?{properties:{frequency_id:r.id,frequency_source:catalog.source.name,frequency_url:catalog.source.url,frequency_checked:catalog.source.checked,frequency_quality:catalog.source.quality,frequency_definition:catalog.source.period_definition,frequency_until:until},
      profiles:Object.fromEntries(FREQUENCY_PROFILES.map(p=>[p,r.profiles[p]?.minutes?{rate:60/r.profiles[p].minutes[1],high:60/r.profiles[p].minutes[0],headway:r.profiles[p].reported,quality:'headway_estimate'}:{}]))}:null;
    const timetable=timetables[i];
    if(!timetable||timetable.properties.frequency_until*1000<now||!FREQUENCY_PROFILES.some(p=>usable(timetable.profiles[p])))return headway;
    if(!headway||!Number.isFinite(until)||until*1000<now||!FREQUENCY_PROFILES.some(p=>!usable(timetable.profiles[p])&&usable(headway.profiles[p])))return timetable;
    // Counts win, including a verified zero. Missing periods keep audited
    // headways with their own attribution and operator period definition.
    return {properties:{...timetable.properties,frequency_until:Math.min(timetable.properties.frequency_until,until)},profiles:Object.fromEntries(FREQUENCY_PROFILES.flatMap(p=>{
      const source=usable(timetable.profiles[p])?timetable:usable(headway.profiles[p])?headway:null;
      return source?[[p,{...source.profiles[p],properties:source.properties}]]:[];
    }))};
  });
  // Unknown peers must retain the source expiry so known routes in a mixed
  // OSM bundle remain usable; unknown width is still the baseline.
  const expiry=Math.min(...records.filter(Boolean).map(r=>r.properties.frequency_until));
  return profileBundle(records.map((r,i)=>{
    const timetable=timetables[i];
    const properties={...(r?.properties||{
      frequency_until:Number.isFinite(expiry)?expiry:0,
      // Missing bindings may be withheld or unavailable, not explicit no-match.
      frequency_status:timetable?.properties.frequency_status==='unmatched'?'unmatched':'unknown',
    })};
    // Discarded evidence can certify expiry only for the periods it covered.
    if(Number.isFinite(timetable?.properties.frequency_until)&&timetable.properties.frequency_until>0&&timetable.properties.frequency_until*1000<now)
      for(const profile of FREQUENCY_PROFILES)
        if(usable(timetable.profiles?.[profile])&&!usable(r?.profiles?.[profile]))properties[`frequency_status_${profile}`]='expired';
    return {properties,profiles:r?.profiles||{}};
  }));
}
const legacyOffset=['*',['-',['get','i'],['/',['-',['get','n'],1],2]],3.5];
const SERVICE_STROKE_STOPS = [[7,2],[12,3.5],[16,5]];
const zoomScale=value=>['interpolate',['linear'],['zoom'],...SERVICE_STROKE_STOPS.flatMap(([zoom,width])=>
  [zoom,width===3.5?value:['*',value,width/3.5]])];
// One ordinary service stroke, never the combined width of parallel routes.
export function standardServiceWidth(zoom) {
  const z=Number.isFinite(zoom)?zoom:7;
  for(let i=1;i<SERVICE_STROKE_STOPS.length;i++)if(z<SERVICE_STROKE_STOPS[i][0]){
    const [a,x]=SERVICE_STROKE_STOPS[i-1],[b,y]=SERVICE_STROKE_STOPS[i];
    return x+(y-x)*Math.max(0,(z-a)/(b-a));
  }
  return SERVICE_STROKE_STOPS.at(-1)[1];
}
const valid=now=>['>=',['coalesce',['get','frequency_until'],0],now/1000];
const legacyLabels=()=>['match',['get','slot'],...Array.from({length:127},(_,k)=>k-63).filter(k=>k).flatMap(k=>[k,['literal',[0,k*.65]]]),['literal',[0,0]]];
export function serviceFrequencyPaint(settings={},now=Date.now()) {
  if(settings.serviceWidth!=='frequency')return {width:zoomScale(3.5),offset:zoomScale(legacyOffset),opacity:1,labelOffset:legacyLabels()};
  const profile=selectedFrequencyProfile(settings),fresh=valid(now);
  const value=field=>['case',fresh,['coalesce',['get',`frequency_${field}_${profile}`],field==='width'?3.5:legacyOffset],field==='width'?3.5:legacyOffset];
  const frequencyLabels=['match',['coalesce',['get',`frequency_label_${profile}`],0],...Array.from({length:511},(_,k)=>k-255).filter(k=>k).flatMap(k=>[k,['literal',[0,k*.25*1.3/3.5]]]),['literal',[0,0]]];
  return {width:zoomScale(value('width')),offset:zoomScale(value('offset')),
    opacity:['case',['all',fresh,['has',`frequency_${profile}`]],['case',['==',['get',`frequency_${profile}`],0],.35,1],.45],
    labelOffset:['case',fresh,frequencyLabels,legacyLabels()]};
}
export function frequencyOffset(properties,zoom,settings,now=Date.now()) {
  const profile=selectedFrequencyProfile(settings),fresh=Number(properties.frequency_until)*1000>=now;
  const base=settings.serviceWidth==='frequency'&&fresh&&Number.isFinite(Number(properties[`frequency_offset_${profile}`]))?Number(properties[`frequency_offset_${profile}`]):(properties.i-(properties.n-1)/2)*3.5;
  const scale=zoom<=12?(2+(Math.max(7,zoom)-7)*.3)/3.5:(3.5+(Math.min(16,zoom)-12)*.375)/3.5;
  return base*scale;
}
export function frequencyDetails(properties,profile,now=Date.now()) {
  if(!FREQUENCY_PROFILES.includes(profile))return null;
  const low=properties[`frequency_${profile}`],high=properties[`frequency_high_${profile}`];
  if(low===undefined||low===null||!Number.isFinite(Number(low))||Number(properties.frequency_until)*1000<now)return null;
  const format=n=>Number(n).toLocaleString('en',{maximumFractionDigits:1});
  const rate=`${format(low)}${Number(high)!==Number(low)?'–'+format(high):''}/h/direction`;
  if(properties[`headway_${profile}`])return `${rate} (estimated from ${properties[`headway_${profile}`]} min)`;
  const quality=properties[`frequency_quality_${profile}`]==='headway_estimate'?'headway estimate':'scheduled';
  const forward=properties[`frequency_forward_${profile}`],backward=properties[`frequency_backward_${profile}`];
  const directions=forward!==undefined&&backward!==undefined?`; directions ${format(forward)} / ${format(backward)}; width uses the lower rate`:'';
  const date=frequencyAttribution(properties,profile).frequency_date;
  return `${rate} (${quality}${date?' · '+date:''}${directions})`;
}

// These statements are about compiled timetables in the matching run.
// A separate audited headway can still be available on the same section.
export function timetableExplanation(properties,now=Date.now()) {
  if(properties.frequency_match==='no_identity')return 'No compiled timetable route matched this service’s identity in this snapshot.';
  if(properties.frequency_match==='unconfirmed')return 'The matcher found possible timetable routes but could not verify a match to this OSM service.';
  if(properties.frequency_match==='ambiguous')return 'A timetable route fit more than one OSM service. No unique match was verified for this service.';
  if(properties.frequency_match!=='matched')return '';
  const until=properties.frequency_conflict_until;
  if(Number.isFinite(until)&&until*1000>=now){
    if(properties.frequency_conflict==='multiple_routes')return 'Multiple routes in one timetable matched this section. Their counts were withheld to avoid double counting.';
    if(properties.frequency_conflict==='independent_sources')return 'Several timetable sources matched this section. Their counts were withheld because the records could not be verified as duplicates.';
    if(properties.frequency_conflict==='different_profiles')return 'Matched timetable profiles disagreed on this section. Their counts were withheld.';
  }
  return 'A timetable matched the OSM service group. Coverage can vary by section and period.';
}

export function frequencyAvailability(properties,profile,now=Date.now()) {
  if(!FREQUENCY_PROFILES.includes(profile))return {status:'unknown',text:'Frequency status is unknown.'};
  const rate=properties[`frequency_${profile}`],until=Number(properties.frequency_until);
  const numeric=typeof rate==='number'&&Number.isFinite(rate)&&rate>=0;
  if(numeric&&Number.isFinite(until)&&until>0){
    if(until*1000<now)return {status:'expired',text:'Matched frequency profile has expired; current frequency is unknown.'};
    return {status:'available',text:frequencyDetails(properties,profile,now)};
  }
  if(!numeric&&properties[`frequency_status_${profile}`]==='expired')
    return {status:'expired',text:'Matched frequency evidence had expired at this snapshot build; current frequency is unknown.'};
  if(!numeric&&properties.frequency_status==='unmatched')
    return {status:'unmatched',text:'No timetable or headway profile matched this map service in this snapshot.'};
  if(timetableExplanation(properties,now))return {status:'unknown',text:'No usable rate for this section and period in this snapshot.'};
  return {status:'unknown',text:'No usable frequency profile is recorded for this period; the reason is unknown.'};
}

export function nearestServiceFeature(services, point, project, z, settings, now=Date.now()) {
  return nearestLineFeature(services,point,project,f=>frequencyOffset(f.properties,z,settings,now));
}

// Rendered lines may have several disconnected parts, each clipped to a
// tile. Compare finite segments, never the path between parts.
export function nearestLineFeature(features, point, project, offsetFor=()=>0) {
  let best = features[0], bestDistance = Infinity;
  for (const f of features) {
    const d = lineFeatureDistance(f,point,project,offsetFor(f));
    if (d < bestDistance) { bestDistance = d; best = f; }
  }
  return best;
}

export function lineFeatureDistance(f, point, project, offset=0) {
  if (!f.geometry?.coordinates || !['LineString','MultiLineString'].includes(f.geometry.type)) return Infinity;
  let bestDistance = Infinity;
  const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const line of lines) for (let k = 1; k < line.length; k++) {
    const a = project(line[k - 1]), b = project(line[k]), dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (!len) continue;
    // The segment shifted to the right of its direction (screen y points down).
    const nx = -dy / len * offset, ny = dx / len * offset;
    const t = Math.max(0, Math.min(1, ((point.x - a.x - nx) * dx + (point.y - a.y - ny) * dy) / (len * len)));
    const d = Math.hypot(a.x + nx + t * dx - point.x, a.y + ny + t * dy - point.y);
    if (d < bestDistance) bestDistance = d;
  }
  return bestDistance;
}

// No polling or requests. Reevaluate at the earliest loaded profile expiry,
// then on resume because suspended tabs may defer timers.
export function installFrequencyExpiry({features,active,refresh,now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}) {
  let timer,lastPaint=now();
  const pause=()=>{clearTimer(timer);timer=undefined;};
  function update(){
    pause();if(!active())return;
    const stamp=now(),expiries=[...new Set(features().flatMap(({properties:p})=>[Number(p.frequency_until)*1000,Number(p.frequency_conflict_until)*1000]).filter(n=>Number.isFinite(n)&&n>0))];
    if(expiries.some(n=>n<stamp&&n>=lastPaint)){refresh();lastPaint=stamp;}
    const next=Math.min(...expiries.filter(n=>n>=stamp));
    if(Number.isFinite(next))timer=setTimer(update,Math.min(2147483647,Math.max(1,next-stamp+1)));
  }
  return {update,pause,resume(){if(active()){refresh();lastPaint=now();}update();}};
}
