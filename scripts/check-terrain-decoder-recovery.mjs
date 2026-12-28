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
const root=new URL('../styles/',import.meta.url),out=new URL('../evidence/',import.meta.url);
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
const baseline=false;const direct=true;
const cases=process.env.CASES?.split(',')??['new-canvas-off','new-canvas-fail'];
assert.ok(cases.length>0&&cases.every(x=>/^new-(canvas|webgl)-(off|fail)$/.test(x)));
const records={}; const states={};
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
  else if(path==='/map-model.mjs'&&direct){let original=await readFile(new URL('.'+path,root),'utf8'),needle='https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';assert.equal(original.split(needle).length,2);result=original.replace(needle,base+'dem/{z}/{x}/{y}.png')}


  else if(path.startsWith('/data/')){result=JSON.stringify({tiles:[],features:[],countries:{}});type='application/json'}
  else result=await readFile(new URL('.'+path,root));
  if(path==='/vendor/maplibre-contour.js'){
   s.scripts++;
   if(s.scripts===1&&!baseline){await s.held;if(mode.endsWith('fail')){status=503;result='temporarily unavailable';}}
  }
  rec.response=Math.round(performance.now()-s.start);rec.status=status;res.writeHead(status,{'content-type':type||'application/octet-stream','cache-control':status===200?'public,max-age=120':'no-store'}).end(result);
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
  const demRequests=[],errors=[],consoleErrors=[],warnings=[],failedRequests=[],workers=[];s.demRequests=demRequests;
  try{
   await installEmptyMapProviders(context,base,{firstParty:'network'});
   await context.addInitScript(()=>{
    const probe=window.__atlasReliefProbe={scripts:[],worker:[]};
    const push=(list,data)=>{if(list.length<1000)list.push({...data,t:Math.round(performance.now())});};
    const append=Element.prototype.append;
    Element.prototype.append=function(...nodes){for(const node of nodes){
      if(node?.tagName==='SCRIPT'||node?.tagName==='LINK'){
       const url=node.src||node.href||'';if(url.includes('/vendor/maplibre-contour.js')){push(probe.scripts,{kind:'append',tag:node.tagName,url});node.addEventListener('load',()=>push(probe.scripts,{kind:'load',tag:node.tagName,url}));node.addEventListener('error',()=>push(probe.scripts,{kind:'error',tag:node.tagName,url}));}
      }
    }return append.apply(this,nodes)};
    const seen=new WeakSet(),post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(message,...rest){
      if(!seen.has(this)){seen.add(this);this.addEventListener('message',e=>{const m=e.data||{};push(probe.worker,{direction:'in',id:m.id,type:m.type,name:m.name,error:typeof m.error==='string'?m.error.slice(0,300):null,bytes:m.response?.arrayBuffer?.byteLength??m.response?.data?.byteLength??null});});this.addEventListener('error',e=>push(probe.worker,{direction:'error',error:String(e.message).slice(0,300)}));}
      const m=message||{};push(probe.worker,{direction:'out',id:m.id,type:m.type,name:m.name});return post.call(this,message,...rest);
    };
   });
   await context.route('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**',route=>{
    demRequests.push({url:route.request().url(),at:Math.round(performance.now()-s.start)});return route.fulfill({headers:{'access-control-allow-origin':'*'},contentType:'image/png',body:dem});
   });
   if(mode.includes('canvas'))await context.addInitScript(()=>localStorage.setItem('atlas_disable_webgl','1'));
   const page=await context.newPage();page.on('pageerror',e=>errors.push({message:e.message,stack:e.stack}));page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());if(m.type()==='warning')warnings.push(m.text())});page.on('requestfailed',r=>failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('worker',w=>workers.push(w.url()));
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
   if(mode.endsWith('off')&&mode.startsWith('new'))await delay(500);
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
   const inspect=async()=>page.evaluate(async()=>{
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

  return {direct,contourGlobal:Boolean(window.mlcontour),capabilities,rendererStatus:document.getElementById('map-status')?.textContent,probe:window.__atlasReliefProbe};
});
   let after;
   if(mode.endsWith('off')){
     const frame=await capture();assert.ok(frame,'disabled backing pixels');await writeFile(new URL(mode+'-disabled.png',out),frame);
     const disabled=await paint(page,frame);const beforeEnable={paint:disabled,scriptRequests:s.scripts,demRequests:demRequests.length};
     assert.equal(disabled.contour,0,mode);
     await page.locator('#settings-open').click();await page.locator('#relief').check();
     after=await finish(45000);
     results[mode]={before,beforeEnable,after,scriptRequests:s.scripts,demRequests:demRequests.length,uniqueDem:new Set(demRequests.map(r=>r.url)).size,errors,consoleErrors:consoleErrors.slice(-12),warnings:warnings.slice(-30),failedRequests:failedRequests.slice(-30),workers,diagnostic:await inspect()};
     console.log(mode,JSON.stringify(results[mode]));await writeFile(new URL('native-relief-results.json',out),JSON.stringify(results,null,2));
     await writeFile(new URL(mode+'-request-log.json',out),JSON.stringify({requests:records[mode],demRequests},null,2));continue;
   }
   after=await finish(45000);
   const beforeInteraction={paint:after,scriptRequests:s.scripts,demRequests:demRequests.length};
   let toggled=false;
   
   results[mode]={before,after,beforeInteraction,toggled,scriptRequests:s.scripts,demRequests:demRequests.length,uniqueDem:new Set(demRequests.map(r=>r.url)).size,errors,consoleErrors:consoleErrors.slice(-12),warnings:warnings.slice(-30),failedRequests:failedRequests.slice(-30),workers,diagnostic:await inspect()};
   console.log(mode,JSON.stringify(results[mode]));await writeFile(new URL('native-relief-results.json',out),JSON.stringify(results,null,2));
   await writeFile(new URL(mode+'-request-log.json',out),JSON.stringify({requests:records[mode],demRequests},null,2));
  }finally{release();await context.close();if(results[mode]){console.log(mode+' final page errors',JSON.stringify(errors));await writeFile(new URL('native-relief-results.json',out),JSON.stringify(results,null,2));}}
 }
 // Diagnostic only: log exact observed result; failing original qualification is not converted to green.
 for(const [mode,v] of Object.entries(results)){
  assert.ok(v.after?.rail>100,mode+' actual rail paint needed');assert.ok(v.after?.contour>150,mode+' actual contour paint needed');assert.equal(v.errors.length,0,mode);
  assert.deepEqual(v.diagnostic.capabilities.numeric,{width:256,height:256,length:65536,differences:0,maxDelta:0},mode+' true decoded terrain values');
  if(!baseline){assert.ok(v.before.paint?.rail>100,mode+' primary paint before relief');assert.equal(v.before.demRequests,0,mode);assert.equal(v.before.contourResponse,0,mode);if(mode.endsWith('fail'))assert.equal(v.scriptRequests,2,mode);else assert.equal(v.beforeEnable.scriptRequests,0,mode);}
 }
}finally{try{await browser?.close()}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}}
