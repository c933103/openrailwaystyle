// Serialised into the isolated renderer page. The test runner keeps the
// last witnesses independently, even if the browser no longer responds.
// Only enumerated stages, numeric counters and canonical tile keys leave
// the page. No payloads, URLs, error strings or user data.
export function installMainlinePageWitness() {
 let sequence=0,operation=0,renderCount=0,sourceCount=0;
 const prefix='ATLAS_MAINLINE_PAGE_V1 ';
 const send=(kind,fields={})=>console.debug(prefix+JSON.stringify({
  kind,seq:++sequence,ms:Math.round(performance.now()),...fields
 }));
 async function track(stage,run,fields={}){
  const id=++operation;send(stage+'-start',{id,...fields});
  try{
   const result=await run();
   send(stage+'-end',{id,bytes:result.byteLength});return result;
  }catch(error){send(stage+'-error',{id});throw error}
 }
 window.mainlinePageWitness={
  tile:(key,run)=>track('tile',run,/^(0|[1-6])\/(0|[1-9]\d*)\/(0|[1-9]\d*)$/.test(key)?{key}:{}),
  decode:(data,run)=>track('decode',run,{bytes:data.byteLength}),
  mark:kind=>send(kind),
  watch(map){
   map.on('render',()=>{renderCount++});
   map.on('sourcedata',()=>{sourceCount++});
   const canvas=map.getCanvas();
   canvas.addEventListener('webglcontextlost',()=>send('context-lost'));
   canvas.addEventListener('webglcontextrestored',()=>send('context-restored'));
  }
 };
 setInterval(()=>send('heartbeat',{renderCount,sourceCount}),1000);
 send('installed');
}
