import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
const [repo, fixtureDir] = process.argv.slice(2);
const poolFile = resolve(repo,'styles/request-pool.mjs');
const stock = (await import(pathToFileURL(poolFile))).createRequestPool;
const source = readFileSync(poolFile,'utf8').replace(/from '(\.\/[^']+)'/g,(_,p)=>'from '+JSON.stringify(pathToFileURL(resolve(dirname(poolFile),p)).href));
const site = 'queued.sort((a, b) => rank(a) - rank(b) || a.order - b.order);';
const layer = url => new URL(url).pathname.split('/')[1]?.split(',')[0]??'';
const rail = x => x.priority===-1 && (layer(x.url)==='railway_line_high'||layer(x.url).endsWith('_railway_line_low'));
const station = x => x.priority===0 && ['standard_railway_text_stations','standard_railway_text_stations_med','standard_railway_text_stations_low'].includes(layer(x.url));
assert.equal(source.split(site).length,2);
const modified=source.replace(site,`
  const classifyLayer = ${layer.toString()};
  const layer=classifyLayer, rail=${rail.toString()}, station=${station.toString()};
  const active=[...entries.values()].filter(e=>e.running);
  const better=new Map();
  for(const e of queued) if(station(e)&&!better.has(e.origin)
      &&Math.max(e.ready,blocked.get(e.origin)||0)<=time
      &&(origins.get(e.origin)||0)<perOrigin
      &&active.filter(q=>q.origin===e.origin&&rail(q)).length>=2
      &&!active.some(q=>q.origin===e.origin&&station(q))) better.set(e.origin,e);
  const ranked=e=>better.get(e.origin)===e?Math.min(-1.5,rank(e)):rank(e);
  queued.sort((a,b)=>ranked(a)-ranked(b)||a.order-b.order);`);
const candidate=(await import('data:text/javascript;base64,'+Buffer.from(modified).toString('base64'))).createRequestPool;
const swap='const ranked=e=>better.get(e.origin)===e?Math.min(-1.5,rank(e)):rank(e);';
assert.equal(modified.split(swap).length,2);
const guardedSource=modified.replace(swap,`const hasEligibleAged = queued.some(e => rank(e)<e.priority
    && Math.max(e.ready,blocked.get(e.origin)||0)<=time
    && (origins.get(e.origin)||0)<perOrigin);
  const ranked=e=>!hasEligibleAged&&better.get(e.origin)===e?Math.min(-1.5,rank(e)):rank(e);`);
