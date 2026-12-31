import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {decodeLoadingGauges} from '../styles/loading-gauge-list.mjs';
const builder=fileURLToPath(new URL('../scripts/build-loading-gauge-list.mjs',import.meta.url));
async function run(t,rules,{cached='123\tGB\n',earlyWakeAt=-1}={}){
 const root=await mkdtemp(join(tmpdir(),'loading-gauge-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await mkdir(join(root,'.snapshot-cache'));
 if(cached!==null)await writeFile(join(root,'.snapshot-cache/loading-gauge.csv'),cached);
 await writeFile(join(root,'fake.mjs'),`
  import {writeFileSync} from 'node:fs';
  let clock=Date.parse('2026-11-06T00:00:00Z'),elapsed=0,timer=0;Date.now=()=>clock;
  Object.defineProperty(globalThis,'performance',{value:{now:()=>elapsed},configurable:true});
  globalThis.setTimeout=(f,ms)=>{const advance=timer++===${earlyWakeAt}?Math.floor((ms||0)/2):ms||0;clock+=advance;elapsed+=advance;f();return 0;};
  const rules=${JSON.stringify(rules)},requests=[];
  globalThis.fetch=async(url,init)=>{
   requests.push({url:String(url),query:init.body.get('data'),at:clock,elapsed});writeFileSync('requests.json',JSON.stringify(requests));
   const rule=rules[Math.min(requests.length-1,rules.length-1)],headers={...rule.headers};
   if(rule.dateDelay)headers['Retry-After']=new Date(clock+rule.dateDelay).toUTCString();
   if(rule.fetchError)throw new TypeError('fetch failed');
   const response=new Response(rule.body??'busy',{status:rule.status??503,headers});
   const originalText=response.text.bind(response);
   response.text=async()=>{elapsed+=rule.bodyMs||0;clock+=(rule.bodyMs||0)+(rule.wallShift||0);if(rule.bodyError)throw new TypeError('body interrupted');return originalText();};
   return response;
  };
 `);
 const result=spawnSync(process.execPath,['--import','./fake.mjs',builder],{cwd:root,encoding:'utf8',timeout:10000});
 const requests=JSON.parse(await readFile(join(root,'requests.json'),'utf8'));
 const cache=await readFile(join(root,'.snapshot-cache/loading-gauge.csv'),'utf8').catch(()=>null);
 const output=await readFile(join(root,'snapshot/loading-gauge.json'),'utf8').then(JSON.parse).catch(()=>null);
 return {result,requests,cache,output};
}
const good={status:200,body:'456\tGC\n'};

const qualified = '13,"W6A, W7",,2438,2438,,,,way,\n14,,,,3500,,,,way,\n0,,,,,,,,count,2\n';
test('the live query and cached multi-field answer preserve separate evidence and require an exact count',async t=>{
 const {loadingQuery, loadingRows}=await import('../scripts/loading-gauge-evidence.mjs');
 const r=await run(t,[{status:200,body:qualified}]);
 assert.equal(r.result.status,0,r.result.stderr);
 assert.equal(r.requests[0].query,loadingQuery);
 assert.equal(r.cache,qualified);
 assert.deepEqual([...decodeLoadingGauges(r.output)],[[13,'W6A, W7']]);
 const qualifiers=decodeLoadingGauges(r.output.qualifiers,JSON.parse);
 assert.deepEqual(qualifiers.get(13),{'loading_gauge:maxwidth':'2438','loading_gauge:maxheight':'2438'});
 assert.deepEqual(qualifiers.get(14),{'loading_gauge:maxheight':'3500'});
 for(const response of [qualified.replace('14,','13,'),qualified.replace('way,','node,'),qualified.replace('2438,',''),
  qualified.replace('13,','1.5,'),qualified.replace('13,','0,'),qualified.replace('13,','9007199254740993,'),
  qualified.replace('count,2','count,1'),qualified.replace('W7"','W7'),qualified+'x',qualified.split('0,,,,,,,,count')[0]])
  assert.throws(()=>loadingRows(response),/loading-gauge/i);
 const retry=await run(t,[{status:200,body:qualified.replace('count,2','count,3')}],{cached:qualified});
 assert.equal(retry.requests.length,3);
 assert.equal(retry.cache,qualified);
 assert.deepEqual(retry.output,r.output);
});

test('loading-gauge inspection reports raw qualifications without inferring a profile or merging different vintages',async()=>{
 const {loadingInspector}=await import('../styles/loading-gauge-list.mjs');
 const {loadingRows,encodeEvidence}=await import('../scripts/loading-gauge-evidence.mjs');
 const {gauges,qualifiers}=loadingRows(qualified), raw=encodeEvidence(gauges,qualifiers), profiles=decodeLoadingGauges(raw);
 const inspect=loadingInspector(raw,profiles);
 assert.deepEqual(inspect(13,'W6A, W7').slice(0,-1),[['Tagged max width','2438'],['Tagged max height','2438']]);
 assert.deepEqual(inspect(13,'W10')[0],['Profile in way snapshot','W6A, W7']);
 assert.deepEqual(inspect(14).slice(0,-1),[['Profile in way snapshot','No profile recorded'],['Tagged max height','3500']]);
 assert.match(inspect(14).at(-1)[1],/Route clearance cannot be inferred/);
 assert.equal(profiles.has(14),false);
 assert.deepEqual(inspect(15),[]);
 assert.equal(loadingInspector(encodeEvidence(gauges,[]),profiles)(13),null);
 const extended = encodeEvidence([...gauges,[16,'GC']],qualifiers);
 const compare = loadingInspector(extended,decodeLoadingGauges(extended));
 assert.deepEqual(compare(16,'GC'),[]);
 assert.deepEqual(compare(16)[0],['Profile in way snapshot','GC']);
 assert.match(compare(16,'W10')[1][1], /different dates/);
 const damaged = {...extended,qualifiers:{values:['{'],ids:'AA=='}};
 const preserved = decodeLoadingGauges(damaged);
 assert.throws(()=>loadingInspector(damaged,preserved)(13),SyntaxError);
 assert.equal(preserved.get(16),'GC');
});

test('the loading inspector shares the list and retries a missing response without rebuilding the style',async()=>{
 const {installLabelProtocols}=await import('../styles/tile-labels.mjs');
 const {loadingRows,encodeEvidence}=await import('../scripts/loading-gauge-evidence.mjs');
 const {gauges,qualifiers}=loadingRows(qualified);
 let calls=0;
 const p=installLabelProtocols({addProtocol(){}},{},async url=>{
  assert.equal(String(url),'https://atlas.invalid/data/loading-gauge.json');
  return ++calls===1?new Response('',{status:503}):Response.json(encodeEvidence(gauges,qualifiers));
 },{dataRoot:'https://atlas.invalid/data/'});
 try{
  assert.equal(await p.loadingEvidence(14),null);
  const [a,b]=await Promise.all([p.loadingEvidence(13),p.loadingEvidence(14)]);
  assert.equal(a[0][1],'W6A, W7'); assert.equal(b[1][1],'3500'); assert.equal(calls,2);
 }finally{p.dispose();}
});

test('loading-gauge retry honors a seconds Retry-After without changing its query',async t=>{
 const r=await run(t,[{headers:{'Retry-After':'600'}},good]);
 assert.equal(r.result.status,0,r.result.stderr);assert.equal(r.requests.length,2);
 assert.ok(r.requests[1].at-r.requests[0].at>=600000);
 assert.equal(r.requests[1].query,r.requests[0].query);assert.equal(r.cache,good.body);
 assert.equal(decodeLoadingGauges(r.output).get(456),'GC');
});
test('loading-gauge interrupted body retains a header-time HTTP-date pause',async t=>{
 const r=await run(t,[{status:200,dateDelay:600000,bodyError:true},good]);
 assert.equal(r.requests.length,2);assert.ok(r.requests[1].at-r.requests[0].at>=600000);
});
for(const value of ['901','9999999999999999999999999999999999999999'])test(`loading-gauge long provider pause ${value} stops requests and reuses cache`,async t=>{
 const r=await run(t,[{headers:{'Retry-After':value}}]);
 assert.equal(r.result.status,0,r.result.stderr);assert.equal(r.requests.length,1);
 assert.equal(r.cache,'123\tGB\n');assert.equal(decodeLoadingGauges(r.output).get(123),'GB');
 assert.match(r.result.stderr,/Retry-After/);
});
for(const status of [400,401,403,404])test(`loading-gauge HTTP ${status} is not retried`,async t=>{
 const r=await run(t,[{status}]);assert.equal(r.requests.length,1);assert.equal(r.cache,'123\tGB\n');
 assert.equal(decodeLoadingGauges(r.output).get(123),'GB');
});
test('loading-gauge retry count and minute waits stay bounded on transport failures',async t=>{
 const r=await run(t,[{fetchError:true}]);assert.equal(r.requests.length,3);
 assert.deepEqual(r.requests.slice(1).map((x,i)=>x.at-r.requests[i].at),[60000,60000]);
 assert.equal(r.cache,'123\tGB\n');
});
test('loading-gauge transient 406/429 and exact 15-minute boundary can recover',async t=>{
 for(const status of [406,429]){
  const r=await run(t,[{status,headers:{'Retry-After':'900'}},good]);
  assert.equal(r.requests.length,2);assert.equal(r.requests[1].at-r.requests[0].at,900000);
  assert.equal(r.cache,good.body);
 }
});
test('loading-gauge unavailable with no previous cache publishes no invented list',async t=>{
 const r=await run(t,[{status:403}],{cached:null});assert.equal(r.requests.length,1);
 assert.equal(r.result.status,0);assert.equal(r.cache,null);assert.equal(r.output,null);
});
test('loading-gauge malformed and past Retry-After retain the original one-minute retry',async t=>{
 for(const value of ['soon','-1','Thu, 05 Nov 2026 00:00:00 GMT']){
  const r=await run(t,[{headers:{'Retry-After':value}},good]);
  assert.equal(r.requests.length,2);assert.equal(r.requests[1].at-r.requests[0].at,60000);
 }
});
test('loading-gauge complete success needs no retry even when a later request is discouraged',async t=>{
 const r=await run(t,[{...good,headers:{'Retry-After':'3600'}}]);
 assert.equal(r.requests.length,1);assert.equal(r.cache,good.body);
 assert.equal(decodeLoadingGauges(r.output).get(456),'GC');
});
test('loading-gauge long pause with a broken successful body preserves old bytes',async t=>{
 const r=await run(t,[{status:200,headers:{'Retry-After':'3600'},bodyError:true}]);
 assert.equal(r.requests.length,1);assert.equal(r.cache,'123\tGB\n');
 assert.equal(decodeLoadingGauges(r.output).get(123),'GB');
});

for(const value of ["Wed, 31 Feb 2027 00:10:00 GMT", "Mon, 07 Nov 2026 00:10:00 GMT", "Foo, 07 Nov 2026 00:10:00 GMT", "Sat, 07 Nov 2026 24:00:00 GMT", "2027-01-01T00:00:00Z", "Sat, 07 Nov 2026 00:10:00 +0000"])for(const bodyError of [false,true])test(`loading-gauge rejects malformed calendar pause ${value} (bodyError=${bodyError})`,async t=>{
 const r=await run(t,[{status:bodyError?200:503,bodyError,headers:{'Retry-After':value}},good]);
 assert.equal(r.result.status,0,r.result.stderr);assert.equal(r.requests.length,2);assert.equal(r.requests[1].at-r.requests[0].at,60000);
 assert.equal(r.cache,good.body);assert.equal(decodeLoadingGauges(r.output).get(456),'GC');
});
for(const value of ['Fri, 06 Nov 2026 00:10:05 GMT','Friday, 06-Nov-26 00:10:05 GMT','Fri Nov  6 00:10:05 2026'])test(`loading-gauge retains valid calendar pause ${value}`,async t=>{
 const timezone=process.env.TZ;process.env.TZ='Asia/Tokyo';t.after(()=>{if(timezone===undefined)delete process.env.TZ;else process.env.TZ=timezone;});
 const r=await run(t,[{headers:{'Retry-After':value}},good]);assert.equal(r.result.status,0,r.result.stderr);
 assert.equal(r.requests.length,2);assert.equal(r.requests[1].at-r.requests[0].at,600000);assert.equal(r.cache,good.body);
});

for(const date of [false,true])for(const wallShift of [3600000,-3600000])test(`loading-gauge ${date?'HTTP-date':'seconds'} deadline survives body clock correction ${wallShift}`,async t=>{
 const pause=date?{dateDelay:600000}:{headers:{'Retry-After':'600'}};
 const r=await run(t,[{status:200,...pause,bodyError:true,wallShift},good]);
 assert.equal(r.result.status,0,r.result.stderr);assert.equal(r.requests.length,2);
 assert.equal(r.requests[1].elapsed-r.requests[0].elapsed,600000);
 assert.equal(r.cache,good.body);assert.equal(decodeLoadingGauges(r.output).get(456),'GC');
});
for(const bodyMs of [300000,700000])test(`loading-gauge body duration ${bodyMs} consumes its observed provider pause`,async t=>{
 const r=await run(t,[{status:200,dateDelay:600000,bodyError:true,bodyMs},good]);
 assert.equal(r.result.status,0,r.result.stderr);assert.equal(r.requests.length,2);
 assert.equal(r.requests[1].elapsed-r.requests[0].elapsed,Math.max(600000,bodyMs+60000));assert.equal(r.cache,good.body);
});
test('loading-gauge rechecks a provider-pause timer that wakes early',async t=>{
 const r=await run(t,[{headers:{'Retry-After':'600'}},good],{earlyWakeAt:1});
 assert.equal(r.result.status,0,r.result.stderr);assert.equal(r.requests.length,2);
 assert.equal(r.requests[1].elapsed-r.requests[0].elapsed,600000);assert.equal(r.cache,good.body);
});
test('loading-gauge rechecks the initial five-second timer when it wakes early',async t=>{
 const r=await run(t,[good],{earlyWakeAt:0});assert.equal(r.result.status,0,r.result.stderr);
 assert.equal(r.requests.length,1);assert.equal(r.requests[0].elapsed,5000);assert.equal(r.cache,good.body);
});
