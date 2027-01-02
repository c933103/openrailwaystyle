// Stage only an anchor explicitly stamped into the same fixed Git data commit
// as the canonical station snapshot. The default and old unstamped releases
// have no anchor member; never publish a mutable raw sidecar.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {lstat,readFile,mkdir,writeFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {ANCHOR_FILE,ANCHOR_ENCODED_LIMIT,anchorDescriptor,anchorMemberPath} from './pages-anchor-member.mjs';
const hex=/^[a-f0-9]{64}$/;
const oid=/^[a-f0-9]{40}$/;
function committedBlob(commit,name,limit,cwd){
 assert.match(commit,oid,'Require exact station source commit');
 const git=(args,options={})=>execFileSync('git',args,{cwd,...options});
 const entry=git(['ls-tree',commit,'--',name],{encoding:'utf8'}).trimEnd();
 if(!entry)return null;
 const match=/^100644 blob ([a-f0-9]{40})\t(.+)$/.exec(entry);
 assert(match&&match[2]===name,'Non-regular station source: '+name);
 const size=Number(git(['cat-file','-s',match[1]],{encoding:'utf8'}));
 assert(Number.isSafeInteger(size)&&size>0&&size<=limit,'Station source exceeds limit: '+name);
 const bytes=git(['cat-file','blob',match[1]],{maxBuffer:limit+1});
 assert.equal(bytes.length,size);
 return bytes;
}
async function absent(path){
 try{await lstat(path);assert.fail('Unexpected mutable or prepopulated anchor member: '+path);}
 catch(e){if(e.code!=='ENOENT')throw e;}
}
export async function stagePagesAnchor(root,commit,{cwd=process.cwd()}={}){
 const rootStat=await lstat(root);
 assert(rootStat.isDirectory()&&!rootStat.isSymbolicLink());
 await absent(join(root,ANCHOR_FILE));await absent(join(root,'anchors'));
 const manifestPath=join(root,'manifest.json'),manifestStat=await lstat(manifestPath);
 assert(manifestStat.isFile()&&!manifestStat.isSymbolicLink()&&manifestStat.size<=65536);
 const manifestBytes=await readFile(manifestPath),manifest=JSON.parse(manifestBytes);
 assert(!Object.hasOwn(manifest,'stationTrackAnchors'),'Unexpected pre-bound anchor manifest');
 assert.match(commit,oid,'Require exact station source commit');
 assert.equal(execFileSync('git',['cat-file','-t',commit],{cwd,encoding:'utf8'}).trim(),'commit','Require exact station source commit');
 const markerBytes=committedBlob(commit,'source.json',65536,cwd);
 if(!markerBytes)return null;
 const marker=JSON.parse(markerBytes);
 if(!Object.hasOwn(marker,'stationTrackAnchors'))return null;
 assert(marker.schema===1&&marker.dataset==='station-points'&&marker.source==='extract'&&marker.complete===true
    &&hex.test(marker.inputSha256)&&manifest.complete===true,'Unqualified station source marker');
 assert(!Object.hasOwn(manifest,'memberIdentity'),'Unexpected qualified source manifest with anchor');
 const descriptor=marker.stationTrackAnchors,path=anchorMemberPath(descriptor);
 // The complete site tree must be the same station source, not merely a
 // separately valid anchor and canonical list. Check the exact pre-tile-stage
 // manifest, index and every published bundle before adding the member.
 assert.deepEqual(manifestBytes,committedBlob(commit,'manifest.json',65536,cwd),'Station manifest not from selected source');
 const indexBytes=committedBlob(commit,'index.json',65536,cwd);
 assert(indexBytes,'Missing selected station index');
 const idxPath=join(root,'index.json'),idxStat=await lstat(idxPath);
 assert(idxStat.isFile()&&!idxStat.isSymbolicLink()&&idxStat.size<=65536);
 assert.deepEqual(await readFile(idxPath),indexBytes,'Station index not from selected source');
 const index=JSON.parse(indexBytes);
 assert(Array.isArray(index.bundles)&&index.bundles.length>0&&index.bundles.length<=64
   &&new Set(index.bundles).size===index.bundles.length&&index.bundles.length===manifest.bundles);
 for(const key of index.bundles){
   assert.match(key,/^[0-7]\/[0-7]$/);
   const rel='3/'+key+'.bundle.gz';
   for(const dir of ['3','3/'+key.split('/')[0]]){const st=await lstat(join(root,dir));assert(st.isDirectory()&&!st.isSymbolicLink());}
   const st=await lstat(join(root,rel));
   assert(st.isFile()&&!st.isSymbolicLink()&&st.size<=20*1024*1024);
   assert.deepEqual(await readFile(join(root,rel)),committedBlob(commit,rel,20*1024*1024,cwd),'Station bundle not from selected source: '+key);
 }
 const anchor=committedBlob(commit,ANCHOR_FILE,ANCHOR_ENCODED_LIMIT,cwd);
 const snapshot=committedBlob(commit,'stations.json.gz',128*1024*1024,cwd);
 assert(anchor&&snapshot,'Missing stamped anchor or canonical station snapshot');
 assert.deepEqual(anchorDescriptor(anchor,{generation:descriptor.assembly,snapshot}),descriptor,'Staged station anchor descriptor mismatch');
 await mkdir(join(root,'anchors'));
 await writeFile(join(root,path),anchor,{flag:'wx'});
 const temp=manifestPath+'.'+randomUUID()+'.tmp';
 try{await writeFile(temp,JSON.stringify({...manifest,stationTrackAnchors:descriptor})+'\n',{flag:'wx'});await rename(temp,manifestPath);}
 finally{await rm(temp,{force:true});}
 return descriptor;
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 const [root,commit]=process.argv.slice(2);
 console.log(JSON.stringify(await stagePagesAnchor(root,commit)));
}
