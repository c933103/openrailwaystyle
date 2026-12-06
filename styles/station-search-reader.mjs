import {SEARCH_CAP, SEARCH_SCHEMA, stationKeyPack, stationQueryKey, stationExactKey} from './station-search-keys.mjs?v=20261206-canvas-station-label-identity-1';

const MANIFEST_MAX = 4096, DIRECTORY_MAX = 192 * 1024, RAW_MAX = 768 * 1024, ROW_MAX = 4096;
const HEX = /^[0-9a-f]{64}$/;
const ID = /^(node|way|relation)-([1-9]\d*)$/;
const FEATURE = new Set(['station','halt','tram_stop']);
const LABEL = /^name(?::[a-z]{2,3}(?:[-_][A-Za-z0-9]+)*)?$/;
const CONTEXT = new Set(['operator','network','railway:ref','ref']);
const object = x => Boolean(x && typeof x === 'object' && !Array.isArray(x));
const bounded = (n,min,max) => Number.isSafeInteger(n) && n>=min && n<=max;
const text = v => typeof v==='string' && v.length<=512;
const unavailable = () => ({status:'unavailable',features:[]});
const empty = status => ({status,features:[]});
async function bytes(stream, max, exact) {
  if(!stream) throw new Error('Missing station search bytes');
  const r=stream.getReader(), out=[]; let size=0;
  try{
    for(;;){
      const {done,value}=await r.read();
      if(done)break;
      size+=value.byteLength;
      if(size>max)throw new Error('Station search exceeded byte budget');
      out.push(value);
    }
    if(exact!==undefined && size!==exact)throw new Error('Incomplete station search response');
    const b=new Uint8Array(size);let pos=0;
    for(const chunk of out){b.set(chunk,pos);pos+=chunk.byteLength;}
    return b;
  }catch(error){ void r.cancel().catch(()=>{}); throw error; }
  finally{r.releaseLock();}
}
const jsonBody = async(stream,limit,exact)=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await bytes(stream,limit,exact)));
const discard = response => { void response.body?.cancel().catch(()=>{}); };
function asFeature(row) {
  if(!Array.isArray(row)||row.length!==8)throw new Error('Invalid station row');
  const [id,lng,lat,feature,station,name,labels,context]=row, ident=text(id)&&id.match(ID);
  if(!ident||!bounded(Number(ident[2]),1,Number.MAX_SAFE_INTEGER)||!Number.isFinite(lng)||Math.abs(lng)>180||
      !Number.isFinite(lat)||Math.abs(lat)>90||!FEATURE.has(feature)||!(station===null||text(station))||
      !(name===null||text(name))||!object(labels)||!object(context)) throw new Error('Invalid station row');
  const properties={id,feature,station,name,state:'present'};
  for(const [k,v] of Object.entries(context))if(CONTEXT.has(k)&&text(v))properties[k]=v;
  for(const [k,v] of Object.entries(labels))if(LABEL.test(k)&&text(v)&&(k!=='name'||!name))properties[k]=v;
  // Preserve an independent alternative canonical label as a matching name.
  if(name&&text(labels.name)&&labels.name!==name)properties.atlas_name=labels.name;
  return {type:'Feature',geometry:{type:'Point',coordinates:[lng,lat]},properties};
}
export function createStationSearchReader({root,fetcher=fetch,limitMs=2200}){
  const url = path => new URL(path,root).href, directories = new Map();
  return async (q,parent) => {
    const key=stationQueryKey(q);
    if(key===null)return empty('off');
    const own=new AbortController(), signal=parent?AbortSignal.any([own.signal,parent]):own.signal;
    const timer=setTimeout(()=>own.abort(),limitMs);
    const load=(path,headers)=>fetcher(url(path),{signal,headers,redirect:'error',cache:headers?'no-store':'default'});
    try{
      const res=await load('manifest.json');
      if(res.status===404){discard(res);return empty('off');}
      if(!res.ok){discard(res);return unavailable();}
      const m=await jsonBody(res.body,MANIFEST_MAX);
      if(m?.schema!==SEARCH_SCHEMA || !HEX.test(m.generation)||!bounded(m.cap,32,SEARCH_CAP))return unavailable();
      const base=m.generation+'/'+stationKeyPack(key);
      let d=directories.get(base);
      if(!d){
        const res=await load(base+'.json');
        if(!res.ok){discard(res);return unavailable();}
        d=await jsonBody(res.body,DIRECTORY_MAX);
        if(d?.schema!==SEARCH_SCHEMA||d.generation!==m.generation||!object(d.entries))return unavailable();
      }else directories.delete(base);
      directories.set(base,d);
      if(directories.size>8)directories.delete(directories.keys().next().value);
      if(!Object.hasOwn(d.entries,key))return empty('complete');
      const broad=d.entries[key]===null;
      const exact=broad?stationExactKey(q):null;
      if(broad && (exact===null || !Object.hasOwn(d.entries,exact)))return empty('broad');
      const entry=d.entries[broad?exact:key];
      if(!Array.isArray(entry)||entry.length!==3)return unavailable();
      const [start,length,count]=entry;
      if(!bounded(start,0,64*1024*1024)||!bounded(length,1,m.cap)||!bounded(count,1,ROW_MAX))return unavailable();
      const end=start+length-1;
      const rr=await load(base+'.pack',{Range:'bytes='+start+'-'+end});
      const actual=rr.headers.get('Content-Range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
      // Some hosts/CDNs return the whole file or range over HTTP compression:
      // cancel before reading a body that is not exactly the requested bytes.
      const enc=rr.headers.get('Content-Encoding');
      if(rr.status!==206||!actual||+actual[1]!==start||+actual[2]!==end||+actual[3]<=end||
          (enc&&enc!=='identity')){discard(rr);return unavailable();}
      const packed=await bytes(rr.body,length,length);
      if(packed[0]!==0x1f||packed[1]!==0x8b)return unavailable();
      const data=await jsonBody(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip')),RAW_MAX);
      if(data?.schema!==SEARCH_SCHEMA||data.generation!==m.generation||!Array.isArray(data.rows)||data.rows.length!==count)return unavailable();
      return {status:broad?'broad':'complete',features:data.rows.map(asFeature)};
    }catch{return unavailable();}
    finally{clearTimeout(timer);}
  };
}
