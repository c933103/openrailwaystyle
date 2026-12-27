import {withinDeadline} from './mainline-browser-deadlines.mjs';

// Optional blank peer in a separate context. Prepare it before the map page,
// never bring it to front, and query it once only when acceptance already failed.
export async function mainlinePeerProbe(browser,{enabled=false,timeout=1000,setupTimeout=2500,now=()=>performance.now()}={}) {
 if(!enabled)return {};
 let peer,context,abandoned=false;
 const discard=ctx=>Promise.resolve().then(()=>ctx?.close()).catch(()=>{});
 try{
  peer=await withinDeadline(async()=>{
   context=await browser.newContext();
   if(abandoned){void discard(context);return;}
   return context.newPage();
  },'blank peer setup',setupTimeout);
 }catch(error){
  abandoned=true;
  void discard(context);
  return {failure:async()=>({status:'setup-unavailable',timedOut:error.code==='MAINLINE_DEADLINE'})};
 }
 let outcome;
 return {failure:()=>outcome??=(async()=>{
  const started=now();
  try{
   const value=await withinDeadline(()=>peer.evaluate(()=>1),'blank peer evaluation',timeout);
   return {status:value===1?'responded':'unexpected',elapsedMs:Math.round(now()-started)};
  }catch(error){
   return {status:browser.isConnected()?(error.code==='MAINLINE_DEADLINE'?'timed-out':'rejected'):'disconnected',
    elapsedMs:Math.round(now()-started)};
  }
 })()};
}

