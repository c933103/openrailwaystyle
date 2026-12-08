// Node-side evidence that never asks a stalled page to evaluate JavaScript.
export function mainlineRunnerWitness({base,profile,max=80,now=()=>Date.now()}) {
 const root=new URL('data/mainline-reference/',base);
 const events=[],inFlight=new Map(),workers=new Map();
 let sequence=0,droppedEvents=0,droppedPending=0;
 let workerStarted=0,workerSettled=0,workerFailed=0,workerDropped=0;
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
   ...(workerStarted?{workerRoutes:{started:workerStarted,settled:workerSettled,failed:workerFailed,dropped:workerDropped,
    pending:[...workers].map(([id,at])=>({id,elapsedMs:Math.max(0,now()-at)}))}}:{}),
   pending:[...inFlight.values()].map(({id,asset,at})=>({id,asset,elapsedMs:Math.max(0,now()-at)}))}}
 };
}
