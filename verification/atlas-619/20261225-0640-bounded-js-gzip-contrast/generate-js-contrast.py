"""Add equal lightweight job witnesses to both diagnostic arms; only candidate
worker import URL changes. Never rewrite tracked product or acceptance source."""
from pathlib import Path
import sys
source, target, worker_src, worker_dst=map(Path,sys.argv[1:5])
arm=sys.argv[5];assert arm in ('natural','javascript')
def rep(s,a,b,n=1):
 assert s.count(a)==n,(a,s.count(a))
 t=s.replace(a,b); assert t.replace(b,a)==s
 return t
s=source.read_text()
s=rep(s,'    const terminate=worker.terminate;', '''    const post=worker.postMessage;
    worker.postMessage=function(...args){
     const data=args[0];
     if(Number.isSafeInteger(data?.id))console.log('ATLAS_DECODE_JOB '+JSON.stringify({kind:'dispatch',id,job:data.id,compressedBytes:data.bytes?.byteLength,maxBytes:data.maxBytes,at:Date.now()}));
     return Reflect.apply(post,this,args);
    };
    worker.addEventListener('message',event=>{
     const data=event.data;
     if(Number.isSafeInteger(data?.id))console.log('ATLAS_DECODE_JOB '+JSON.stringify({kind:'settle',id,job:data.id,ok:data.ok===true,decodedBytes:data.value?.byteLength||0,at:Date.now()}));
    });
    const terminate=worker.terminate;''')
s=rep(s,"if(text.startsWith('ATLAS_NATIVE_DECODE_WORKER '))console.log(text);","if(text.startsWith('ATLAS_NATIVE_DECODE_WORKER ')||text.startsWith('ATLAS_DECODE_JOB '))console.log(text);")
if arm=='javascript':
 s=rep(s,'reference-decode-worker.mjs','reference-decode-worker-js-619.mjs',2)
 w=rep(worker_src.read_text(),"'./reference-decode.mjs?v=20261224-continuous-station-tiers'","'./reference-decode-js-619.mjs'")
 worker_dst.write_text(w)
target.write_text(s)
