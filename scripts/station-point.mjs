// One OSM element as a station-point record (station-overview.mjs), or null
// when it is not an operating mapped station. Kept apart from the tile code:
// a complete station generation is brought up to date with changes only
// while this conversion stays the same (stationExtraction).
const STATION_KINDS=new Set(['station','halt','tram_stop']);
const MODES=new Set(['subway','light_rail','monorail','tram','funicular','miniature','train']);
const RETIRED=new Set(['yes','true','1']);
const INVALID_LIFECYCLE=['disused','abandoned','demolished','razed','removed','construction','proposed','dismantled'];
const INACTIVE_STATIONS=new Set(INVALID_LIFECYCLE.flatMap(phase=>[...STATION_KINDS].map(kind=>phase+'_'+kind)));

// public_transport=station with a mode is also used on planned and former
// stops. It cannot establish an operating railway station against more
// specific evidence for the station itself. A different subject (a nearby
// track, facility, building, etc.) must not silence a current station.
function inactiveStation(tags) {
 return INACTIVE_STATIONS.has(tags.railway)||
   STATION_KINDS.has(tags['historic:railway'])||
   INVALID_LIFECYCLE.some(phase=>STATION_KINDS.has(tags[phase])||
     STATION_KINDS.has(tags[phase+':railway'])||tags[phase+':public_transport']==='station');
}

// Keep the whole label or omit it. A truncated prefix, one part of a
// multi-value or a former name could select a different timetable stop.
// Assigned ISO 3166-1 alpha-2 codes. Intl.DisplayNames also resolves
// groups, former codes and aliases such as EU, DD and UK.
const countries=new Set(`
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL
BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV
CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD
GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM
IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK
LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW
MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR
PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS
ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY
UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW
`.trim().split(/\s+/));
// Some sources repeat a UIC number, an operational code or an
// organisation in a station name field. Do not use that field alone
// as an additional station identity. The display name is independent.
export function stationSpelling(name,tags) {
 if(typeof name!=='string'||!name.trim()||/[;\p{Cc}]/u.test(name)||Array.from(name).length>256)
   return false;
 if(!/[\p{L}\p{Nd}]/u.test(name)||/^\p{Nd}{7}$/u.test(name))return false;
 return !['uic_ref','ref:UIC','railway:ref','operator','network'].some(key=>
   typeof tags[key]==='string'&&tags[key].split(';').some(value=>value.trim()===name));
}
export function stationBoardFields(tags) {
 const fields={};
 for(const key of ['official_name','uic_name']){
   const value=tags[key];
   if(typeof value!=='string'||/[;\p{Cc}]/u.test(value))continue;
   const name=value.trim();
   if(name!==(tags.name||tags['name:en'])&&stationSpelling(name,tags))fields[key]=name;
 }
 const code=tags['addr:country'];
 if(countries.has(code)&&
   (!Object.hasOwn(tags,'is_in:country_code')||tags['is_in:country_code']===code))
   fields['addr:country']=code;
 return fields;
}

export function stationPoint(element){
 if(!element||!['node','way','relation'].includes(element.type)||!Number.isSafeInteger(element.id)||element.id<1)return null;
 const tags=element.tags;
 if(!tags||typeof tags!=='object'||Array.isArray(tags))return null;
 const rail=tags.railway;
 const isRail=STATION_KINDS.has(rail);
 const hasRailMode=['train','subway','light_rail','tram','monorail','funicular'].some(k=>tags[k]==='yes');
 if(!isRail && !(tags.public_transport==='station'&&hasRailMode))return null;
 // A historical or future mapped station is not an operating-station dot.
 // An active railway=station may carry a proposed:railway or
 // abandoned:railway tag describing *other* infrastructure. Such lifecycle
 // tags must not override the active station's directly mapped railway tag.
 if(INVALID_LIFECYCLE.some(k=>RETIRED.has(tags[k])||tags.railway===k))return null;
 if(!isRail&&inactiveStation(tags))return null;
 const point=element.type==='node'?element:element.center;
 const lat=point?.lat,lon=point?.lon;
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat < -90||lat>90||lon < -180||lon>180)
   throw new Error(`Station has no valid coordinate: ${element.type}/${element.id}`);
 const kind=isRail?rail:'station';
 const mode=['subway','light_rail','monorail','tram','funicular','miniature','train']
   .find(k=>tags.station===k||tags[k]==='yes')|| (kind==='tram_stop'?'tram':'train');
 const text=v=>typeof v==='string'?Array.from(v).slice(0,256).join(''):'';
 const version=Number.isSafeInteger(element.version)&&element.version>=1?element.version:null;
 const updated=typeof element.timestamp==='string'&&Number.isFinite(Date.parse(element.timestamp))
   ?element.timestamp:null;
 return {id:`${element.type}-${element.id}`,osm_type:element.type,osm_id:element.id,
   lon,lat,feature:kind,station:MODES.has(mode)?mode:'train',name:text(tags.name||tags['name:en']),
   ...stationBoardFields(tags),state:'present',osm_version:version,osm_timestamp:updated};
}
