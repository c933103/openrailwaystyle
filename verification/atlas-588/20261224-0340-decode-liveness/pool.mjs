// Experimental bounded native decode worker pool. Admission/cancellation is
// independent of MapLibre's view consumer (the reader owns shared work).
import {withAssetDeadline} from './asset-request.mjs';
export function createDecodePool({size=2,maxQueued=16,timeout=15000}={}){
  if(!Number.isInteger(size)||size<1||size>4||!Number.isInteger(maxQueued)||maxQueued<0||maxQueued>64)throw Error('Invalid decode pool bounds');
  const slots=Array.from({length:size},()=>({worker:null,job:null})),queue=[];
  let disposed=false,created=0,terminated=0,completed=0,peakActive=0;
  const terminate=s=>{if(s.worker){s.worker.terminate();s.worker=null;terminated++}};
  function finish(s,job,error,result){
    if(job.finished)return;job.finished=true;
    job.signal?.removeEventListener('abort',job.abort);
    if(s?.job===job){
      s.job=null;
      if(error)terminate(s);
    } else {const i=queue.indexOf(job);if(i>=0)queue.splice(i,1);}
    if(error)job.reject(error);else{completed++;job.resolve(result);}
    pump();
  }
  function pump(){
    if(disposed)return;
    for(const s of slots){
      if(s.job||!queue.length)continue;
      const j=queue.shift();
      if(j.signal?.aborted){finish(null,j,j.signal.reason||new DOMException('Aborted','AbortError'));continue;}
      s.job=j;j.slot=s;
      peakActive=Math.max(peakActive,slots.filter(x=>x.job).length);
      try{
        if(!s.worker){s.worker=new Worker(new URL('./decode-worker.mjs',import.meta.url),{type:'module'});created++;}
        const w=s.worker;
        w.onmessage=({data})=>{
          if(s.worker!==w||s.job!==j)return;
          if(data?.tag==='ok'&&data.value instanceof ArrayBuffer&&data.value.byteLength>0&&data.value.byteLength<=j.maxBytes)finish(s,j,null,data.value);
          else finish(s,j,Error(data?.tag==='error'?data.message:'Malformed decoder result'));
        };
        w.onerror=()=>{if(s.worker===w&&s.job===j)finish(s,j,Error('Reference decoder worker failed'))};
        w.onmessageerror=()=>{if(s.worker===w&&s.job===j)finish(s,j,Error('Reference decoder message failed'))};
        const copy=j.bytes.slice(0);
        w.postMessage({bytes:copy,maxBytes:j.maxBytes,hang:j.hang},[copy]);
      }catch(e){finish(s,j,e);}
    }
  }
  function decode(bytes,maxBytes,signal,hang=false){
    signal?.throwIfAborted();
    if(disposed)return Promise.reject(Error('Reference decoder disposed'));
    if(slots.every(s=>s.job)&&queue.length>=maxQueued)return Promise.reject(Error('Reference decode queue full'));
    return new Promise((resolve,reject)=>{
      const job={bytes,maxBytes,signal,hang,resolve,reject,finished:false,slot:null};
      job.abort=()=>finish(job.slot,job,signal.reason||new DOMException('Aborted','AbortError'));
      signal?.addEventListener('abort',job.abort,{once:true});queue.push(job);
      if(signal?.aborted){job.abort();return;} pump();
    });
  }
  return {
    decode,
    bounded:(bytes,maxBytes,hang=false,ms=timeout)=>withAssetDeadline(ms,signal=>decode(bytes,maxBytes,signal,hang),'Reference decode timed out'),
    statistics:()=>({created,terminated,completed,peakActive,active:slots.filter(s=>s.job).length,queued:queue.length}),
    dispose(){if(disposed)return;disposed=true;const error=Error('Reference decoder disposed');for(const s of slots){if(s.job)finish(s,s.job,error);terminate(s)}while(queue.length)finish(null,queue[0],error)}
  };
}
