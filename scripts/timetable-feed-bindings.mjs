// One reviewed OSM feed namespace for an exact catalogue source revision.
// No case folding, separator substitution, hostname matching or network I/O.
import {createHash} from 'node:crypto';

const fields=['id','feed','osm_feed','source_sha256','publisher_url','checked','expires','evidence'];
const record=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&
  [Object.prototype,null].includes(Object.getPrototypeOf(v))&&Object.keys(v).length===keys.length&&
  keys.every(k=>Object.prototype.propertyIsEnumerable.call(v,k));
const dense=(a,min,max)=>Array.isArray(a)&&a.length>=min&&a.length<=max&&
  Array.from({length:a.length},(_,i)=>Object.hasOwn(a,i)).every(Boolean);
const id=s=>typeof s==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(s);
function url(s){
  if(typeof s!=='string'||s.length>512||/[?#]/.test(s))return false;
  try{
    const u=new URL(s);
    return u.protocol==='https:'&&!u.username&&!u.password&&u.href===s;
  }catch{return false;}
}
function date(s){
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return NaN;
  const t=Date.parse(s);
  return Number.isFinite(t)&&new Date(t).toISOString().startsWith(s)?t:NaN;
}
const scope=(feed,archive)=>JSON.stringify([feed,archive]);

export function feedBindingIndex(data={schema:1,bindings:[]}){
  const fail=()=>{throw new Error('Invalid reviewed timetable feed bindings');};
  if(!record(data,['schema','bindings'])||data.schema!==1||!dense(data.bindings,0,1000))fail();
  const result=new Map(),ids=new Set(),namespaces=new Map();
  for(const b of data.bindings){
    if(!record(b,fields)||!id(b.id)||ids.has(b.id)||!id(b.feed)||!id(b.osm_feed)||b.feed===b.osm_feed||
      typeof b.source_sha256!=='string'||!/^[a-f0-9]{64}$/.test(b.source_sha256)||!url(b.publisher_url)||
      !dense(b.evidence,1,8)||b.evidence.some(s=>!url(s))||new Set(b.evidence).size!==b.evidence.length)fail();
    const checkedMillis=date(b.checked),untilMillis=date(b.expires);
    const key=scope(b.feed,b.source_sha256);
    if(!Number.isFinite(checkedMillis)||!Number.isFinite(untilMillis)||untilMillis<=checkedMillis||
      untilMillis-checkedMillis>366*86400000||result.has(key)||
      (namespaces.has(b.osm_feed)&&namespaces.get(b.osm_feed)!==b.feed))fail();
    ids.add(b.id);namespaces.set(b.osm_feed,b.feed);
    result.set(key,{...b,evidence:[...b.evidence],checkedMillis,untilMillis,
      publisherHash:createHash('sha256').update(b.publisher_url).digest('hex')});
  }
  // An alias cannot itself become a reviewed source for another alias.
  for(const b of result.values())if(namespaces.has(b.feed))fail();
  return result;
}

export function feedBindingForSource(index,source,now){
  const b=index.get(scope(source.id,source.sha256));
  if(!b||!Number.isFinite(now)||now<b.checkedMillis||now>=b.untilMillis||
    source.url!==b.publisher_url||source.url_sha256!==b.publisherHash)return null;
  return b;
}