const guarded=(await import('data:text/javascript;base64,'+Buffer.from(guardedSource).toString('base64'))).createRequestPool;
const fixtures=JSON.parse(fixtureDir.endsWith('.gz') ? gunzipSync(readFileSync(fixtureDir)) : readFileSync(fixtureDir));
const immediate=()=>new Promise(ok=>setImmediate(ok));
async function run(create, arrivals, expectedSizes, options={}){
  let now=0, peak=0, peakOrigin=0;
  const pending=[], live=new Map(), byOrigin=new Map(), sent=[], done=[], aborts=[], outcomes=[], controllers=new Map();
  const pool=create({now:()=>now,concurrency:options.concurrency??6,perOrigin:options.perOrigin??4,retries:[],fetcher:(url,{signal})=>{
    assert(expectedSizes[url]!==undefined,url);
    const origin=new URL(url).origin;
    const request=arrivals.find(x=>x.url===url);
    const size=expectedSizes[url];
    return new Promise((ok,no)=>{
      const e={url,t:now+(options.delay?.(request)??(rail(request)?120:15)), origin};
      sent.push([now,url]); live.set(e,signal); byOrigin.set(origin,(byOrigin.get(origin)??0)+1);
      peak=Math.max(peak,live.size); peakOrigin=Math.max(peakOrigin,byOrigin.get(origin));
      const free=()=>{if(live.delete(e))byOrigin.set(origin,byOrigin.get(origin)-1);};
      const abort=()=>{free();aborts.push([now,url]);no(signal.reason);}; signal.addEventListener('abort',abort,{once:true});
      e.finish=()=>{if(signal.aborted)return;free(); signal.removeEventListener('abort',abort); done.push([now,url,size]);ok({ok:true,arrayBuffer:async()=>new ArrayBuffer(size)});};
      pending.push(e);
    });
  }});
  let i=0;
  while(i<arrivals.length||pending.length){
    pending.sort((a,b)=>a.t-b.t);
    if(pending.length&&pending[0].t<=(arrivals[i]?.t??Infinity)){
      const e=pending.shift();now=e.t;e.finish();
    }else{
      const a=arrivals[i++];now=a.t;
      if(a.abort) {assert(controllers.has(a.abort));controllers.get(a.abort).abort();}
      else {const ac=new AbortController(); controllers.set(a.id,ac);
        void pool.get(a.url,ac.signal,{priority:a.priority}).then(()=>outcomes.push([a.id,'done']),e=>outcomes.push([a.id,e.name]));}
    }
    await immediate();
  }
  const stats=pool.stats(); assert.equal(stats.active+stats.queued,0); assert.equal(outcomes.length,arrivals.filter(x=>x.url).length);
  assert(peak<=(options.concurrency??6)); assert(peakOrigin<=(options.perOrigin??4));pool.dispose();
  return {sent,done,aborts,outcomes,stats,peak,peakOrigin};
}
const summarize=(run, reqs)=>{
  const first=reqs.find(station);
  const stamp=(values)=>values.find(([_,u])=>u===first.url)[0];
  return {stationSend:stamp(run.sent)-first.t,stationBytes:stamp(run.done)-first.t, lastBytes:run.done.at(-1)[0],firstRailBytes:run.done.find(([_,u])=>reqs.some(r=>r.url===u&&rail(r)))[0],bytes:run.done.reduce((a,[,,b])=>a+b,0),transports:run.sent.length, peak:run.peak, peakOrigin:run.peakOrigin};
};
const evaluated=[], sensitivity=[];
for(const {id,mode,arm,reqs,sizes} of fixtures){
  const a=await run(stock,reqs,sizes);
  const b=await run(candidate,reqs,sizes);
  const c=await run(guarded,reqs,sizes);
  assert.deepEqual(c.sent,b.sent);
  assert.deepEqual(c.done,b.done);
  assert.deepEqual(a.done.map(([_,u,n])=>[u,n]).sort(),b.done.map(([_,u,n])=>[u,n]).sort());
  assert.deepEqual(a.outcomes.sort(),b.outcomes.sort());
  evaluated.push({id,mode,arrivalTrace:arm,stock:summarize(a,reqs),candidate:summarize(b,reqs)});
  for(const railDelay of [15,40,250]){
    const profile={delay:q=>rail(q)?railDelay:15};
    const baseline=summarize(await run(stock,reqs,sizes,profile),reqs);
    const changed=summarize(await run(candidate,reqs,sizes,profile),reqs);
    assert.deepEqual(changed,summarize(await run(guarded,reqs,sizes,profile),reqs));
    assert.equal(baseline.bytes,changed.bytes);
    assert.equal(baseline.transports,changed.transports);
    sensitivity.push({id,mode,railDelay,stationDelta:+(changed.stationBytes-baseline.stationBytes).toFixed(2),firstRailDelta:+(changed.firstRailBytes-baseline.firstRailBytes).toFixed(2),lastDelta:+(changed.lastBytes-baseline.lastBytes).toFixed(2)});
  }
}
const h='https://fixture.invalid', h2='https://second.invalid';
const u=(name,kind='railway_line_high',host=h)=>host+'/'+kind+'/'+name;
const r=(t,id,url,priority)=>({t,id,url,priority});
const st=(t,id,lang='en')=>r(t,id,u('8?lang='+lang,'standard_railway_text_stations'),0);
const churn=[r(0,'r0',u(0),-1),r(0,'r1',u(1),-1),r(0,'r2',u(2),-1),r(0,'r3',u(3),-1),r(1,'r4',u(4),-1),st(2,'en1'),st(3,'en2'),st(4,'ja1','ja'), {t:5,abort:'en1'}, {t:6,abort:'ja1'}, st(7,'ja2','ja'),{t:8,abort:'en2'},st(9,'en3'),r(10,'elsewhere',u(1,undefined,h2),-1),r(11,'optional',u(7,'derived'),1)];
const manualSizes = a=>Object.fromEntries(a.filter(x=>x.url).map(x=>[x.url,1]));
const churnResults=[];
for(const [arm,create] of [['stock',stock],['candidate',candidate],['guarded',guarded]]) {
 const x=await run(create,churn,manualSizes(churn));
 assert.deepEqual(x.outcomes.filter(([,value])=>value!=='done').map(([id])=>id).sort(),['en1','en2','ja1']);
 assert.equal(x.stats.coalesced,1); assert.equal(x.stats.cancelled,2);
 assert.equal(x.sent.filter(([_,url])=>url.includes('/8?lang=en')).length,1);
 assert.equal(x.sent.filter(([_,url])=>url.includes('/8?lang=ja')).length,1);
 assert.equal(x.sent.find(([_,url])=>url.startsWith(h2))[0],10);
 churnResults.push({arm,...x});
}
const aged=[r(0,'occupies',u('slow','railway_signals'),0),r(0,'r0',u(0),-1),r(0,'r1',u(1),-1),r(0,'r2',u(2),-1),r(1,'optional',u(7,'derived'),1),st(10005,'station')];
const agedResults=[];
for(const [arm,create] of [['stock',stock],['candidate',candidate],['guarded',guarded]]) {
 const x=await run(create,aged,manualSizes(aged),{delay:q=>q.id==='occupies'?10010:q.id==='r0'?10012:rail(q)?10750:15});
 agedResults.push({arm,optional:x.sent.find(([_,url])=>url.includes('derived'))[0],station:x.sent.find(([_,url])=>url.includes('lang=en'))[0]});
}
const variantFor = (offset, quantum, radio) => {
 const q=[];
 const make=(t,id,kind='railway_line_high',priority=-1,host=h)=>q.push(r(t+offset,id,u(id,kind,host),priority));
 for(let i=0;i<4;i++)make(0,'initial'+i);
 make(1,'optional','track-count',1);
 for(let t=10020;t<19000;t+=quantum) {
  make(t,'rail-a'+t); make(t,'rail-b'+t);
  make(t-2,'station'+t,'standard_railway_text_stations',0);
  if(radio&&t%2===0) make(t,'other'+t,'standard_railway_text_stations',0,h2);
 }
 for(let k=0;k<7;k++){
  const t=10100+k*500;
  const id='detail'+k;
  make(t,id,'railway_line_high',-1);
  q.push({t:t+10+offset,abort:id});
 }
 return q.sort((a,b)=>a.t-b.t);
};
const stress=[];
for(const offset of [0,70000])for(const quantum of [90,180,300])for(const secondOrigin of [false,true]){
 const q=variantFor(offset,quantum,secondOrigin);
 const options={delay: q=> q.id.startsWith('initial')?10120+Number(q.id.at(-1))*quantum/4:rail(q)?quantum*2:Math.max(20,quantum-12)};
 const tries={};
 for(const [key,create] of [['stock',stock],['candidate',candidate],['guarded',guarded]]) {
  const x=await run(create,q,manualSizes(q),options);
  const wait=x.sent.find(([,u])=>u.includes('track-count'))[0]-offset-1;
  tries[key]={wait,lastCompletion:x.done.at(-1)[0]-offset,transports:x.sent.length,successful:x.done.length,peak:x.peak,peakOrigin:x.peakOrigin,aborts:x.aborts.length,outcomes:x.outcomes.sort(),bytes:x.done.map(([_,u,n])=>[u,n]).sort()};
 }
 assert.equal(tries.guarded.wait,tries.stock.wait); // exact observed dispatch in this matrix
 assert.deepEqual(tries.guarded.outcomes,tries.stock.outcomes);
 assert.deepEqual(tries.guarded.bytes,tries.stock.bytes);
 assert.equal(tries.guarded.transports,tries.stock.transports);
 for(const x of Object.values(tries)){delete x.outcomes; delete x.bytes;}
 stress.push({offset,quantum,secondOrigin,...tries});
}
assert(agedResults.find(r=>r.arm==='guarded').optional===agedResults.find(r=>r.arm==='stock').optional);
const changedByOld=stress.filter(x=>x.candidate.wait>x.stock.wait);
assert(changedByOld.length>0,'must reproduce regression under contention, not only one constructed two-slot tie');
const violation=x=>x.optional>x.station;
assert(violation(agedResults[1]));
assert(!violation(agedResults[2]));
// Real active transport sharing and invalidation, not just pending readers.
// First reader cancels after dispatch; pending consumer retains the actual
// transport. After final reader leaves, a genuinely unseen return restarts it.
const act=[r(0,'rail0',u('same'),-1),r(1,'rail-shared',u('same'),-1),{t:12,abort:'rail0'},
 r(13,'rail1',u('b'),-1),r(14,'rail2',u('c'),-1),r(15,'rail3',u('d'),-1),
 {t:17,abort:'rail-shared'},r(20,'rail-return',u('same'),-1),
 r(21,'fractional-visible',u('same-z16'),-1),
 r(22,'old-station',u('5?lang=en','standard_railway_text_stations'),0),
 {t:25,abort:'old-station'},r(26,'station-return',u('5?lang=ja','standard_railway_text_stations'),0),r(400,'warm-return',u('same'),-1)];
const active=[];
for(const [arm,create] of [['stock',stock],['candidate',candidate],['guarded',guarded]]) {
 const x=await run(create,act,manualSizes(act));
 assert.deepEqual(x.aborts,[[17,u('same')]]);
 assert.equal(x.sent.filter(([,v])=>v===u('same')).length,2);
 assert.equal(x.done.filter(([,v])=>v===u('same')).length,1);
 assert.equal(x.stats.cacheHits,1);
 assert(!x.sent.find(([,v])=>v.includes('lang=en')));
 active.push({arm, outcome:x.outcomes.sort(), aborts:x.aborts, gets:x.sent.map(([,u])=>u).sort(), stats:x.stats});
}
console.log(JSON.stringify({evaluated,sensitivity,churnResults,agedResults,stress,active},null,2));
