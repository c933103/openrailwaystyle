// Real historical station source bytes + recorded actual Actions metadata;
// loopback data readback only. No production website request.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {probeLiveLegacy} from '../scripts/station-pages-runner.mjs';
const [source,olderMeta,currentMeta,output]=process.argv.slice(2);
const rows=JSON.parse(await readFile(olderMeta)),latest=JSON.parse(await readFile(currentMeta));
const target=rows.find(x=>x.runId===latest.currentRun.id);
assert(target&&target.jobId===latest.currentJob.id&&target.head===latest.currentRun.head_sha);
target.run=latest.currentRun;target.job=latest.currentJob;
const original=JSON.parse(await readFile(join(source,'manifest.json')));delete original.memberIdentity;
const manifest=Buffer.from(JSON.stringify(original)+'\n');
let requests=0,wireBytes=0;
const server=createServer(async(req,res)=>{
 const path=req.url.slice(1);requests++;
 if(path.includes('..')){res.writeHead(404).end();return;}
 try{const data=path==='manifest.json'?manifest:await readFile(join(source,path));wireBytes+=data.length;res.end(data);}catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const repo='c933103/openrailwaystyle',origin='https://github.com',root=new URL('http://127.0.0.1:'+server.address().port+'/');
let apiReads=0;
const api={repo,get:async path=>{
 apiReads++;
 if(path.startsWith('deployments?'))return rows.map(x=>({id:x.deploymentId,environment:'github-pages',sha:x.head}));
 if(path.startsWith('actions/runs/'))return rows.find(x=>x.runId===Number(path.split('/').at(-1))).run;
 if(path==='contents/.github/workflows/site.yml?ref='+target.head)return {sha:'ba90cd6ab49c8e034155b1600e49ccbc5e1d93f0'};
 assert.fail('Unexpected API read '+path);
},paginated:async path=>{
 apiReads++;
 if(path.startsWith('deployments/')){const x=rows.find(x=>x.deploymentId===Number(path.split('/')[1]));return [{log_url:`${origin}/${repo}/actions/runs/${x.runId}/job/${x.jobId}`}];}
 const id=Number(path.split('/')[2]),attempt=Number(path.split('/')[4]);return rows.filter(x=>x.runId===id&&x.job.run_attempt===attempt).map(x=>x.job);
}};
try{
 const out=await probeLiveLegacy(api,origin,root);
 assert.equal(out.deploymentId,target.deploymentId);assert.equal(out.publication.runId,target.runId);assert.equal(out.proof.tiles,original.tiles);
 await writeFile(output,JSON.stringify({mode:'actual historical source on loopback plus recorded real API metadata, not live Pages proof',requests,wireBytes,apiReads,...out},null,2)+'\n');
 console.log(JSON.stringify({requests,wireBytes,apiReads,tiles:out.proof.tiles,bundles:Object.keys(out.proof.members).length,publication:out.publication,kind:out.kind}));
}finally{await new Promise(r=>server.close(r));}
