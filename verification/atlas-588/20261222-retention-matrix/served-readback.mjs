// Candidate post-deployment readback. Never certify the previous binding from a green run alone.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
const sha=b=>createHash('sha256').update(b).digest('hex');
const hex=/^[0-9a-f]{64}$/;
const allowed=/^(?:indexes\/[0-9a-f]{64}\.json|members\/[0-9a-f]{64}\/3\/[0-7]\/[0-7](?:\.coarse|\.detail)?\.bundle\.gz)$/;
async function bounded(res,limit) {
  assert(res.ok&&!res.redirected,'Unverified response '+res.status);
  const r=res.body.getReader();let n=0;const chunks=[];
  try {while(true){const {done,value}=await r.read();if(done)break;n+=value.byteLength;assert(n<=limit,'Response exceeds readback limit');chunks.push(Buffer.from(value));}}
  finally{await r.cancel().catch(()=>{});}
  return Buffer.concat(chunks,n);
}
export async function verifyServed(root,{current,previous,fetcher=fetch}){
  assert(root instanceof URL&&['http:','https:'].includes(root.protocol)&&root.pathname.endsWith('/'));
  const req=async(path,limit)=>bounded(await fetcher(new URL(path,root),{redirect:'error',cache:'no-store',headers:{'accept-encoding':'identity'}}),limit);
  assert.match(current.manifestSHA256,hex);assert.equal(sha(await req('manifest.json',65536)),current.manifestSHA256,'Served current manifest mismatch');
  const files=new Map();
  for(const r of [current,previous])for(const e of r.files){
    assert.match(e.path,allowed);assert.match(e.sha256,hex);if(e.decodedSHA256)assert.match(e.decodedSHA256,hex);
    const old=files.get(e.path);if(old)assert.deepEqual(old,e);else files.set(e.path,e);
  }
  const modes={exactFile:0,decodedTransport:0};
  for(const [path,e] of files){
    const bytes=await req(path,e.decodedSHA256?128*1024*1024:65536);
    if(!e.decodedSHA256){assert.equal(bytes.length,e.bytes);assert.equal(sha(bytes),e.sha256,'Served index mismatch');modes.exactFile++;continue;}
    if(bytes[0]===0x1f&&bytes[1]===0x8b){
      assert.equal(bytes.length,e.bytes);assert.equal(sha(bytes),e.sha256,'Served encoded member mismatch');
      assert.equal(sha(gunzipSync(bytes,{maxOutputLength:128*1024*1024})),e.decodedSHA256,'Served decoded member mismatch');modes.exactFile++;
    }else{
      // Fetch automatically removes HTTP Content-Encoding; the file's original
      // gzip representation may be unobservable. Verify its decoded identity only.
      assert.equal(sha(bytes),e.decodedSHA256,'Served decoded member mismatch');modes.decodedTransport++;
    }
  }
  return {current:current.manifestSHA256,previous:previous.manifestSHA256,verifiedPaths:files.size+1,...modes};
}
