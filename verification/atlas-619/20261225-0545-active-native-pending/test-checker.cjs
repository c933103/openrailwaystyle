const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
(async()=>{
 const {decompressReference}=await import('./reference-decode-pending-619.mjs');
 const b=fs.readFileSync(path.join(__dirname,'target.gz'));const ordinary=await decompressReference(b);
 assert.equal(ordinary.byteLength,2114239);assert.equal(createHash('sha256').update(Buffer.from(ordinary)).digest('hex'),'03978b73e70cdccd471840d98bebdd34a6b907ee7ee8f2d82136d5a66686d055');
 const events=[];let done=false;
 const record=(kind,props)=>events.push(kind+' '+JSON.stringify({id:1,job:7,at:Date.now(),...props}));
 record('ATLAS_ACTIVE_NATIVE_PENDING',{kind:'identified-compressed-tile',key:'5/16/11',sha256:createHash('sha256').update(b).digest('hex'),compressedBytes:b.length});
 decompressReference(b,8*1024**2,e=>record('ATLAS_ACTIVE_NATIVE_PENDING',e)).then(()=>done=true,()=>done=true);
 await new Promise(r=>setTimeout(r,1500));assert(!done);
 // Termination is synthetic in this local Node-only checker fixture.
 record('ATLAS_NATIVE_DECODE_WORKER',{kind:'terminate-requested'});
 fs.writeFileSync(path.join(__dirname,'checker-fixture.log'),events.join('\n')+'\n');
})().catch(e=>{console.error(e);process.exitCode=1});
