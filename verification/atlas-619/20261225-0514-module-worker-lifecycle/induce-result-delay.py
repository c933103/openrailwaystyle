"""Diagnostic only: delay one real successful native message until the existing
reader deadline terminates its worker. This is not reproduction of a native
decompressor hang; tests worker teardown after actual completed native work."""
from pathlib import Path
import sys
src,dst=map(Path,sys.argv[1:]);s=src.read_text()
old="let decoderWorkerSequence=0;"
new="let decoderWorkerSequence=0, diagnosticInjected=false;"
assert s.count(old)==1
t=s.replace(old,new,1)
old2="    const terminate=worker.terminate;"
new2="""    let heldJob=null,terminated=false;
    const post=worker.postMessage;
    const hex=buf=>Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('');
    // Added before the pool's onmessage handler: only a real successful native
    // result of the sole exact identified input is delayed.
    worker.addEventListener('message',event=>{
     const data=event.data;
     if(heldJob===null||data?.id!==heldJob||data?.ok!==true||!(data.value instanceof ArrayBuffer))return;
     event.stopImmediatePropagation();
     console.log('ATLAS_DELAYED_NATIVE_RESULT '+JSON.stringify({kind:'suppressed-native-result',id,job:heldJob,decodedBytes:data.value.byteLength,at:Date.now()}));
     crypto.subtle.digest('SHA-256',data.value).then(hash=>console.log('ATLAS_DELAYED_NATIVE_RESULT '+JSON.stringify({kind:'decoded-sha256',id,job:heldJob,sha256:hex(hash),at:Date.now()})));
    });
    worker.postMessage=function(...args){
     const data=args[0];
     if(!diagnosticInjected&&data?.bytes instanceof ArrayBuffer&&data.bytes.byteLength===737563){
      // The retained generation index identifies this compressed length uniquely
      // as 5/16/11. Independently check compressed bytes anyway, before acting.
      diagnosticInjected=true;
      crypto.subtle.digest('SHA-256',data.bytes).then(hash=>{
       if(terminated)return;
       const sha=hex(hash);
       if(sha==='d1b0d89e398b1ce596f67d86bd9fe9753085f6bad87bccad70b95ce894f8e67d'){
        heldJob=data.id;
        console.log('ATLAS_DELAYED_NATIVE_RESULT '+JSON.stringify({kind:'identified-compressed-tile',id,job:heldJob,key:'5/16/11',sha256:sha,at:Date.now()}));
       }
       Reflect.apply(post,worker,args);
      }).catch(error=>{
       console.error('ATLAS_DELAYED_NATIVE_RESULT '+JSON.stringify({kind:'input-digest-failed',id,at:Date.now(),error:String(error)}));
       if(!terminated)Reflect.apply(post,worker,args);
      });
      return;
     }
     return Reflect.apply(post,this,args);
    };
    const terminate=worker.terminate;"""
assert t.count(old2)==1
t=t.replace(old2,new2,1)
old3="    worker.terminate=function(...args){"
new3="    worker.terminate=function(...args){\n     terminated=true;"
assert t.count(old3)==1
t=t.replace(old3,new3,1)
old4="if(text.startsWith('ATLAS_NATIVE_DECODE_WORKER '))console.log(text);"
new4="if(text.startsWith('ATLAS_NATIVE_DECODE_WORKER ')||text.startsWith('ATLAS_DELAYED_NATIVE_RESULT '))console.log(text);"
assert t.count(old4)==1
t=t.replace(old4,new4,1)
for a,b in [(old4,new4),(old3,new3),(old2,new2),(old,new)]:
 assert t.count(b)==1
restore=t.replace(new4,old4,1).replace(new3,old3,1).replace(new2,old2,1).replace(new,old,1)
assert restore==s
dst.write_text(t)
