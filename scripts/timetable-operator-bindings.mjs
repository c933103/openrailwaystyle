// Reviewed source assertions, never guessed translations or corporate suffixes.
// Agencies may also need a reviewed source route and served-stop group.
// Route identity, mode, path and ambiguity checks still run.
import {createHash} from 'node:crypto';

const fields=['id','feed','source_sha256','agency_id','agency_name','agency_url','osm_operators','checked','expires','evidence'];
const fingerprint=value=>createHash('sha256').update(value).digest('hex');
const record=v=>v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
const string=(v,empty=false)=>typeof v==='string'&&v.length<=512&&!/[\p{Cc}]/u.test(v)&&(empty||v.trim().length>0);
const url=v=>{try{const u=new URL(v);return string(v)&&u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&u.href===v;}catch{return false;}};
const date=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return NaN;const n=Date.parse(v+'T00:00:00Z');return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===v?n:NaN;};
const dense=(v,max,min=1)=>Array.isArray(v)&&v.length>=min&&v.length<=max&&Array.from({length:v.length},(_,i)=>Object.hasOwn(v,i)).every(Boolean);
const scope=(feed,sha,agency,name,url)=>JSON.stringify([feed,sha,agency,name,url]);

export function operatorBindingIndex(data={schema:1,bindings:[]}){
  const fail=()=>{throw new Error('Invalid reviewed timetable operator bindings');};
  if(!record(data)||!['schema','bindings'].every(k=>Object.prototype.propertyIsEnumerable.call(data,k))||Object.keys(data).some(k=>!['schema','bindings'].includes(k))||data.schema!==1||!dense(data.bindings,1000,0))fail();
  const index=new Map(),ids=new Set();
  for(const b of data.bindings){
    if(!record(b)||Object.keys(b).some(k=>!fields.includes(k)&&!['http_declaration_sha256','services'].includes(k))||fields.some(k=>!Object.prototype.propertyIsEnumerable.call(b,k))||
      !string(b.id)||!/^[A-Za-z0-9_.-]{1,128}$/.test(b.id)||ids.has(b.id)||
      !string(b.feed)||!/^[A-Za-z0-9_.-]{1,128}$/.test(b.feed)||! /^[a-f0-9]{64}$/.test(b.source_sha256)||
      !string(b.agency_id,true)||!string(b.agency_name)||!url(b.agency_url)||
      !dense(b.osm_operators,16)||b.osm_operators.some(n=>!string(n))||
      new Set(b.osm_operators).size!==b.osm_operators.length||
      !dense(b.evidence,8)||b.evidence.some(v=>!url(v)))fail();
    const checked=date(b.checked),until=date(b.expires);
    if(!Number.isFinite(checked)||!Number.isFinite(until)||until<=checked||until-checked>366*86400000)fail();
    // The registry and every evidence link stay HTTPS. A legacy agency.txt
    // declaration is an identifier only. Pin the exact bytes separately,
    // never request that address or also accept its HTTPS counterpart.
    let declaration=b.agency_url;
    if(Object.hasOwn(b,'http_declaration_sha256')){
      declaration=b.agency_url.replace(/^https:/,'http:');
      if(!Object.prototype.propertyIsEnumerable.call(b,'http_declaration_sha256')||
        new URL(declaration).href!==declaration||fingerprint(declaration)!==b.http_declaration_sha256)fail();
    }
    const key=scope(b.feed,b.source_sha256,b.agency_id,b.agency_name,declaration);
    if(index.has(key))fail();
    let services;
    if(Object.hasOwn(b,'services')){
      if(!Object.prototype.propertyIsEnumerable.call(b,'services')||!dense(b.services,64))fail();
      services=new Map();
      for(const s of b.services){
        const keys=['route_id','ref','group_sha256','through_relations'];
        if(!record(s)||Object.keys(s).length!==keys.length||
          !keys.every(k=>Object.prototype.propertyIsEnumerable.call(s,k))||
          !string(s.route_id)||!string(s.ref)||!string(s.group_sha256)||
          !/^[a-f0-9]{64}$/.test(s.group_sha256)||services.has(s.route_id)||
          !dense(s.through_relations,64)||s.through_relations.some(id=>!Number.isSafeInteger(id)||id<1)||
          new Set(s.through_relations).size!==s.through_relations.length)fail();
        services.set(s.route_id,{...s,through_relations:[...s.through_relations]});
      }
    }
    ids.add(b.id);index.set(key,{...b,services,osm_operators:[...b.osm_operators],evidence:[...b.evidence],checkedMillis:checked,untilMillis:until});
  }
  return index;
}

export function operatorBindingForAgency(index,source,agency,now,route){
  const b=index.get(scope(source.id,source.sha256,agency.agency_id||'',agency.agency_name,agency.agency_url));
  if(!b||!Number.isFinite(now)||now<b.checkedMillis||now>=b.untilMillis)return null;
  // Published feeds preserve the original URL fingerprint. It must agree too;
  // a display URL/hash conflict cannot establish an operator assertion.
  if(agency.agency_url_sha256!==undefined&&agency.agency_url_sha256!==fingerprint(agency.agency_url))return null;
  if(b.services){
    // A consolidated route can include workings from an unreviewed route.
    // Never expand a single-route decision to it or to a sibling service.
    const service=b.services.get(route?.route_id);
    if(!service||route.agency_id!==b.agency_id||route.route_short_name!==service.ref||
      !dense(route.source_route_ids,1)||route.source_route_ids[0]!==service.route_id)return null;
    return {...b,service};
  }
  return b;
}
