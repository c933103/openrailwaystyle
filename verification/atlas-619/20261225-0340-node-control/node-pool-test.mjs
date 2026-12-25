import {Worker} from 'node:worker_threads';
import {createReferenceDecodePool} from './styles/reference-decode-pool.mjs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const entries=JSON.parse(await readFile('tiles.json'));
let spawned=0,terminated=0;
const workers=[];
function createWorker(){
 const actual=new Worker(new URL('./node-worker-wrapper.mjs',import.meta.url),{type:'module',execArgv:[]});
 const o={postMessage:(a,b)=>actual.postMessage(a,b),terminate(){terminated++;return actual.terminate()}};
 actual.on('message',data=>o.onmessage?.({data}));actual.on('error',e=>o.onerror?.(e));actual.on('messageerror',e=>o.onmessageerror?.(e));
 workers.push(actual);spawned++;return o;
}
const pool=createReferenceDecodePool({size:2,maxQueued:6,createWorker});
const fixtures=[];
for (const e of entries){
 let b=await readFile(e.key+'.pbf.gz');
 fixtures.push({e,b:b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)});
}
async function check({e,b}) {
 let c=new AbortController(),timer=setTimeout(()=>c.abort(Error('deadline')),15000);
 try{let v=await pool(b,8*1024**2,c.signal);if(v.byteLength!==e.decodedBytes||createHash('sha256').update(new Uint8Array(v)).digest('hex')!==e.decodedSha256)throw Error(e.key);}
 finally{clearTimeout(timer)}
}
try{
 for(let r=0;r<12;r++){let order=r%2?[...fixtures].reverse():fixtures;for(let i=0;i<6;i+=2)await Promise.all(order.slice(i,i+2).map(check))}
 if(spawned!==2||terminated!==0)throw Error('unexpected reuse');
 let c=new AbortController(),aborted=pool(fixtures[1].b,8*1024**2,c.signal);c.abort(Error('intentional abort'));
 try{await aborted;throw Error('abort not rejected')}catch(e){if(e.message!=='intentional abort')throw e}
 await check(fixtures[2]);if(spawned!==3||terminated!==1)throw Error('worker replacement not established');
 console.log(JSON.stringify({native:process.version,completed:73,abortRejected:true,spawned,terminated,scope:'Node worker_threads control, not browser WPE'}))
}finally{await Promise.all(workers.map(w=>w.terminate().catch(()=>{})))}
