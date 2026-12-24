// One lazy reusable decoder pool per reference reader. Admission is bounded
// first by the reader (compressed buffers), then here (native decode workers).
// A failed or timed-out worker cannot publish a late result or occupy a slot.
export function createReferenceDecodePool({size=2,maxQueued=6,createWorker=()=>new Worker(new URL('./reference-decode-worker.mjs?v=20261224-provider-cluster-identity-reconciled',import.meta.url),{type:'module'})}={}){
 if(!Number.isSafeInteger(size)||size<1||size>4||!Number.isSafeInteger(maxQueued)||maxQueued<0||maxQueued>16)throw Error('Invalid reference decoder bounds');
 const slots=Array.from({length:size},()=>({worker:null,job:null})),queue=[];let serial=0;
 function discard(slot){if(slot.worker){slot.worker.terminate();slot.worker=null;}}
 function finish(slot,job,error,value){
  if(job.finished)return;job.finished=true;job.signal?.removeEventListener('abort',job.abort);
  if(slot?.job===job){slot.job=null;if(error)discard(slot);}
  else{const i=queue.indexOf(job);if(i!==-1)queue.splice(i,1);}
  if(error)job.reject(error);else job.resolve(value);
  pump();
 }
 function pump(){
  for(const slot of slots){
   if(slot.job||!queue.length)continue;
   const job=queue.shift();if(job.signal?.aborted){finish(null,job,job.signal.reason);continue;}
   slot.job=job;job.slot=slot;
   try{
    const worker=slot.worker??=createWorker();
    const failed=error=>{if(slot.worker===worker&&slot.job===job)finish(slot,job,error);};
    worker.onmessage=({data})=>{
     if(slot.worker!==worker||slot.job!==job)return;
     if(data?.id!==job.id)return; // stale message cannot complete a newer job
     if(data.ok===true&&data.value instanceof ArrayBuffer&&data.value.byteLength>0&&data.value.byteLength<=job.maxBytes)
      finish(slot,job,null,data.value);
     else failed(new Error(typeof data?.message==='string'?data.message:'Malformed reference decoder result'));
    };
    worker.onerror=()=>failed(new Error('Reference decoder worker failed'));
    worker.onmessageerror=()=>failed(new Error('Reference decoder message failed'));
    const bytes=job.bytes.slice(0); // preserve original verified compressed buffer
    worker.postMessage({id:job.id,bytes,maxBytes:job.maxBytes},[bytes]);
   }catch(error){finish(slot,job,error);}
  }
 }
 return function decode(bytes,maxBytes,signal){
  signal?.throwIfAborted();
  if(!(bytes instanceof ArrayBuffer)||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>8*1024**2)return Promise.reject(Error('Invalid reference decode input'));
  if(slots.every(s=>s.job)&&queue.length>=maxQueued)return Promise.reject(Error('Reference decode queue full'));
  return new Promise((resolve,reject)=>{
   const job={id:++serial,bytes,maxBytes,signal,resolve,reject,finished:false,slot:null};
   job.abort=()=>finish(job.slot,job,signal.reason||new DOMException('Aborted','AbortError'));
   signal?.addEventListener('abort',job.abort,{once:true});queue.push(job);
   if(signal?.aborted)job.abort();else pump();
  });
 };
}
