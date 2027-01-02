// Post-deployment readback. Certify current manifest and all current/retained
// immutable members; never infer receipt from a green run or an HTTP 200.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
const sha=b=>createHash('sha256').update(b).digest('hex');
const hex=/^[0-9a-f]{64}$/;
const anchorLimit=96*1024*1024;
const allowed=/^(?:indexes\/[0-9a-f]{64}\.json|anchors\/[0-9a-f]{64}\.json\.gz|members\/[0-9a-f]{64}\/3\/[0-7]\/[0-7](?:\.coarse|\.detail)?\.bundle\.gz|tiles\/[0-9a-f]{64}\/(?:digests\/[0-7]\/[0-7]\.json|[3-7]\/(?:0|[1-9]\d{0,2})\/(?:0|[1-9]\d{0,2})\.pbf\.gz))$/;
async function bounded(res,limit) {
  assert(res.status===200&&!res.redirected,'Unverified response '+res.status);
  const r=res.body.getReader();let n=0;const chunks=[];
  try {while(true){const {done,value}=await r.read();if(done)break;n+=value.byteLength;assert(n<=limit,'Response exceeds readback limit');chunks.push(Buffer.from(value));}}
  finally{await r.cancel().catch(()=>{});}
  return Buffer.concat(chunks,n);
}
export async function verifyServed(root,{current,previous,fetcher=fetch,attempts=1,wait=ms=>new Promise(r=>setTimeout(r,ms))}){
  assert(root instanceof URL&&['http:','https:'].includes(root.protocol)&&root.pathname.endsWith('/')&&!root.username&&!root.password&&!root.search&&!root.hash);
  assert(Number.isSafeInteger(attempts)&&attempts>=1&&attempts<=6);
  const req=async(path,limit,validate)=>{
    let error;for(let attempt=1;attempt<=attempts;attempt++){
      try{return validate(await bounded(await fetcher(new URL(path,root),{redirect:'error',signal:AbortSignal.timeout(30000),cache:'no-store',headers:{'accept-encoding':'identity','cache-control':'no-cache'}}),limit));}
      catch(e){error=e;if(attempt<attempts)await wait(3000);}
    }throw error;
  };
  assert.match(current.manifestSHA256,hex);
  const manifest=()=>req('manifest.json',65536,bytes=>assert.equal(sha(bytes),current.manifestSHA256,'Served current manifest mismatch'));
  const fallbackIndex=()=>req('index.json',65536,bytes=>assert.equal(sha(bytes),current.indexSHA256,'Served fallback index mismatch'));
  await manifest();
  if(current.disabled)await fallbackIndex();
  const files=new Map();
  for(const r of [current,previous].filter(Boolean))for(const e of r.files){
    assert.match(e.path,allowed);assert.match(e.sha256,hex);if(e.decodedSHA256)assert.match(e.decodedSHA256,hex);
    const old=files.get(e.path);if(old)assert.deepEqual(old,e);else files.set(e.path,e);
  }
  const modes={exactFile:0,decodedTransport:0};
  const pending=[...files];let next=0;
  const worker=async()=>{for(;;){const i=next++;if(i>=pending.length)return;const [path,e]=pending[i];
    const mode=await req(path,e.decodedSHA256?(path.endsWith('.pbf.gz')?20*1024*1024:path.startsWith('anchors/')?anchorLimit:128*1024*1024):65536,bytes=>{
      if(!e.decodedSHA256){assert.equal(bytes.length,e.bytes);assert.equal(sha(bytes),e.sha256,'Served index mismatch');return 'exactFile';}
      if(bytes[0]===0x1f&&bytes[1]===0x8b){
        assert.equal(bytes.length,e.bytes);assert.equal(sha(bytes),e.sha256,'Served encoded member mismatch');
        assert.equal(sha(gunzipSync(bytes,{maxOutputLength:path.endsWith('.pbf.gz')?16*1024*1024:path.startsWith('anchors/')?anchorLimit:128*1024*1024})),e.decodedSHA256,'Served decoded member mismatch');return 'exactFile';
      }
      // Fetch removes HTTP Content-Encoding; original gzip bytes may be
      // unobservable. Only the decoded identity is certified in that case.
      assert.equal(sha(bytes),e.decodedSHA256,'Served decoded member mismatch');return 'decodedTransport';
    });modes[mode]++;
  }};
  // A release owns these files; check each with a bounded queue rather than
  // serially waiting for thousands of tiny responses. Fail closed on any error.
  await Promise.all(Array.from({length:Math.min(6,pending.length)},worker));
  // Any concurrent publication/CDN generation change must be detected.
  if(current.disabled)await fallbackIndex();
  await manifest();
  return {current:current.manifestSHA256,previous:previous?.manifestSHA256??null,verifiedPaths:files.size+1+(current.disabled?1:0),...modes,...(current.disabled?{fallbackIndexVerified:true}:{})};
}
