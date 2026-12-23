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
 const localWorkers=new Map(),seenWorkers=new WeakSet();
 let workersSpawned=0,workersClosed=0,workersDropped=0;
 // Observer-only Playwright lifecycle events; do not evaluate a stuck worker,
 // retain external URLs, or infer execution from an intercepted response.
 const observeWorker=worker=>{
  let url;try{url=new URL(worker.url());}catch{return;}
  if(url.protocol!=='blob:'||url.origin!==root.origin||seenWorkers.has(worker))return;
  seenWorkers.add(worker);
  const id=++sequence;workersSpawned++;
  if(localWorkers.size===max){localWorkers.delete(localWorkers.keys().next().value);workersDropped++}
  localWorkers.set(id,now());append('local-worker-spawned',{id});
  worker.once('close',()=>{
   workersClosed++;localWorkers.delete(id);append('local-worker-closed',{id});
  });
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
   ...(workersSpawned?{observedLocalWorkers:{spawned:workersSpawned,closed:workersClosed,dropped:workersDropped,
    live:[...localWorkers].map(([id,at])=>({id,elapsedMs:Math.max(0,now()-at)}))}}:{}),
   ...(workerStarted?{workerRoutes:{started:workerStarted,settled:workerSettled,failed:workerFailed,dropped:workerDropped,
    pending:[...workers].map(([id,at])=>({id,elapsedMs:Math.max(0,now()-at)}))}}:{}),
   pending:[...inFlight.values()].map(({id,asset,at})=>({id,asset,elapsedMs:Math.max(0,now()-at)}))}}
 };
}
