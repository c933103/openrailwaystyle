import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {extname} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {terrariumFixturePng} from './bathymetry-browser-fixture.mjs';
import vtpbf from 'vt-pbf';
import {createHash} from 'node:crypto';
import {encodeTerrarium,terrarium,repairPixels,witnessTiles,repairFromWitness} from '../styles/dem-repair.mjs';
const root=new URL('../styles/',import.meta.url),out=new URL('../evidence/terrain-byte-backed-workload/',import.meta.url);
const routing=process.env.ROUTING??'all';assert.ok(['all','external-only','external-abort','external-tagged','clean-csp'].includes(routing));
const blobInput=process.env.BLOB_INPUT??'response';assert.ok(['response','byte-backed'].includes(blobInput));
const html=await readFile(new URL('index.html',root),'utf8');
await mkdir(out,{recursive:true});
const originalStyle=JSON.parse(await readFile(new URL('world.style.json',root),'utf8'));
const mask=new Set(['infrastructure-tracks','terrain-contours','terrain-contour-labels']);
const style={...originalStyle,layers:[
  {id:'fixture-bg',type:'background',paint:{'background-color':'#ffffff'}},
  ...originalStyle.layers.map(l=>mask.has(l.id)?l:{...l,metadata:{...l.metadata,'atlas:semantics-version':1,'atlas:views':['fixture-off']}})
]};
const rail=vtpbf.fromGeojsonVt({railway_line_high:{features:[{id:901,type:2,tags:{id:'901',feature:'rail',usage:'main',state:'present'},geometry:[[[0,2048],[4096,2048]]]}]}},{version:2});
const dem=terrariumFixturePng(x=>-1200+Math.min(x,256-x)*23);
const cases=process.env.CASES?.split(',')??['new-canvas-off','new-canvas-fail'];
assert.ok(cases.length>0&&cases.every(x=>/^new-(canvas|webgl)-(off|fail)$/.test(x)));
const records={}; const states={};
const diagnosticWorkerPrefix=`
;(() => {
 const native=self.createImageBitmap.bind(self),nativeBlob=Response.prototype.blob;
 const origins=new WeakMap();let counter=0;const seen=new Set();
 // For candidate only, take the wire bytes directly, then construct an ordinary
 // byte-backed Blob. Bind the same provenance record used by the old path.
 self.__atlasByteBacked=async function(response){
   const wire=await response.arrayBuffer();
   const blob=new Blob([wire],{type:response.headers.get('content-type')||''});
   origins.set(blob,{url:response.url,status:response.status,serverHash:response.headers.get('x-atlas-fixture-sha256'),serverLength:response.headers.get('content-length'),input:'byte-backed',wireLength:wire.byteLength});
   return blob;
 };

 Response.prototype.blob=async function(...args){const result=await nativeBlob.apply(this,args);origins.set(result,{url:this.url,status:this.status,serverHash:this.headers.get('x-atlas-fixture-sha256'),serverLength:this.headers.get('content-length')});return result};
 const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
 const readerBytes=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsArrayBuffer(blob)});
 self.createImageBitmap=function(blob,...args){
   const id=++counter,started=performance.now(),kind=args.length?'explicit':'default',size=blob.size,type=blob.type,origin=origins.get(blob)??null;
   let original;
   try{original=native(blob,...args)}catch(error){self.postMessage({type:'atlas-diagnostic',detail:{id,kind,size,mime:type,ms:performance.now()-started,error:String(error),origin}});throw error}
   original.then(bitmap=>record(null,bitmap),error=>record(error,null));
   async function record(error,bitmap){
     const detail={id,kind,size,mime:type,started,elapsed:performance.now()-started,error:error?String(error):null,width:bitmap?.width??null,height:bitmap?.height??null,origin,methods:{}};
     // All reads happen after original decode settles, including failed decode.
     const methods={'blob-arraybuffer':()=>blob.arrayBuffer(),'filereader':()=>readerBytes(blob),'response-arraybuffer':()=>new Response(blob).arrayBuffer()};
     await Promise.all(Object.entries(methods).map(async ([name,get])=>{try{
       const raw=await get(),digest=hex(await crypto.subtle.digest('SHA-256',raw));
       const key=name+':'+digest;
       const capture=!seen.has(key);seen.add(key);
       detail.methods[name]={sha256:digest,length:raw.byteLength,bytes:capture?Array.from(new Uint8Array(raw)):null};
     }catch(e){detail.methods[name]={error:String(e)}}}));
     detail.sha256=detail.methods['blob-arraybuffer']?.sha256??detail.methods.filereader?.sha256??null;
     self.postMessage({type:'atlas-diagnostic',detail});
   }
   return original;
 };
})();
`;

