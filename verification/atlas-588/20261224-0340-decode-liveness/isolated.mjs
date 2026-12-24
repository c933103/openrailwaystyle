import {withAssetDeadline} from './asset-request.mjs';
// Experimental independent worker per decode, using the very same native reader.
// Kill the underlying worker before resolving an abort and never transfer caller bytes.
export function isolatedDecode(bytes,maxBytes,signal,hang=false){
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./decode-worker.mjs',import.meta.url),{type:'module'});
    let done=false;
    const settle=(error,result)=>{
      if(done)return;done=true;
      signal?.removeEventListener('abort',abort);
      worker.terminate();
      error?reject(error):resolve(result);
    };
    const abort=()=>settle(signal.reason||new DOMException('Aborted','AbortError'));
    worker.onmessage=({data})=>{
      if(data?.tag==='ok' && data.value instanceof ArrayBuffer && data.value.byteLength>0 && data.value.byteLength<=maxBytes)settle(null,data.value);
      else settle(Error(data?.tag==='error'?data.message:'Malformed decoder result'));
    };
    worker.onerror=()=>settle(Error('Reference decoder worker failed'));
    worker.onmessageerror=()=>settle(Error('Reference decoder worker message failed'));
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted){abort();return;}
    const input=bytes.slice(0);
    try{worker.postMessage({bytes:input,maxBytes,hang},[input]);}
    catch(e){settle(e);}
  });
}
export function boundedDecode(bytes,maxBytes,timeout=15000,hang=false){
  return withAssetDeadline(timeout,signal=>isolatedDecode(bytes,maxBytes,signal,hang),'Reference decode timed out');
}
