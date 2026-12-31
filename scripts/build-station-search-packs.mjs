import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync,gzipSync} from 'node:zlib';
import {SEARCH_CAP, SEARCH_PACKS, SEARCH_SCHEMA, stationKeyPack, stationNameKeys, stationExactKey, stationQueryKey, plainLatinName, stationAliases, stationAliasField, stationSearchPattern, stationSearchText} from '../styles/station-search-keys.mjs';
const ID = /^(node|way|relation)-[1-9]\d*$/;
const ALLOWED = new Set(['station','halt','tram_stop']);
const LABEL = /^name(?::[a-z]{2,3}(?:[-_][A-Za-z0-9]+)*)?$/;
const CONTEXT = new Set(['operator','network','railway:ref','ref']);
const present = r => r.state==='present' && ALLOWED.has(r.feature);
const field = v => typeof v==='string' && v.trim() && [...v].length<=256;
const ordered = o => Object.fromEntries(Object.entries(o ?? {}).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0));
const safe = (o,valid) => Object.fromEntries(Object.entries(ordered(o)).filter(([k,v]) => valid(k) && field(v)));
const parse = x => JSON.parse(gunzipSync(x));
const MAX_ROWS = 4096, MAX_RAW = 768 * 1024;
const hash = x => createHash('sha256').update(x).digest('hex');
// Only accept a matched build generation. A regional or missing sidecar
// must never be advertised as a complete worldwide search index.
export async function buildStationSearchPacks({recordsBytes,sourceBytes,manifest,out,cap=SEARCH_CAP}){
  if (manifest?.schema!==1 || manifest.complete!==true || manifest.source!=='OpenStreetMap via the Geofabrik extracts' ||
      !manifest.extract?.index || !manifest.generated) throw new Error('Complete extract generation required');
  if(!Number.isSafeInteger(cap)||cap<32||cap>SEARCH_CAP) throw new Error('Invalid station search budget');
  const storageHash=hash(recordsBytes), records=parse(recordsBytes), source=parse(sourceBytes);
  if(!Array.isArray(records) || records.length!==manifest.stations || source?.schema!==1 || !Array.isArray(source.stations)) throw new Error('Unexpected station extract schema or count');
  if(source.origin?.index!==manifest.extract.index || source.origin?.storageHash!==storageHash)
    throw new Error('Search source was not built with this extract and station table');
  const known=new Map(records.map(r=>[r.id,r.osm_version]));
  if(known.size!==records.length) throw new Error('Duplicate station identity');
  const supplements=new Map();
  for(const a of source.stations) {
    if(!ID.test(a.id)||!Number.isSafeInteger(a.version)||known.get(a.id)!==a.version||supplements.has(a.id))
      throw new Error('Search source does not match the station records');
    supplements.set(a.id,a);
  }
  const generation=hash(JSON.stringify([SEARCH_SCHEMA,"current-names-4",manifest.extract.index,manifest.generated,storageHash,hash(sourceBytes),cap]));
  const dest=join(out,generation);
  await mkdir(dest,{recursive:true});
  const rows=[], extended=[], railwayRows=[], namesByRow=[], buckets=Array.from({length:SEARCH_PACKS},()=>new Map());
  // Separate fallback postings so a busy alias cannot displace original
  // matches from a range, even when full-name overflow keys are necessary.
  function add(bucket,key,n,group) {
    if(!bucket.has(key))bucket.set(key,{direct:new Set(),aliases:new Set(),additional:new Set()});
    const {direct,aliases,additional}=bucket.get(key);
    if(group===3)(bucket.get(key).railway??=new Set()).add(n);
    else if(group===2)additional.add(n);
    else if(group===0)direct.add(n);
    else if(!direct.has(n))aliases.add(n);
  }
  for(const r of [...records].sort((a,b)=>String(a.id)<String(b.id)?-1:1)){
    if(!present(r)||!ID.test(r.id)||!Number.isFinite(r.lat)||Math.abs(r.lat)>90||!Number.isFinite(r.lon)||Math.abs(r.lon)>180) continue;
    const a=supplements.get(r.id);
    const aliases=safe(a?.labels,k=>LABEL.test(k));
    const alternatives=safe(a?.labels,k=>k!=='uic_name' && stationAliasField(k));
    const railway=safe(a?.labels,k=>k==='uic_name');
    const context=safe(a?.context,k=>CONTEXT.has(k));
    const names=new Set([r.name,...Object.values(aliases)].filter(field));
    const current=stationAliases(alternatives).filter(field);
    const uic=stationAliases(railway).filter(field);
    if(!names.size && !current.length && !uic.length) continue;
    const n=rows.push([r.id,r.lon,r.lat,r.feature,r.station??null,field(r.name)?r.name:null,aliases,context])-1;
    const aliasesForSearch=new Set([...names].map(plainLatinName).filter(v=>!names.has(v)));
    const additional=new Set([...current,...current.map(plainLatinName)].filter(v=>!names.has(v)&&!aliasesForSearch.has(v)));
    if(additional.size) {
      extended[n]=rows[n].slice();
      extended[n][6]={...aliases,...alternatives};
    }
    // A railway name can be the only name. Avoid carrying it into every
    // range for a multilingual station, especially on crowded prefixes.
    const other=new Set([...uic,...uic.map(plainLatinName)].filter(v=>!names.has(v)&&!aliasesForSearch.has(v)&&!additional.has(v)));
    if(other.size){
      railwayRows[n]=rows[n].slice();
      railwayRows[n][6]={...aliases,...alternatives,...railway};
    }
    namesByRow[n]=[names,aliasesForSearch,additional,other];
    for(const [alias,labels] of namesByRow[n].entries())for(const label of labels){
      for(const key of stationNameKeys(label))add(buckets[parseInt(stationKeyPack(key),16)],key,n,alias);
    }
  }
  let bytes=0, directoryBytes=0, maxBucketBytes=0, broad=0, keys=0, exactKeys=0;
  for(const [p,bucket] of buckets.entries()){
    const name=p.toString(16).padStart(2,'0');
    const dirs=Object.create(null), limited=Object.create(null), chunks=[];
    let offset=0;
    function append(k,members,additional,railway) {
      if(members.length>MAX_ROWS)return false;
      const raw=JSON.stringify({schema:SEARCH_SCHEMA,generation,rows:members.map(i=>railway?.has(i)?railwayRows[i]:additional?.has(i)?extended[i]:rows[i])});
      if(Buffer.byteLength(raw)>MAX_RAW)return false;
      let data=gzipSync(raw, {level: 3});
      if(data.length>cap && railway?.size)data=gzipSync(raw,{level:9});
      if(data.length>cap)return false;
      dirs[k]=[offset,data.length,members.length];
      offset+=data.length; maxBucketBytes=Math.max(maxBucketBytes,data.length); chunks.push(data);
      return true;
    }
    const keptAlternatives=new Set();
    function storeRange(k,{direct,aliases,additional,railway}) {
      if(railway?.size){
        const all=new Set([...direct,...aliases,...additional,...railway]);
        if(append(k,[...all],additional,railway))return true;
        // Retry the original three groups with their original labels. A
        // station shared by two groups may fit without its UIC spelling.
        if(!direct.size&&!aliases.size&&!additional.size)return false;
        if(!storeRange(k,{direct,aliases,additional}))return false;
        if(!limited[k])keptAlternatives.add(k);
        limited[k]=true;
        return true;
      }
      // Preserve complete original rows on a crowded key. If the current
      // aliases cannot fit, only their matches disappear, with a warning.
      if(additional.size){
        const all=new Set([...direct,...aliases,...additional]);
        if(append(k,[...all],additional))return true;
        if(!direct.size&&!aliases.size)return false;
        if(append(k,[...direct,...aliases])){limited[k]=true;return true;}
      }else if(append(k,[...direct,...aliases]))return true;
      if(!aliases.size || !direct.size || !append(k,[...direct]))return false;
      limited[k]=true;
      return true;
    }
    for(const k of [...bucket.keys()].sort()){
      const members=bucket.get(k);
      keys++;
      if(storeRange(k,members)){
        if(limited[k]&&(members.additional.size||members.railway?.size)){
          // This prefix kept its old rows, dropping new labels. For full
          // alternative names, try a narrower single request. Preserve
          // all prefix and interior matches (including accent fallbacks)
          // or leave the original range in use.
          const queries=new Map();
          for(const [group,indices] of [[2,members.additional],[3,members.railway??[]]])
          for(const idx of indices)for(const label of namesByRow[idx][group]){
            const e=stationExactKey(label);
            if(e && stationQueryKey(label)===k)queries.set(e,stationSearchText(label));
          }
          const indices=[...new Set([...members.direct,...members.aliases,...members.additional,...members.railway??[]])];
          for(const [e,query] of queries){
            const pattern=stationSearchPattern(query);
            const contains=labels=>{
              for(const label of labels)if(pattern.test(stationSearchText(label)))return true;
              return false;
            };
            const matches=indices.filter(i=>namesByRow[i].some(contains));
            if(!matches.length)continue;
            if(append(e,matches,members.additional,members.railway)){exactKeys++;continue;}
            const complete=labels=>[...labels].some(label=>stationExactKey(label)===e);
            if(members.railway?.size && matches.some(i=>complete(namesByRow[i][2]))){
              const established=matches.filter(i=>namesByRow[i].slice(0,3).some(contains));
              if(append(e,established,members.additional)){exactKeys++;continue;}
            }
            // A generic phrase can occur inside many aliases. If the
            // prefix still includes all previous alternatives, a more
            // specific UIC lookup must retain their longer matches too.
            const full=new Set(matches.filter(i=>complete(namesByRow[i][2])));
            const uic=new Set(matches.filter(i=>complete(namesByRow[i][3])));
            const keep=keptAlternatives.has(k)?members.additional:full;
            const retained=matches.filter(i=>keep.has(i)||uic.has(i)||members.direct.has(i)||members.aliases.has(i));
            if((full.size||uic.size) && append(e,retained,keep,uic)){exactKeys++;continue;}
            // A previously limited prefix may already have relied on
            // an exact alternative range. Retry that range unchanged.
            if(!keptAlternatives.has(k)&&full.size&&uic.size){
              const previous=matches.filter(i=>(full.has(i)||members.direct.has(i)||members.aliases.has(i))&&
                namesByRow[i].slice(0,3).some(contains));
              if(append(e,previous,full))exactKeys++;
            }
          }
        }
        continue;
      }
      dirs[k]=null; broad++;
      const exact=new Map();
      for(const idx of new Set([...members.direct,...members.aliases,...members.additional,...members.railway??[]])){
        for(const [alias,labels] of namesByRow[idx].entries())for(const label of labels){
          const e=stationExactKey(label);
          if(e!==null && stationQueryKey(label)===k)add(exact,e,idx,alias);
        }
      }
      for(const e of [...exact.keys()].sort())if(storeRange(e,exact.get(e)))exactKeys++;
    }
    const directory=JSON.stringify({schema:SEARCH_SCHEMA,generation,entries:dirs,limited});
    bytes+=offset; directoryBytes+=Buffer.byteLength(directory);
    if(offset>16*1024*1024||Buffer.byteLength(directory)>192*1024||bytes+directoryBytes>128*1024*1024)
      throw new Error('Station search exceeds the static deployment budget');
    await writeFile(join(dest,name+'.pack'),Buffer.concat(chunks,offset));
    await writeFile(join(dest,name+'.json'),directory);
  }
  const info={schema:SEARCH_SCHEMA,generation,extract:manifest.extract.index,generated:manifest.generated,rows:rows.length,keys,broad,exactKeys,bytes,directoryBytes,cap,maxBucketBytes};
  await writeFile(join(out,'manifest.json'),JSON.stringify(info)+'\n');
  return info;
}
// The site shell and packs must come from the same staged artifact. An
// unstaged shell or snapshot lacking the alias sidecar retains an empty marker.
export function stageStationSearchDescriptor(html,{schema,generation,cap}) {
  if(schema!==SEARCH_SCHEMA||typeof generation!=='string'||!/^[0-9a-f]{64}$/.test(generation)||
     !Number.isSafeInteger(cap)||cap<32||cap>SEARCH_CAP)throw new Error('Invalid station search descriptor');
  const marker='<meta name="atlas-station-search" content="">';
  if(html.split(marker).length!==2)throw new Error('Expected exactly one empty station search marker');
  return html.replace(marker,'<meta name="atlas-station-search" content="'+schema+':'+generation+':'+cap+'">');
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  const [records,source,metadata,out,entry]=process.argv.slice(2);
  if(!out) throw new Error('Usage: build-station-search-packs.mjs STATIONS.gz SEARCH-SOURCE.gz STATION-MANIFEST.json OUTPUT [STAGED-INDEX.html]');
  const info=await buildStationSearchPacks({recordsBytes:await readFile(records),sourceBytes:await readFile(source),manifest:JSON.parse(await readFile(metadata,'utf8')),out});
  if(entry)await writeFile(entry,stageStationSearchDescriptor(await readFile(entry,'utf8'),info));
  console.log(JSON.stringify(info));
}
