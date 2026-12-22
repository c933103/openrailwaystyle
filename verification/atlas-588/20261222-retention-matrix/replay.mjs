import assert from 'node:assert/strict';
import {readFile,writeFile,stat,mkdir,copyFile,truncate,mkdtemp,rm,readdir,link,unlink,symlink} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {generation,retain} from './station-retention.mjs';
import {measureSite,siteSizeVerdict,LIMIT_BYTES} from '/tmp/atlas-browser0840/repo/scripts/check-site-size.mjs';
import {prepareWorldStationOverlay} from '/tmp/atlas-churn1140/final/station-world.mjs';
import {prepareWorldStationOverlay as stockOverlay} from '/tmp/atlas-retention1440/stock/station-world.mjs';
import {prepareWorldStationOverlay as fullIdentityOverlay} from '/tmp/atlas-browser0840/repo/styles/station-world.mjs';
import {decodeBundle} from '/tmp/atlas-churn1140/final/tile-bundles.mjs';
const input='/tmp/atlas-split1040/staging', original='/tmp/atlas-stations-real-0740', station='data/station-points';
const sha=b=>createHash('sha256').update(b instanceof ArrayBuffer?new Uint8Array(b):b).digest('hex');
const first=process.argv[2]==='first';const priorRoot=join(first?original:input,'B');
const manifests={}, receipts={};
for(const rel of ['A','B']){
  const base=rel==='B'?priorRoot:join(input,rel);
  manifests[rel]=await readFile(join(base,'manifest.json'));
  receipts[rel]=await generation(base,manifests[rel]);
}
const root=await mkdtemp('/tmp/atlas-retention1440/fixture-');
const a=join(root,station); await mkdir(a,{recursive:true});
async function copy(src,dst){await mkdir(dirname(dst),{recursive:true});await copyFile(src,dst);}
const srcA=join(input,'A');
for(const f of receipts.A.files)await copy(join(srcA,f.path),join(a,f.path));
await copy(join(srcA,'manifest.json'),join(a,'manifest.json'));
await copy(join(srcA,'index.json'),join(a,'index.json'));
for(const key of JSON.parse(await readFile(join(srcA,'index.json'))).bundles)await copy(join(srcA,'3',key+'.bundle.gz'),join(a,'3',key+'.bundle.gz'));
const baseMutableBytes=(await stat(join(original,'A','manifest.json'))).size+(await stat(join(a,'index.json'))).size+
  (await Promise.all(JSON.parse(await readFile(join(a,'index.json'))).bundles.map(async k=>(await stat(join(a,'3',k+'.bundle.gz'))).size))).reduce((x,y)=>x+y,0);
// Model exact logical size of a previous 688.9 MiB reported site, subtract original station package.
// This filler is intentionally sparse, not real other-provider data.
const estimateBaseline=Math.round(688.9*1024*1024);
await writeFile(join(root,'other-site-estimate.bin'),'');await truncate(join(root,'other-site-estimate.bin'),estimateBaseline-baseMutableBytes);
const before=await measureSite(root);
const expected=receipts.B;
const params={siteRoot:root,previousRoot:priorRoot,previousManifest:manifests.B,previousReceipt:expected,expectedPreviousManifestSHA256:expected.manifestSHA256,limitBytes:LIMIT_BYTES};
const checks=[];
async function failure(name,mutate){
  await assert.rejects(retain(mutate(params)));assert.equal((await measureSite(root)).total,before.total);checks.push(name);
}
await failure('wrong prior deploy manifest binding',p=>({...p,expectedPreviousManifestSHA256:'0'.repeat(64)}));
await failure('prior receipt missing one file',p=>({...p,previousReceipt:{...p.previousReceipt,files:p.previousReceipt.files.slice(1)}}));
await failure('prior receipt encoded-byte digest mismatch',p=>({...p,previousReceipt:{...p.previousReceipt,files:p.previousReceipt.files.map((x,i)=>i===1?{...x,sha256:'0'.repeat(64)}:x)}}));
await failure('whole-site budget preflight',p=>({...p,limitBytes:before.total}));
const missingFiles=expected.files.filter(e=>!receipts.A.files.some(x=>x.path===e.path));
const missing=missingFiles.length;assert(missing>0);
const corrupt=join(root,'..','corrupt-'+root.split('-').at(-1));await mkdir(corrupt,{recursive:true});
for(const e of expected.files){const dst=join(corrupt,e.path);await mkdir(dirname(dst),{recursive:true});await link(join(priorRoot,e.path),dst);}
const corruptPath=join(corrupt,missingFiles[0].path);const originalBytes=await readFile(corruptPath);await unlink(corruptPath);
const bad=Buffer.from(originalBytes);bad[4]^=1;assert.equal(sha(gunzipSync(bad)),sha(gunzipSync(originalBytes)));await writeFile(corruptPath,bad);
await failure('encoded bytes change while decoded identity stays equal',p=>({...p,previousRoot:corrupt}));
bad[bad.length-1]^=1;await writeFile(corruptPath,bad);
await failure('corrupt actual previous member',p=>({...p,previousRoot:corrupt}));
await unlink(corruptPath);await failure('missing actual previous member',p=>({...p,previousRoot:corrupt}));
await symlink(join(priorRoot,missingFiles[0].path),corruptPath);await failure('symlink previous member',p=>({...p,previousRoot:corrupt}));await rm(corrupt,{recursive:true,force:true});

