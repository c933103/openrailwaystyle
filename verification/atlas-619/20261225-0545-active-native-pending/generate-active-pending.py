"""Diagnostic-only native stream pause after real prefix decompression.
Never modifies a tracked product file or production acceptance.
"""
from pathlib import Path
import sys
trace_src,trace_dst,decoder_src,worker_src,decoder_dst,worker_dst=map(Path,sys.argv[1:])
def replace_exact(s,old,new,n=1):
    assert s.count(old)==n,(old,s.count(old))
    t=s.replace(old,new)
    assert t.count(new)==n and t.replace(new,old)==s
    return t
d=decoder_src.read_text()
d=replace_exact(d,'decompressReference(data,maxBytes=8*1024**2)','decompressReference(data,maxBytes=8*1024**2,diagnostic=null)')
d=replace_exact(d,' let inputOffset=0;',' let inputOffset=0, readNumber=0;')
d=replace_exact(d,'   if(inputOffset===bytes.byteLength){controller.close();return;}','''   if(diagnostic&&inputOffset>=4*64*1024&&inputOffset<bytes.byteLength){
    diagnostic({kind:'input-paused',inputOffset,totalBytes:bytes.byteLength});
    // The exact retained input remains intact, and a genuine native gzip
    // stream has already received a prefix. This deliberately leaves the
    // stream open; it is not a spontaneous native decoder failure.
    return new Promise(()=>{});
   }
   if(inputOffset===bytes.byteLength){controller.close();return;}''')
d=replace_exact(d,' try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;',''' try{while(true){
   const read=++readNumber;
   if(diagnostic)diagnostic({kind:'native-read-start',read,decodedBytes:size,inputOffset});
   const {done,value}=await reader.read();
   if(diagnostic)diagnostic({kind:'native-read-settled',read,done,chunkBytes:value?.byteLength||0,decodedBytes:size+(value?.byteLength||0),inputOffset});
   if(done)break;size+=value.byteLength;''')
decoder_dst.write_text(d)
w=worker_src.read_text()
w=replace_exact(w,"'./reference-decode.mjs?v=20261224-continuous-station-tiers'","'./reference-decode-pending-619.mjs'")
w=replace_exact(w,'  const value=await decompressReference(data.bytes,data.maxBytes);','''  let diagnostic=null;
  if(data.atlasPause===true&&data.bytes.byteLength===737563){
   const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data.bytes)),b=>b.toString(16).padStart(2,'0')).join('');
   if(sha==='d1b0d89e398b1ce596f67d86bd9fe9753085f6bad87bccad70b95ce894f8e67d'){
    diagnostic=event=>self.postMessage({atlasPendingWitness:{...event,job:data.id,workerAt:Date.now()}});
    diagnostic({kind:'identified-compressed-tile',key:'5/16/11',sha256:sha,compressedBytes:data.bytes.byteLength});
   }
  }
  const value=await decompressReference(data.bytes,data.maxBytes,diagnostic);
  if(diagnostic)diagnostic({kind:'unexpected-native-result',decodedBytes:value.byteLength});''')
worker_dst.write_text(w)
t=trace_src.read_text()
t=replace_exact(t,'reference-decode-worker.mjs','reference-decode-worker-pending-619.mjs',2)
# Claim just one intervention across every worker and replacement in this map.
# Keeping this flag in a worker would re-inject on reader retry or slot replacement.
t=replace_exact(t,'let decoderWorkerSequence=0;','let decoderWorkerSequence=0, activePauseClaimed=false;')
t=replace_exact(t,'    const terminate=worker.terminate;','''    const post=worker.postMessage;
    worker.postMessage=function(...args){
     const data=args[0];
     if(!activePauseClaimed&&data?.bytes instanceof ArrayBuffer&&data.bytes.byteLength===737563){
      activePauseClaimed=true;
      args[0]={...data,atlasPause:true};
     }
     return Reflect.apply(post,this,args);
    };
    worker.addEventListener('message',event=>{
     if(!event.data?.atlasPendingWitness)return;
     // The real pool would ignore this message (no job ID / no result);
     // only the diagnostic observer consumes and records its provenance.
     event.stopImmediatePropagation();
     console.log('ATLAS_ACTIVE_NATIVE_PENDING '+JSON.stringify({...event.data.atlasPendingWitness,id,at:Date.now()}));
    });
    const terminate=worker.terminate;''')
t=replace_exact(t,"if(text.startsWith('ATLAS_NATIVE_DECODE_WORKER '))console.log(text);","if(text.startsWith('ATLAS_NATIVE_DECODE_WORKER ')||text.startsWith('ATLAS_ACTIVE_NATIVE_PENDING '))console.log(text);")
trace_dst.write_text(t)
