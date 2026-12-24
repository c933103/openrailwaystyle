import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve,join} from 'node:path';
import {verifyServed} from './candidate/scripts/station-readback.mjs';
import {performance} from 'node:perf_hooks';
const r=JSON.parse(await readFile('actual/receipt.json')),root=resolve('actual/site/data/station-points');
let requests=0,read=0,active=0,peak=0;const server=createServer(async (req,res)=>{
 const p=new URL(req.url,'http://local/').pathname.slice(1);
 if(p.includes('..'))return res.writeHead(400).end();
 active++;peak=Math.max(peak,active);requests++;
 try{const b=await readFile(join(root,p));read+=b.length;res.writeHead(200,{'content-type':'application/octet-stream'}).end(b);}
 catch{res.writeHead(404).end()}finally{active--}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const start=performance.now();
try{const result=await verifyServed(new URL('http://127.0.0.1:'+server.address().port+'/'),{current:r,attempts:1});
console.log(JSON.stringify({result,requests,bytes:read,peak,elapsedMs:performance.now()-start,scope:'exact published station input staged and verified locally; not actual Pages deployment'},null,2));}
finally{server.close()}