const report=await retain(params);assert.equal(report.addedFiles,missing);
assert.equal(report.after,report.before+report.addedBytes);
// Confirm no repeat copy.
const twice=await retain(params);assert.equal(twice.addedFiles,0);assert.equal(twice.addedBytes,0);
checks.push('successful previous-generation retention','same receipt repeat idempotent');
let active='B',traffic=[];
async function fetcher(req){
  const name=new URL(req).pathname.slice(1);traffic.push({active,name});
  if(name==='manifest.json')return new Response(manifests[active]);
  try{const data=await readFile(join(active==='B'?priorRoot:a,name));return new Response(data,{headers:{'content-length':data.length}})}catch{return new Response(null,{status:404});}
}
async function overlay(kind='grouped'){
 const p=await (kind==='stock'?stockOverlay:kind==='fullIdentity'?fullIdentityOverlay:prepareWorldStationOverlay)({root:new URL('http://localhost/'),fetcher,logger:{warn(){}}});assert(p);
 let tile;p.register({addProtocol(_,fn){tile=async(z,x,y)=>(await fn({url:'stationworldtiles://'+z+'/'+x+'/'+y})).data}});return tile;
}
const pin=await overlay(first?'fullIdentity':'grouped');await pin(3,2,2);
let stock;if(first){stock=await overlay('stock');await stock(3,2,2);}
active='A';const fresh=await overlay();
let stockOriginal=0,stockChangedToNew=0,stockOther=0;
let oldMatch=0,newMatch=0,knownChanged=0,oldAbsent=0,newAbsent=0;
for(const key of JSON.parse(await readFile(join(a,'index.json'))).bundles){
 const [px,py]=key.split('/').map(Number);
 const ob=decodeBundle(gunzipSync(await readFile(join(original,'B','3',key+'.bundle.gz'))));
 const na=decodeBundle(gunzipSync(await readFile(join(original,'A','3',key+'.bundle.gz'))));
 for(let z=3;z<=7;z++){
  const n=2**(z-3);
  for(let x=px*n;x<(px+1)*n;x++)for(let y=py*n;y<(py+1)*n;y++){
   const k=[z,x,y].join('/'),o=ob.get(k),ne=na.get(k);
   const oGot=await pin(z,x,y),nGot=await fresh(z,x,y);
   if(o){assert.equal(sha(oGot),sha(o),k);oldMatch++;}else{assert.equal(oGot.byteLength,0,k);oldAbsent++;}
   if(ne){assert.equal(sha(nGot),sha(ne),k);newMatch++;}else{assert.equal(nGot.byteLength,0,k);newAbsent++;}
   if(o&&ne&&sha(o)!==sha(ne)){knownChanged++;if(stock){let actual=sha(await stock(z,x,y));if(actual===sha(o))stockOriginal++;else if(actual===sha(ne))stockChangedToNew++;else stockOther++;}}
  }
 }
}
assert(knownChanged>0);
if(first){assert(stockChangedToNew>0);assert.equal(stockOther,0);checks.push('exact stock reader fails to retain generation; pinned full-only candidate succeeds');}
checks.push('actual identity-aware B reader open before A publication; all populated and absent tile checks for both');
// Create actual station-subtree deployment tar, independently extract it, and verify both receipts.
const tarPath=join(root,'station-subtree.tar');const extractPath=join(root,'extract');
await mkdir(extractPath);execFileSync('tar',['--format=ustar','--sort=name','--mtime=@0','--owner=0','--group=0','-cf',tarPath,'-C',root,station]);
const tarBytes=(await stat(tarPath)).size,tarHash=createHash('sha256');for await(const chunk of createReadStream(tarPath))tarHash.update(chunk);
execFileSync('tar',['-xf',tarPath,'-C',extractPath]);
assert.deepEqual(await generation(join(extractPath,station),manifests.A),receipts.A);
assert.deepEqual(await generation(join(extractPath,station),manifests.B),receipts.B);
checks.push('actual station-subtree tar extraction independently verifies both receipts');
const output={fixture:true,scenario:first?'full-to-split':'split-to-split',manifestA:receipts.A.manifestSHA256,manifestB:receipts.B.manifestSHA256,stationCurrentBytes:receipts.A.files.reduce((a,b)=>a+b.bytes,0),stationPreviousBytes:receipts.B.files.reduce((a,b)=>a+b.bytes,0),baseMutableBytes,estimatedBaseline:estimateBaseline,report:{addedFiles:report.addedFiles,addedBytes:report.addedBytes,before:report.before,after:report.after,verdict:report.verdict},repeatAdded:twice.addedFiles,oldMatch,newMatch,oldAbsent,newAbsent,knownChanged,stockOriginal,stockChangedToNew,stockOther,stationTarBytes:tarBytes,stationTarSHA256:tarHash.digest('hex'),checks};
await writeFile('/tmp/atlas-retention1440/results-'+(first?'first':'repeat')+'.json',JSON.stringify(output,null,2));
await writeFile('/tmp/atlas-retention1440/receipt-A.json',JSON.stringify(receipts.A,null,2));
await writeFile('/tmp/atlas-retention1440/receipt-B-'+(first?'full':'split')+'.json',JSON.stringify(receipts.B,null,2));
console.log(JSON.stringify(output,null,2));await rm(root,{recursive:true,force:true});
