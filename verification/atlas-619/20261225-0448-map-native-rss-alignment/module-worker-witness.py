"""Add diagnostic-only native module worker lifecycle events to the existing pooled trace.
Never applied to production or original acceptance driver."""
import sys
from pathlib import Path
src,dst=map(Path,sys.argv[1:])
s=src.read_text()
changes=[
(" const page=await browser.newPage({viewport:{width:profile.width,height:profile.height}});",
""" const page=await browser.newPage({viewport:{width:profile.width,height:profile.height}});
 const seenModuleWorkers=new WeakSet();let moduleWorkerSequence=0;
 page.on('worker',worker=>{
  let url;try{url=new URL(worker.url())}catch{return}
  if(url.origin!==new URL(base).origin||url.pathname!==new URL('reference-decode-worker.mjs',base).pathname||seenModuleWorkers.has(worker))return;
  seenModuleWorkers.add(worker);const id=++moduleWorkerSequence;
  console.log('ATLAS_MODULE_WORKER',JSON.stringify({kind:'playwright-created',id,at:Date.now()}));
  worker.once('close',()=>console.log('ATLAS_MODULE_WORKER',JSON.stringify({kind:'playwright-closed',id,at:Date.now()})));
 });
 page.on('console',msg=>{
  const text=msg.text();
  if(text.startsWith('ATLAS_NATIVE_DECODE_WORKER '))console.log(text);
 });"""),
("const decoder=typeof Worker==='function'?createReferenceDecodePool({size:2,maxQueued:6}):decompressReference;",
"""let decoderWorkerSequence=0;
   const createWorker=()=>{
    const url=new URL('reference-decode-worker.mjs?v=20261224-continuous-station-tiers',module);
    const worker=new Worker(url,{type:'module'}),id=++decoderWorkerSequence;
    console.log('ATLAS_NATIVE_DECODE_WORKER '+JSON.stringify({kind:'create-returned',id,at:Date.now()}));
    const terminate=worker.terminate;
    worker.terminate=function(...args){
     console.log('ATLAS_NATIVE_DECODE_WORKER '+JSON.stringify({kind:'terminate-requested',id,at:Date.now()}));
     return Reflect.apply(terminate,this,args);
    };
    return worker;
   };
   const decoder=typeof Worker==='function'?createReferenceDecodePool({size:2,maxQueued:6,createWorker}):decompressReference;""")
]
for old,new in changes:
 assert s.count(old)==1,old
 s=s.replace(old,new,1)
restore=s
for old,new in reversed(changes):
 assert restore.count(new)==1
 restore=restore.replace(new,old,1)
assert src.read_text()==restore
dst.write_text(s)
