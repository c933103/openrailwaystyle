import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {PMTiles,FileSource} from 'pmtiles';
const prior=await readFile(new URL('./packed-boundary.mjs',import.meta.url),'utf8');
const shared=prior.slice(prior.indexOf('// Encode geometry'),prior.indexOf('if(!isMainThread)'));
const input=prior.slice(prior.indexOf(' const manifest='),prior.indexOf(' const hash='));
const layers={tracks:['railway_line_high','railway_text_km'],stations:['standard_railway_text_stations','standard_railway_grouped_station_areas']};
const buildRows=new Function('readFile','createHash','PMTiles','FileSource','layers','origin','return (async()=>{'+input.replaceAll('import.meta.url','origin')+'return rows})()');
const rows=await buildRows(readFile,createHash,PMTiles,FileSource,layers,import.meta.url);
const resolveDir=new URL('.',import.meta.url).pathname;
const decoder="import {flatVectorTile} from './flat-vector.mjs';\nconst decode=(r)=>{const t=flatVectorTile(r.data);return r.names.map(n=>t.layer(n));};\n";
const worker=decoder+shared+`
onmessage=({data:{rows,mode}})=>{
 const start=performance.now(), out=rows.map(decode), decoded=performance.now();
 if(mode==='packed'){
  const packed=pack(out);
  postMessage({packed,decode:decoded-start,pack:performance.now()-decoded},[packed.xy.buffer,packed.count.buffer]);
 }else postMessage({out,decode:decoded-start});
};
`;
const pageScript=decoder+shared+`
window.runDiagnostic=async function(payload){
 const rows=payload.map(r=>({...r,data:Uint8Array.from(atob(r.data),c=>c.charCodeAt(0)).buffer}));
 const numeric=rows.filter(r=>r.id[1]===16);
 const centerX=Math.floor((139.76699672+180)/360*2**16);
 const centerY=Math.floor((1-Math.asinh(Math.tan(35.68020429*Math.PI/180))/Math.PI)/2*2**16);
 const one=numeric.filter(r=>r.id[2]===centerX&&r.id[3]===centerY);
 const worker=new Worker('/worker.js');
 const req=(batch,mode)=>new Promise((yes,no)=>{
  worker.onmessage=e=>yes(e.data);worker.onerror=no;
  worker.postMessage({rows:batch,mode},batch.map(x=>x.data));
 });
 const stats=xs=>{const s=[...xs].sort((a,b)=>a-b);return [.50,.95].map(p=>+s[Math.ceil(s.length*p)-1].toFixed(3));};
 const summary={};
 for(const [kind,batch] of [['full',rows],['centerZ16',one]]){
  if(!batch.length)throw Error('empty batch');
  const canon=JSON.stringify(batch.map(decode)), modes=['js','object','packed'];
  const results={js:[],object:[],packed:[],pack:[],rebuild:[]};
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canon));
  for(let i=-8;i<48;i++){
   const k=((i%3)+3)%3;
   for(const mode of [...modes.slice(k),...modes.slice(0,k)]){
    const t=performance.now();
    if(mode==='js'){
     const v=batch.map(decode),end=performance.now();
     if(JSON.stringify(v)!==canon)throw Error('main parity');
     if(i>=0)results.js.push(end-t);
    }else{
     const copy=batch.map(r=>({...r,data:r.data.slice(0)}));
     const reply=await req(copy,mode),back=performance.now();
     const v=reply.packed?unpack(reply.packed):reply.out,end=performance.now();
     if(copy.some(r=>r.data.byteLength!==0)||JSON.stringify(v)!==canon)throw Error('worker parity or copy not detached');
     if(i>=0){results[mode].push(end-t);if(reply.packed){results.pack.push(reply.pack);results.rebuild.push(end-back);}}
    }
   }
  }
  const b=pack(batch.map(decode));
  summary[kind]={tiles:batch.length,bytes:batch.reduce((v,t)=>v+t.data.byteLength,0),digest:[...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join(''),geometryBytes:b.xy.byteLength+b.count.byteLength,ms:Object.fromEntries(Object.entries(results).map(([k,v])=>[k,stats(v)]))};
 }
 worker.terminate();
 return summary;
};
`;
const bundles={};
for(const [key,script] of Object.entries({'/worker.js':worker,'/run.js':pageScript})){
 const b=await build({stdin:{contents:script,resolveDir},bundle:true,write:false,platform:'browser',format:'iife'});
 bundles[key]=b.outputFiles[0].text;
}
const server=createServer((req,res)=>{
 if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<script src="/run.js"></script>');}
 else if(Object.hasOwn(bundles,req.url)){res.setHeader('content-type','text/javascript');res.end(bundles[req.url]);}
 else {res.statusCode=404;res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--disable-background-networking']});
 const p=await browser.newPage();let externalRequests=0;
 const prefix='http://127.0.0.1:'+server.address().port;
 await p.route('**/*',r=>r.request().url().startsWith(prefix+'/')?r.continue():(externalRequests++,r.abort()));
 await p.goto(prefix);
 const input=rows.map(r=>({...r,data:Buffer.from(r.data).toString('base64')}));
 const results=[];
 for(let i=0;i<2;i++)results.push(await p.evaluate(rows=>window.runDiagnostic(rows),input));
 if(externalRequests)throw Error('unexpected external requests');
 console.log(JSON.stringify({version:browser.version(),samples:48,results,externalRequests,caveat:'Chromium widget-free Worker/message timing only. Does not mount the map, paint/inspect tiles, or benchmark WebAssembly.'},null,2));
}finally{await browser?.close();server.close();}