// Node-side evidence that never asks a stalled page to evaluate JavaScript.
export function mainlineRunnerWitness({base,profile,max=80,now=()=>Date.now()}) {
 const root=new URL('data/mainline-reference/',base);
 const events=[],inFlight=new Map(),workers=new Map();
 let sequence=0,droppedEvents=0,droppedPending=0;
 let workerStarted=0,workerSettled=0,workerFailed=0,workerDropped=0;
 const decoderURL=new URL('reference-decode-worker.mjs',base),seenWorkers=new WeakSet();
 function lifecycle(kind){
  const live=new Map();
  let spawned=0,closed=0,dropped=0;
  return {
   add(worker){
    const id=++sequence;spawned++;
    if(live.size===max){live.delete(live.keys().next().value);dropped++}
    live.set(id,now());append(kind+'-spawned',{id});
    worker.once('close',()=>{closed++;live.delete(id);append(kind+'-closed',{id})});
   },
   snapshot(key){return spawned?{[key]:{spawned,closed,dropped,
    live:[...live].map(([id,at])=>({id,elapsedMs:Math.max(0,now()-at)}))}}:{}}
  };
 }
 const localWorkers=lifecycle('local-worker'),decoderWorkers=lifecycle('decoder-worker');
 const pageEvents=[],pagePending=new Map();let latestHeartbeat=null,pageDropped=0,pagePendingDropped=0,lastPageSequence=0;
 const pageKinds=new Set(['installed','tile-start','tile-end','tile-error','decode-start','decode-end','decode-error',
  'camera-set','render-wait-start','render-wait-end','gpu-finish-start','gpu-finish-end','pixel-scan-start','pixel-scan-end',
  'context-lost','context-restored','heartbeat']);
 const prefix='ATLAS_MAINLINE_PAGE_V1 ';
 const safeNumber=value=>Number.isSafeInteger(value)&&value>=0;
 const acceptPage=message=>{
  // Accept only the tiny test-owned vocabulary and allowlisted values.
  const line=message.text();
  if(!line.startsWith(prefix)||line.length>512)return;
  let value;try{value=JSON.parse(line.slice(prefix.length))}catch{return}
  if(!value||!pageKinds.has(value.kind)||!safeNumber(value.seq)||value.seq<=lastPageSequence||!safeNumber(value.ms))return;
  const {kind,seq,ms}=value,event={kind,seq,ms,at:now()};
  const pair=/^(tile|decode)-(start|end|error)$/.exec(kind);
  if(pair){
   if(!safeNumber(value.id)||value.id===0)return;
   event.id=value.id;
   if(value.key!==undefined){
    if(typeof value.key!=='string'||! /^(0|[1-6])\/(0|[1-9]\d*)\/(0|[1-9]\d*)$/.test(value.key))return;
    const [z,x,y]=value.key.split('/').map(Number);
    if(x>=2**z||y>=2**z)return;
    event.key=value.key;
   }
   if(value.bytes!==undefined){if(!safeNumber(value.bytes)||value.bytes>8*1024**2)return;event.bytes=value.bytes}
   const key=pair[1]+':'+value.id;
   if(pair[2]==='start'){
    if(pagePending.size===max){pagePending.delete(pagePending.keys().next().value);pagePendingDropped++}
    pagePending.set(key,event);
   }else pagePending.delete(key);
  }
  if(kind==='heartbeat'){
   if(!safeNumber(value.renderCount)||!safeNumber(value.sourceCount))return;
   event.renderCount=value.renderCount;event.sourceCount=value.sourceCount;latestHeartbeat=event;
  }else{
   if(pageEvents.length===max){pageEvents.shift();pageDropped++}
   pageEvents.push(event);
  }
  lastPageSequence=seq;
 };
 // Observer-only Playwright lifecycle events; do not evaluate a stuck worker,
 // retain external URLs, or infer execution from an intercepted response.
 const observeWorker=worker=>{
  let url;try{url=new URL(worker.url());}catch{return;}
  if(url.origin!==root.origin||seenWorkers.has(worker))return;
  const target=url.protocol==='blob:'?localWorkers:
   url.protocol===decoderURL.protocol&&url.pathname===decoderURL.pathname?decoderWorkers:null;
  if(!target)return;
  seenWorkers.add(worker);
  target.add(worker);
 };
 const append=(kind,details={})=>{
  if(events.length===max){events.shift();droppedEvents++}
  events.push({kind,at:now(),...details});
 };
 const key=request=>{
  try{
   const u=new URL(request.url());
   return u.origin===root.origin&&u.pathname.startsWith(root.pathname)
    ?u.pathname.slice(root.pathname.length,root.pathname.length+240):null;
  }catch{return null}
 };
 const begin=request=>{
  const asset=key(request);
  if(!asset)return;
  const id=++sequence,at=now();
  if(inFlight.size===max){inFlight.delete(inFlight.keys().next().value);droppedPending++}
  inFlight.set(request,{id,asset,at});
  append('asset-start',{id,asset});
 };
 const response=message=>{
  const item=inFlight.get(message.request());
  if(item)append('asset-response',{id:item.id,status:message.status()});
 };
 const finish=(request,kind)=>{
  const item=inFlight.get(request);
  if(!item)return;
  inFlight.delete(request);
  append(kind,{id:item.id,elapsedMs:Math.max(0,now()-item.at)});
 };
 return {
  observe({page,browser}) {
   // Request identity is Playwright's Request object, not an asset URL or
   // camera checkpoint: two overlapping reads can target the same tile.
   page.on('request',begin);
   page.on('worker',observeWorker);
   page.on('response',response);
   page.on('requestfinished',r=>finish(r,'asset-finished'));
   page.on('requestfailed',r=>finish(r,'asset-failed'));
   page.on('console',acceptPage);
   page.on('crash',()=>append('page-crashed'));
   page.on('close',()=>append('page-closed'));
   browser.on('disconnected',()=>append('browser-disconnected'));
  },
  workerBegin(){
   const id=++sequence;workerStarted++;
   if(workers.size===max){workers.delete(workers.keys().next().value);workerDropped++}
   workers.set(id,now());append('blob-worker-start',{id});return id;
  },
  workerEnd(id,outcome){
   workerSettled++;if(outcome==='failed')workerFailed++;
   workers.delete(id);append('blob-worker-end',{id,outcome});
  },
  snapshot(){return {profile,droppedEvents,droppedPending,events:[...events],
   ...localWorkers.snapshot('observedLocalWorkers'),...decoderWorkers.snapshot('observedDecoderWorkers'),
   ...(workerStarted?{workerRoutes:{started:workerStarted,settled:workerSettled,failed:workerFailed,dropped:workerDropped,
    pending:[...workers].map(([id,at])=>({id,elapsedMs:Math.max(0,now()-at)}))}}:{}),
   pending:[...inFlight.values()].map(({id,asset,at})=>({id,asset,elapsedMs:Math.max(0,now()-at)})),
   ...(lastPageSequence?{pageProgress:{lastSequence:lastPageSequence,droppedEvents:pageDropped,droppedPending:pagePendingDropped,
    latestHeartbeat,events:[...pageEvents],pending:[...pagePending.values()].map(event=>({...event,elapsedMs:Math.max(0,now()-event.at)}))}}:{})}}
 };
}
