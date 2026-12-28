import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {writeFile,mkdir} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {terrariumFixturePng} from './bathymetry-browser-fixture.mjs';
const out=new URL('../evidence/terrain-bitmap/',import.meta.url);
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
 for(const name of ['slope','triangle','fault']){
  const res=await fetch('/'+name+'.png'),blob=await res.blob();
  const rgba={};
  for(const mode of ['default','explicit']){
   const r=await tryDecode(blob,mode), {canvas,...desc}=r;
   summary.push({name,stage:'original-http',mode,blobType:blob.type,blobBytes:blob.size,sourceSha:await hash(await blob.arrayBuffer()),...desc});
   if(canvas)rgba[mode]=canvas;
  }
  const canvas=rgba.explicit||rgba.default;
  if(canvas){
   try{
    // Actual OffscreenCanvas encoding path used by Atlas to return
    // repaired DEM imagery. Leave the pixels unchanged for this contrast.
    const encoded=await canvas.convertToBlob({type:'image/png'});
    for(const mode of ['default','explicit']){
      const r=await tryDecode(encoded,mode), {canvas:ignored,...desc}=r;
      summary.push({name,stage:'reencoded-worker',mode,blobType:encoded.type,blobBytes:encoded.size,sourceSha:await hash(await encoded.arrayBuffer()),...desc});
    }
   }catch(error){summary.push({name,stage:'reencode',ok:false,errorName:error.name,message:error.message});}
  }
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
  const w=new Worker('/worker.js'), t=setTimeout(()=>{w.terminate();reject(Error('worker timeout'))},25000);
  w.onmessage=e=>{clearTimeout(t);w.terminate();resolve(JSON.parse(JSON.stringify(e.data)))};
  w.onerror=e=>{clearTimeout(t);w.terminate();reject(Error(e.message))};
  w.postMessage(null);
 }));
 // Record each independent decoder result; actual product correctness is
 // qualified in the separate native worker and visible map suite.
 await writeFile(new URL('bitmap-contrast.json',out),JSON.stringify(summary,null,2)+'\n');
 console.log(JSON.stringify(summary));
 assert.equal(summary.filter(x=>x.stage==='original-http').length,6);
 for(const name of ['slope','triangle','fault']){
  const values=summary.filter(x=>x.name===name&&x.stage==='original-http');
  assert.equal(new Set(values.map(x=>x.sourceSha)).size,1,'compare actual identical blob bytes');
 }
 await context.close();
}finally{try{await browser?.close()}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}}
