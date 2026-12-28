import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {launchBrowser} from './browser.mjs';
import {terrariumFixturePng} from './bathymetry-browser-fixture.mjs';
import {repairPixels,encodeTerrarium,terrarium} from '../styles/dem-repair.mjs';
const root=new URL('../styles/',import.meta.url),out=new URL('../evidence/terrain-repair/',import.meta.url);
await mkdir(out,{recursive:true});
const terrain=(x,y,faulty)=>faulty&&x===40&&y===40?-14840:faulty&&x===87?-738:100+x;
const png=[false,true].map(f=>terrariumFixturePng((x,y)=>terrain(x,y,f)));
const expected=(faulty,z)=>{
 const rgba=new Uint8ClampedArray(256*256*4);
 for(let y=0;y<256;y++)for(let x=0;x<256;x++)rgba.set([...encodeTerrarium(terrain(x,y,faulty)),255],4*(y*256+x));
 const changed=repairPixels(rgba,256,z,128,128,null);
 assert.equal(changed,faulty&&z===8?257:0,'fixture expected repair count');
 return Array.from({length:256*256},(_,i)=>terrarium(...rgba.slice(i*4,i*4+3)));
};
const requests=[];
const server=createServer(async(req,res)=>{
 const {pathname}=new URL(req.url,'http://localhost');
 try{
  if(pathname==='/'){res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><script src="vendor/maplibre-contour.js"></script>');return;}
  if(pathname==='/vendor/maplibre-contour.js'||pathname==='/vendor/dem-worker.js'){
   res.writeHead(200,{'content-type':'text/javascript'}).end(await readFile(new URL('.'+pathname,root)));return;
  }
  const match=/^\/dem\/(sound|faulty)\/(3|8)\/\d+\/\d+\.png$/.exec(pathname);
  if(match){requests.push(pathname);res.writeHead(200,{'content-type':'image/png'}).end(png[match[1]==='faulty'?1:0]);return;}
  res.writeHead(404).end();
 }catch(e){res.writeHead(500).end(String(e))}
}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
let browser;
try{
 browser=await launchBrowser({engine:process.env.ENGINE??'chromium',executablePath:process.env.BROWSER_PATH});
 const context=await browser.newContext(),page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const result=await page.evaluate(async()=>{
  mlcontour.workerUrl=new URL('vendor/dem-worker.js',location.href).href;
  const results=[];
  for(const faulty of [false,true]) for(const z of [3,8]){
   const key=faulty?'faulty':'sound';
   const manager=new mlcontour.DemSource({url:location.origin+'/dem/'+key+'/{z}/{x}/{y}.png',encoding:'terrarium',maxzoom:15,worker:true,cacheSize:10,id:key+z,timeoutMs:20000});
   await manager.manager.loaded;
   const coord=z===3?4:128;const tile=await manager.getDemTile(z,coord,coord);
   // Check the shared raster, not just the final contour numeric decoder.
   const url=manager.sharedDemProtocolUrl.replace('{z}',z).replace('{x}',coord).replace('{y}',coord);
   const response=await manager.sharedDemProtocol({url,type:'arrayBuffer'},new AbortController());
   const bitmap=await createImageBitmap(new Blob([response.data],{type:'image/png'}),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
   const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
   const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0);bitmap.close();
   const rgba=ctx.getImageData(0,0,256,256).data;
   const raster=Array.from({length:65536},(_,i)=>rgba[4*i]*256+rgba[4*i+1]+rgba[4*i+2]/256-32768);
   results.push({faulty,z,width:tile.width,height:tile.height,parsed:Array.from(tile.data),raster});
  }
  return results;
 });
 const summary=[];
 for(const v of result){
  const e=expected(v.faulty,v.z);
  const mismatches=(arr)=>arr.reduce((n,h,i)=>n+(h!==e[i]),0);
  const hash=(arr)=>createHash('sha256').update(Buffer.from(new Float32Array(arr).buffer)).digest('hex');
  summary.push({faulty:v.faulty,z:v.z,width:v.width,height:v.height,parsedDifferences:mismatches(v.parsed),rasterDifferences:mismatches(v.raster),expectedSha:hash(e),parsedSha:hash(v.parsed),rasterSha:hash(v.raster),parsedPit:v.parsed[40*256+40],parsedGroove:v.parsed[100*256+87],expectedPit:e[40*256+40],expectedGroove:e[100*256+87]});
 }
 await context.close();
 await writeFile(new URL('summary.json',out),JSON.stringify({summary,requests,errors},null,2)+'\n');console.log(JSON.stringify({summary,requests,errors}));
 for(const v of summary) {assert.equal(v.width,256);assert.equal(v.height,256);assert.equal(v.parsedDifferences,0,'numerical terrain repair '+JSON.stringify(v));assert.equal(v.rasterDifferences,0,'shared raster terrain repair '+JSON.stringify(v));}
 assert.equal(errors.length,0);assert.equal(requests.length,4,'no repeated transport');
}finally{try{await browser?.close()}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}}