const types={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
 try{
  const [,mode,path]=new URL(req.url,'http://localhost').pathname.match(/^\/(old-webgl-held|new-webgl-held|old-canvas-held|new-canvas-held|new-webgl-fail|new-canvas-fail|old-webgl-off|new-webgl-off|old-canvas-off|new-canvas-off)(\/.*)$/)||[];
  assert.ok(path&&!path.includes('..')); const s=states[mode];
  const rec={path,request:Math.round(performance.now()-s.start)};records[mode].push(rec);
  const base='http://127.0.0.1:'+server.address().port+'/'+mode+'/';
  let result,type=types[extname(path)],status=200;
  if(path==='/'){result=html;type='text/html'}
  else if(path==='/world.style.json'){
   const data=structuredClone(style);for(const x of Object.values(data.sources))if(x.url?.includes('railway_line_high'))x.url=base+'rail.json';
   data.sources.stationMajor.data={type:'FeatureCollection',features:[]};result=JSON.stringify(data);
  } else if(path==='/rail.json')result=JSON.stringify({tilejson:'3.0.0',minzoom:7,maxzoom:16,tiles:[base+'rail/{z}/{x}/{y}.pbf']});
  else if(path.startsWith('/rail/')){result=rail;type='application/x-protobuf'}
  else if(path.startsWith('/dem/')){s.demRequests.push({url:base+path.slice(1),at:Math.round(performance.now()-s.start)});result=dem;type='image/png'}
  else if(path==='/map-model.mjs'){let original=await readFile(new URL('.'+path,root),'utf8'),needle='https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';assert.equal(original.split(needle).length,2);result=original.replace(needle,base+'dem/{z}/{x}/{y}.png')}


  else if(path.startsWith('/data/')){result=JSON.stringify({tiles:[],features:[],countries:{}});type='application/json'}
  else result=await readFile(new URL('.'+path,root));
  if(path==='/vendor/dem-worker.js'){
    let source=result.toString('utf8');
    // Only the actual Atlas terrainBlob transport site changes; the third-party
    // LocalDemManager default fetch function and existing deadlines stay intact.
    if(blobInput==='byte-backed'){
      const needle='let i=await r.blob();if(e.aborted)throw Z();return{blob:i,response:r}}';
      assert.equal(source.split(needle).length,2,'exact packaged terrainBlob boundary');
      source=source.replace(needle,'let i=await self.__atlasByteBacked(r);if(e.aborted)throw Z();return{blob:i,response:r}}');
    }
    if(process.env.PROBE!=='off'||blobInput==='byte-backed')source=diagnosticWorkerPrefix+source;
    result=source;
  }
  if(path==='/vendor/maplibre-contour.js'){
   s.scripts++;
   if(s.scripts===1){await s.held;if(mode.endsWith('fail')){status=503;result='temporarily unavailable';}}
  }
  rec.response=Math.round(performance.now()-s.start);rec.status=status;const body=Buffer.from(result); const headers={'content-type':type||'application/octet-stream','cache-control':status===200?'public,max-age=120':'no-store'};if(['external-abort','clean-csp'].includes(routing))headers['content-security-policy']="default-src 'self' data: blob:; connect-src 'self'; img-src 'self' data: blob:; worker-src 'self' blob:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:;";if(path.startsWith('/dem/')){rec.sha256=createHash('sha256').update(body).digest('hex');rec.bytes=body.length;headers['x-atlas-fixture-sha256']=rec.sha256;headers['content-length']=body.length;}res.writeHead(status,headers).end(body);
 }catch(e){res.writeHead(404).end();}
}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
async function paint(page,buf){
 const stats=await page.evaluate(async raw=>{
  const bytes=Uint8Array.from(atob(raw),v=>v.charCodeAt(0));
  const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
  const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
  const context=canvas.getContext('2d');context.drawImage(bitmap,0,0);bitmap.close();
  const {width,height}=canvas;const data=context.getImageData(0,0,width,height).data;
  let rail=0,contour=0;
  for(let y=20;y<height-80;y++)for(let x=350;x<width-90;x++){
   const i=(y*width+x)*4,[r,g,b]=data.subarray(i,i+3);
   if(b>g+22&&g>r+13&&b-r>55)rail++;
   if(r>g+6&&g>b+9&&r-b>17)contour++;
  }return {rail,contour,width,height};
 },buf.toString('base64'));
 return {...stats,sha256:createHash('sha256').update(buf).digest('hex')};
}
let browser;
const results={};
try{
 browser=await launchBrowser({engine:process.env.ENGINE??'chromium',executablePath:process.env.BROWSER_PATH});
 for(const mode of cases){
  records[mode]=[];let release;const s=states[mode]={held:new Promise(r=>release=r),scripts:0,start:performance.now()};
  const base='http://127.0.0.1:'+server.address().port+'/'+mode+'/';
  const context=await browser.newContext({viewport:{width:800,height:620}});
  const externalResponses=[];s.externalResponses=externalResponses;
  context.on('response',r=>{if(!r.url().startsWith(base)&&!r.url().startsWith('data:')&&!r.url().startsWith('blob:'))externalResponses.push({url:r.url(),status:r.status()});});

  const demRequests=[],errors=[],consoleErrors=[],warnings=[],failedRequests=[],workers=[];s.demRequests=demRequests;let page;
  try{
   // Only change the browser test-routing boundary, never the renderer or worker.
   if(['external-only','external-tagged'].includes(routing)){const realRoute=context.route.bind(context);context.route=(url,handler,...rest)=>{assert.equal(url,'**/*');return realRoute(u=>!u.href.startsWith(base),routing==='external-tagged'?route=>handler({request:()=>route.request(),continue:opts=>route.continue(opts),fulfill:opts=>route.fulfill(opts.json?.tilejson==='3.0.0'?{...opts,json:{...opts.json,atlasFixtureWireMarker:'atlas-test-only-external-tag-0740'}}:opts)}):handler,...rest)}}
   if(routing==='external-abort'){await context.route(u=>!u.href.startsWith(base),r=>r.abort('blockedbyclient'));}else if(routing!=='clean-csp')await installEmptyMapProviders(context,base,{firstParty:'network'});
   await context.addInitScript(()=>{
    const probe=window.__atlasReliefProbe={scripts:[],worker:[],bitmaps:[]};
    const push=(list,data)=>{if(list.length<1000)list.push({...data,t:Math.round(performance.now())});};
    const append=Element.prototype.append;
    Element.prototype.append=function(...nodes){for(const node of nodes){
      if(node?.tagName==='SCRIPT'||node?.tagName==='LINK'){
       const url=node.src||node.href||'';if(url.includes('/vendor/maplibre-contour.js')){push(probe.scripts,{kind:'append',tag:node.tagName,url});node.addEventListener('load',()=>push(probe.scripts,{kind:'load',tag:node.tagName,url}));node.addEventListener('error',()=>push(probe.scripts,{kind:'error',tag:node.tagName,url}));}
      }
    }return append.apply(this,nodes)};
    const seen=new WeakSet(),post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(message,...rest){
      if(!seen.has(this)){seen.add(this);this.addEventListener('message',e=>{const m=e.data||{};if(m.type==='atlas-diagnostic'){push(probe.bitmaps,m.detail);return}push(probe.worker,{direction:'in',id:m.id,type:m.type,name:m.name,error:typeof m.error==='string'?m.error.slice(0,300):null,bytes:m.response?.arrayBuffer?.byteLength??m.response?.data?.byteLength??null});});this.addEventListener('error',e=>push(probe.worker,{direction:'error',error:String(e.message).slice(0,300)}));}
      const m=message||{};push(probe.worker,{direction:'out',id:m.id,type:m.type,name:m.name});return post.call(this,message,...rest);
    };
   });
   if(mode.includes('canvas'))await context.addInitScript(()=>localStorage.setItem('atlas_disable_webgl','1'));
   page=await context.newPage();const externalRequests=[];page.on('request',r=>{if(!r.url().startsWith(base)&&!r.url().startsWith('data:')&&!r.url().startsWith('blob:'))externalRequests.push(r.url())});s.externalRequests=externalRequests;page.on('pageerror',e=>errors.push({message:e.message,stack:e.stack}));page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());if(m.type()==='warning')warnings.push(m.text())});page.on('requestfailed',r=>failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('worker',w=>workers.push(w.url()));
   const select=mode.includes('canvas')?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas';
   const canvas=page.locator(select);
   const alternate=page.locator(mode.includes('canvas')?'canvas.maplibregl-canvas':'canvas.atlas-flat-preview');
   await page.goto(base+'?relief='+(mode.endsWith('off')?'0':'1')+'&inactive=0&names=0&labels=1&stations=0&trackCounts=0&transport=0#11/0.12/0.12',{waitUntil:'commit'});
   // In Canvas, read the rendered backing pixels directly instead of
   // Playwright's screenshot path, which may wait for document resources.
   // Still retain a real PNG of every captured before/after frame.
   const capture=async()=>{
     if(!mode.includes('canvas'))return canvas.screenshot({timeout:8000}).catch(()=>null);
     const url=await page.evaluate(()=>{
       const c=document.querySelector('canvas.atlas-flat-preview');
       return c&&c.width&&c.height?c.toDataURL('image/png'):null;
     }).catch(()=>null);
     return url&&url.startsWith('data:image/png;base64,')?Buffer.from(url.slice(22),'base64'):null;
   };
   let pre=null;
   const until=Date.now()+6500;
   while(Date.now()<until){
    if(await canvas.isVisible().catch(()=>false)){
     const buf=await capture();
     if(buf&&(pre=await paint(page,buf)).rail>100){await writeFile(new URL(mode+'-held.png',out),buf);break;}
    }
    await delay(150);
   }
   if(mode.endsWith('off'))await delay(500);
   const before={scriptRequests:s.scripts,mounted:await canvas.count(),paint:pre,railResponses:records[mode].filter(x=>x.path.startsWith('/rail/')&&x.status===200).length,demRequests:demRequests.length,contourResponse:records[mode].filter(x=>x.path==='/vendor/maplibre-contour.js'&&x.status!==undefined).length};
   release();
   await canvas.waitFor({timeout:20000});assert.equal(await alternate.count(),0);
   const finish=async(t=45000)=>{
    let last=null,previous=null,stable=0,lastBuf=null;const end=Date.now()+t;
    while(Date.now()<end){
     const buf=await capture();
     if(buf){lastBuf=buf;last=await paint(page,buf);const key=last.rail+':'+last.contour;stable=key===previous?stable+1:0;previous=key;if(last.rail>100 && last.contour>150&&stable>=2){await writeFile(new URL(mode+'-recovered.png',out),buf);return last;}}
     await delay(200);
    }
    if(lastBuf)await writeFile(new URL(mode+'-last.png',out),lastBuf);return last;
   };
   const inspect=async()=>page.evaluate(async coords=>{
  const c=document.querySelector('canvas.atlas-flat-preview'),ctx=c?.getContext('2d');let direct=null;
  if(ctx){const {width,height}=c,data=ctx.getImageData(0,0,width,height).data;let rail=0,contour=0;const rgb={};for(let y=20;y<height-80;y++)for(let x=350;x<width-90;x++){
    const i=(y*width+x)*4,[r,g,b]=data.subarray(i,i+3);
    if(b>g+22&&g>r+13&&b-r>55)rail++;if(r>g+6&&g>b+9&&r-b>17)contour++;
    const k=[r,g,b].join(',');rgb[k]=(rgb[k]??0)+1;
  }direct={rail,contour,width,height,topColors:Object.entries(rgb).sort((a,b)=>b[1]-a[1]).slice(0,20)};}
  // Independently exercise the exact packaged worker through its actual
  // public DemSource API on z3 (below optional tile repair). All 65,536
  // values must equal the original mathematical PNG fixture.
  const source=new window.mlcontour.DemSource({url:new URL('dem/{z}/{x}/{y}.png',location.href).href.replaceAll('%7B','{').replaceAll('%7D','}'),encoding:'terrarium',maxzoom:15,worker:true,id:'atlas-decoder-numeric',timeoutMs:20000});
  await source.manager.loaded;
  const tile=await source.getDemTile(3,4,4);
  let differences=0, maxDelta=0;
  for(let i=0;i<tile.data.length;i++){
    const x=i%256,expected=-1200+Math.min(x,256-x)*23,delta=Math.abs(tile.data[i]-expected);
    if(delta!==0)differences++;maxDelta=Math.max(delta,maxDelta);
  }
  const capabilities={numeric:{width:tile.width,height:tile.height,length:tile.data.length,differences,maxDelta}};
  const beforeDirect=structuredClone(window.__atlasReliefProbe);
  const directResults=[];
  for(const worker of [true,false]){
   const dm=new window.mlcontour.DemSource({url:new URL('dem/'+(worker?'direct-worker':'direct-main')+'/{z}/{x}/{y}.png',location.href).href.replaceAll('%7B','{').replaceAll('%7D','}'),encoding:'terrarium',maxzoom:15,worker,id:'atlas-direct-'+worker,cacheSize:100,timeoutMs:20000});
   await dm.manager.loaded;const started=performance.now();
   const rows=await Promise.all(coords.map(async ([z,x,y])=>{
    try{const v=await dm.getDemTile(z,x,y);let mismatches=0;
     for(let i=0;i<v.data.length;i++){const xx=i%256;if(v.data[i]!==-1200+Math.min(xx,256-xx)*23)mismatches++}
     const url=dm.sharedDemProtocolUrl.replace('{z}',z).replace('{x}',x).replace('{y}',y);
     const raster=await dm.sharedDemProtocol({url,type:'arrayBuffer'},new AbortController());
     const bmp=await createImageBitmap(new Blob([raster.data],{type:'image/png'}),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
     const c=document.createElement('canvas');c.width=bmp.width;c.height=bmp.height;const ctx=c.getContext('2d');ctx.drawImage(bmp,0,0);bmp.close();
     const rgba=ctx.getImageData(0,0,c.width,c.height).data;let sharedMismatches=0;
     for(let i=0;i<v.data.length;i++)if(v.data[i]!==rgba[4*i]*256+rgba[4*i+1]+rgba[4*i+2]/256-32768)sharedMismatches++;
     const parsedSha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Float32Array(v.data).buffer)),x=>x.toString(16).padStart(2,'0')).join('');
     return{z,x,y,width:v.width,height:v.height,length:v.data.length,mismatches,sharedMismatches,parsedSha};
    }catch(error){return{z,x,y,error:String(error)}}}));
   directResults.push({worker,elapsedMs:performance.now()-started,rows});
  }
  await new Promise(r=>setTimeout(r,500));
  const wireResults=[];for(const mode of ['response-arraybuffer','response-blob-arraybuffer','response-blob-filereader']){try{
    const res=await fetch(new URL('dem/postcontrol/'+mode+'/3/4/4.png',location.href));const head={hash:res.headers.get('x-atlas-fixture-sha256'),length:res.headers.get('content-length')};
    let bytes;if(mode==='response-arraybuffer')bytes=await res.arrayBuffer();else{const b=await res.blob();bytes=mode==='response-blob-arraybuffer'?await b.arrayBuffer():await new Promise((resolve,reject)=>{const fr=new FileReader();fr.onload=()=>resolve(fr.result);fr.onerror=reject;fr.readAsArrayBuffer(b)})}
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    wireResults.push({mode,head,sha256,length:bytes.byteLength,bytes:Array.from(new Uint8Array(bytes))});
  }catch(e){wireResults.push({mode,error:String(e)})}}
  return {wireResults,direct,contourGlobal:Boolean(window.mlcontour),capabilities,rendererStatus:document.getElementById('map-status')?.textContent,beforeDirect,directResults,probe:window.__atlasReliefProbe};
},Array.from(new Map(demRequests.map(r=>{const a=r.url.match(/\/(\d+)\/(\d+)\/(\d+)\.png$/);return a?[a.slice(1).join('/'),a.slice(1).map(Number)]:['',null]})).values()).filter(a=>a&&a[0]===11).slice(0,36));
   let after;
   if(mode.endsWith('off')){
     const frame=await capture();assert.ok(frame,'disabled backing pixels');await writeFile(new URL(mode+'-disabled.png',out),frame);
     const disabled=await paint(page,frame);const beforeEnable={paint:disabled,scriptRequests:s.scripts,demRequests:demRequests.length};
     assert.equal(disabled.contour,0,mode);
     await page.locator('#settings-open').click();await page.locator('#relief').check();
     after=await finish(45000);
     results[mode]={before,beforeEnable,after,scriptRequests:s.scripts,demRequests:demRequests.length,uniqueDem:new Set(demRequests.map(r=>r.url)).size,errors,consoleErrors:consoleErrors.slice(-12),warnings:warnings.slice(-30),failedRequests:failedRequests.slice(-30),workers,diagnostic:await inspect()};
     console.log(mode,JSON.stringify({paint:results[mode].after,bitmaps:results[mode].diagnostic.probe.bitmaps.length}));await writeFile(new URL('native-relief-results.json',out),JSON.stringify(results,null,2));
     await writeFile(new URL(mode+'-request-log.json',out),JSON.stringify({requests:records[mode],demRequests},null,2));continue;
   }
   after=await finish(45000);
   const beforeInteraction={paint:after,scriptRequests:s.scripts,demRequests:demRequests.length};
   results[mode]={before,after,beforeInteraction,scriptRequests:s.scripts,demRequests:demRequests.length,uniqueDem:new Set(demRequests.map(r=>r.url)).size,errors,consoleErrors:consoleErrors.slice(-12),warnings:warnings.slice(-30),failedRequests:failedRequests.slice(-30),workers,diagnostic:await inspect()};
   console.log(mode,JSON.stringify({paint:results[mode].after,bitmaps:results[mode].diagnostic.probe.bitmaps.length}));await writeFile(new URL('native-relief-results.json',out),JSON.stringify(results,null,2));
   await writeFile(new URL(mode+'-request-log.json',out),JSON.stringify({requests:records[mode],demRequests},null,2));
  }finally{release();try{
   if(results[mode]) {
     const workersNow=page.workers().filter(w=>w.url().includes('/vendor/dem-worker.js'));
     assert.ok(workersNow.length>0,mode+' worker must exist');
     results[mode].diagnostic.workerDirectWire=await Promise.all(workersNow.map(w=>w.evaluate(async base=>{
       const rows=[];for(const method of ['response-arraybuffer','response-blob-arraybuffer','response-blob-filereader']){try{
         const res=await fetch(new URL('dem/workerpostcontrol/'+method+'/3/4/4.png',base));const header=res.headers.get('x-atlas-fixture-sha256');
         let raw;if(method==='response-arraybuffer')raw=await res.arrayBuffer();else{const b=await res.blob();raw=method==='response-blob-arraybuffer'?await b.arrayBuffer():await new Promise((resolve,reject)=>{const fr=new FileReader();fr.onload=()=>resolve(fr.result);fr.onerror=reject;fr.readAsArrayBuffer(b)})}
         const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),v=>v.toString(16).padStart(2,'0')).join('');
         rows.push({method,header,sha256,length:raw.byteLength,bytes:Array.from(new Uint8Array(raw))});
       }catch(error){rows.push({method,error:String(error)})}}return rows
     },base)));
   }
}catch(error){if(results[mode])results[mode].diagnostic.workerDirectWireError=String(error);}
await context.close();if(results[mode]){console.log(mode+' final page errors',JSON.stringify(errors));await writeFile(new URL('native-relief-results.json',out),JSON.stringify(results,null,2));}}
 }
 // All engines must prove actual railway paint before the optional library,
 // contour recovery, zero uncaught errors and all numeric elevation values.
 for(const [mode,v] of Object.entries(results)){
  const expectedWire=createHash('sha256').update(dem).digest('hex');v.routing=routing;v.blobInput=blobInput;v.externalRequests=states[mode].externalRequests;v.externalResponses=states[mode].externalResponses;if(routing==='clean-csp')assert.equal(v.externalResponses.length,0,mode+' no external response; no network routing installed');v.serverDemHash=expectedWire;v.serverDemBodyBytes=dem.length;
  v.wireEvidence={captured:[],rawMismatches:[],derived:[],serverRequests:records[mode].filter(r=>r.path.startsWith('/dem/'))};
  const vals=v.diagnostic.probe.bitmaps;for(const b of vals){for(const [method,m] of Object.entries(b.methods??{})){if(m.error)continue;if(m.bytes){const bytes=Buffer.from(m.bytes),nodeHash=createHash('sha256').update(bytes).digest('hex');m.nodeHash=nodeHash;v.wireEvidence.captured.push({id:b.id,method,workerHash:m.sha256,nodeHash,length:bytes.length,prefix:bytes.subarray(0,24).toString('hex'),expected:expectedWire,origin:b.origin});assert.equal(nodeHash,m.sha256,mode+' independent Node hash');}if(b.origin&&m.sha256!==expectedWire)v.wireEvidence.rawMismatches.push({id:b.id,method,sha256:m.sha256,origin:b.origin,error:b.error});if(!b.origin&&m.sha256!==expectedWire)v.wireEvidence.derived.push({id:b.id,method,sha256:m.sha256,error:b.error});}}
  for(const w of [...v.diagnostic.wireResults,...(v.diagnostic.workerDirectWire??[]).flat()]){if(w.bytes){w.nodeHash=createHash('sha256').update(Buffer.from(w.bytes)).digest('hex');assert.equal(w.sha256,w.nodeHash);}}
  assert.ok(v.diagnostic.workerDirectWire?.length>0,mode+' actual worker direct wire required: '+v.diagnostic.workerDirectWireError);
  assert.ok(v.wireEvidence.serverRequests.length>0&&v.wireEvidence.serverRequests.every(r=>r.sha256===expectedWire&&r.bytes===dem.length));
  assert.ok(vals.some(b=>b.origin?.serverHash===expectedWire),mode+' origin chain missing');
  assert.ok(v.wireEvidence.captured.some(b=>b.origin?.serverHash===expectedWire),mode+' independent bytes missing');
  if(blobInput==='byte-backed'){
    const raw=vals.filter(b=>b.origin?.input==='byte-backed');
    assert.ok(raw.length>0&&raw.every(b=>b.origin.serverHash===expectedWire&&b.origin.wireLength===dem.length),mode+' qualified byte-backed origins');
    assert.ok(raw.every(b=>!b.error && Object.values(b.methods).every(m=>m.sha256===expectedWire && m.length===dem.length)),mode+' byte-backed native bitmaps and exact raw reads');
    assert.equal(v.wireEvidence.rawMismatches.length,0,mode+' no raw wire mismatch');
  }
  assert.ok(v.after?.rail>100,mode+' actual rail paint needed');assert.ok(v.after?.contour>150,mode+' actual contour paint needed');assert.equal(v.errors.length,0,mode);
  assert.deepEqual(v.diagnostic.capabilities.numeric,{width:256,height:256,length:65536,differences:0,maxDelta:0},mode+' true decoded terrain values');
  assert.ok(v.diagnostic.directResults.length===2&&v.diagnostic.directResults.every(d=>d.rows.length>0&&d.rows.every(x=>x.sharedMismatches===0&&x.length===65536)),mode+' exact shared raster and parsed z11 manager fanout');
  const raw=new Uint8ClampedArray(256*256*4);
  for(let y=0;y<256;y++)for(let x=0;x<256;x++)raw.set([...encodeTerrarium(-1200+Math.min(x,256-x)*23),255],4*(y*256+x));
  const f=rgba=>createHash('sha256').update(Buffer.from(new Float32Array(Array.from({length:65536},(_,i)=>terrarium(...rgba.slice(4*i,4*i+3)))).buffer)).digest('hex');
  const rawSha=f(raw);
  for(const result of v.diagnostic.directResults)for(const row of result.rows){
   const expected=new Set([rawSha]);for(const ref of [raw,null]){
    const copy=raw.slice();repairPixels(copy,256,row.z,row.x,row.y,ref,256);
    const witness=witnessTiles(copy,256,row.z,row.x,row.y);
    if(witness.tiles.length)repairFromWitness(copy,256,row.z,row.x,row.y,()=>({width:256,data:raw}));
    expected.add(f(copy));
   }
   row.expectedMatches=result.worker?expected.has(row.parsedSha):row.parsedSha===rawSha;
   assert.ok(row.expectedMatches,'unexpected decoded numeric state '+JSON.stringify(row));
  }
  await writeFile(new URL('native-relief-results.json',out),JSON.stringify(results,null,2));
assert.ok(v.before.paint?.rail>100,mode+' primary paint before relief');assert.equal(v.before.demRequests,0,mode);assert.equal(v.before.contourResponse,0,mode);if(mode.endsWith('fail'))assert.equal(v.scriptRequests,2,mode);else assert.equal(v.beforeEnable.scriptRequests,0,mode);
 }
}finally{try{await browser?.close()}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}}
