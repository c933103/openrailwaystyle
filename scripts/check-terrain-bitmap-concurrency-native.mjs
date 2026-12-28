import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {writeFile,mkdir} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {terrariumFixturePng} from './bathymetry-browser-fixture.mjs';
const out=new URL('../evidence/terrain-bitmap-concurrency/',import.meta.url);
await mkdir(out,{recursive:true});
const images={slope:terrariumFixturePng(x=>100+x),triangle:terrariumFixturePng(x=>-1200+Math.min(x,256-x)*23),fault:terrariumFixturePng((x,y)=>x===40&&y===40?-14840:x===87?-738:100+x)};
const workerSource=`
self.onmessage=async()=>{
 const summary=[];
 const hash=async data=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',data))].map(x=>x.toString(16).padStart(2,'0')).join('');
 async function tryDecode(blob,mode) {
  let image;
  try{
   image=mode==='default'?await createImageBitmap(blob):await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'});
   const canvas=new OffscreenCanvas(image.width,image.height);
   const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);
   const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
   return {ok:true,width:canvas.width,height:canvas.height,rgbaSha:await hash(data),canvas};
  }catch(error){return {ok:false,name:error.name,message:error.message};}finally{image?.close?.()}
 }
 for(const max of [1,4,24]){
  let next=0;
  const entries=[];
  const before=performance.now();
  async function consume(){
   while(next<24){
    const id=next++,name=['slope','triangle','fault'][id%3];
    const res=await fetch('/'+name+'.png?arm='+max+'&tile='+id),blob=await res.blob();
    const sourceSha=await hash(await blob.arrayBuffer());
    // Actual terrain repair stage uses explicit bitmap options first.
    const first=await tryDecode(blob,'explicit'),{canvas,...repair}=first;
    // The local contour decoder sees the original or the re-encoded blob
    // after optional repair. Both arms use identical bytes by index.
    const original=(id%2===0||!canvas)?blob:await canvas.convertToBlob({type:'image/png'});
    const second=await tryDecode(original,'default'),{canvas:ignored,...decode}=second;
    entries.push({id,name,stage:id%2?'reencoded':'original',sourceSha,repair,decode});
   }
  }
  await Promise.all(Array.from({length:max},consume));
  summary.push({maxConcurrency:max,elapsedMs:performance.now()-before,entries:entries.sort((a,b)=>a.id-b.id)});
 }
 self.postMessage(summary);
};
`;
const server=createServer((req,res)=>{
 const name=new URL(req.url,'http://localhost').pathname;
 if(name==='/'){res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><title>Terrain bitmap probe</title>');return;}
 if(name==='/worker.js'){res.writeHead(200,{'content-type':'text/javascript'}).end(workerSource);return;}
 const img=images[name.slice(1,-4)];if(img){res.writeHead(200,{'content-type':'image/png'}).end(img);return;}
 res.writeHead(404).end();
}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
let browser;
try{
 browser=await launchBrowser({engine:process.env.ENGINE??'chromium',executablePath:process.env.BROWSER_PATH});
 const context=await browser.newContext(),page=await context.newPage();
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const summary=await page.evaluate(()=>new Promise((resolve,reject)=>{
  const w=new Worker('/worker.js'), t=setTimeout(()=>{w.terminate();reject(Error('worker timeout'))},50000);
  w.onmessage=e=>{clearTimeout(t);w.terminate();resolve(JSON.parse(JSON.stringify(e.data)))};
  w.onerror=e=>{clearTimeout(t);w.terminate();reject(Error(e.message))};
  w.postMessage(null);
 }));
 // Record each independent decoder result; actual product correctness is
 // qualified in the separate native worker and visible map suite.
 await writeFile(new URL('bitmap-concurrency.json',out),JSON.stringify(summary,null,2)+'\n');
 console.log(JSON.stringify(summary));
 assert.deepEqual(summary.map(x=>x.maxConcurrency),[1,4,24]);
 for(const a of summary)assert.equal(a.entries.length,24);
 for(let i=0;i<24;i++)assert.equal(new Set(summary.map(a=>a.entries[i].sourceSha)).size,1,'identical input bytes by tile');
 await context.close();
}finally{try{await browser?.close()}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}}
