// Node-side evidence that never asks a stalled page to evaluate JavaScript.
export function mainlineRunnerWitness({base,profile,max=80,now=()=>Date.now()}) {
 const root=new URL('data/mainline-reference/',base);
 const events=[],inFlight=new Map();let sequence=0,droppedEvents=0,droppedPending=0;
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
   page.on('console',acceptPage);
   page.on('crash',()=>append('page-crashed'));
   page.on('close',()=>append('page-closed'));
   browser.on('disconnected',()=>append('browser-disconnected'));
  },
  workerBegin(){const id=++sequence;append('blob-worker-start',{id});return id},
  workerEnd(id,outcome){append('blob-worker-end',{id,outcome})},
  snapshot(){return {profile,droppedEvents,droppedPending,events:[...events],
   pending:[...inFlight.values()].map(({id,asset,at})=>({id,asset,elapsedMs:Math.max(0,now()-at)})),
   ...(lastPageSequence?{pageProgress:{lastSequence:lastPageSequence,droppedEvents:pageDropped,droppedPending:pagePendingDropped,
    latestHeartbeat,events:[...pageEvents],pending:[...pagePending.values()].map(event=>({...event,elapsedMs:Math.max(0,now()-event.at)}))}}:{})}}
 };
}
