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
  else if(path.startsWith('/data/')){result=JSON.stringify({tiles:[],features:[],countries:{}});type='application/json'}
  else result=await readFile(new URL('.'+path,root));
  if(path==='/vendor/maplibre-contour.js'){
   s.scripts++;
   if(s.scripts===1){await s.held;if(mode.endsWith('fail')){status=503;result='temporarily unavailable';}}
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
  const demRequests=[],errors=[],consoleErrors=[];
  try{
   await installEmptyMapProviders(context,base,{firstParty:'network'});
   await context.route('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**',route=>{
    demRequests.push({url:route.request().url(),at:Math.round(performance.now()-s.start)});return route.fulfill({headers:{'access-control-allow-origin':'*'},contentType:'image/png',body:dem});
   });
   if(mode.includes('canvas'))await context.addInitScript(()=>localStorage.setItem('atlas_disable_webgl','1'));
   const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text())});
   const select=mode.includes('canvas')?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas';
   const canvas=page.locator(select);
   const alternate=page.locator(mode.includes('canvas')?'canvas.maplibregl-canvas':'canvas.atlas-flat-preview');
   await page.goto(base+'?relief='+(mode.endsWith('off')?'0':'1')+'&inactive=0&names=0&labels=1&stations=0&trackCounts=0&transport=0#11/0.12/0.12',{waitUntil:'commit'});
   let pre=null;
   const until=Date.now()+6500;
   while(Date.now()<until){
    if(await canvas.isVisible().catch(()=>false)){
     const buf=await canvas.screenshot({timeout:8000}).catch(()=>null);
     if(buf&&(pre=await paint(page,buf)).rail>100){await writeFile(new URL(mode+'-held.png',out),buf);break;}
    }
    await delay(150);
   }
   if(mode.endsWith('off')&&mode.startsWith('new'))await delay(500);
   const before={scriptRequests:s.scripts,mounted:await canvas.count(),paint:pre,railResponses:records[mode].filter(x=>x.path.startsWith('/rail/')&&x.status===200).length,demRequests:demRequests.length,contourResponse:records[mode].filter(x=>x.path==='/vendor/maplibre-contour.js'&&x.status!==undefined).length};
   release();
   await canvas.waitFor({timeout:20000});assert.equal(await alternate.count(),0);
   const finish=async(t=20000)=>{
    let last=null,previous=null,stable=0;const end=Date.now()+t;
    while(Date.now()<end){
     const buf=await canvas.screenshot({timeout:8000}).catch(()=>null);
     if(buf){last=await paint(page,buf);const key=last.rail+':'+last.contour;stable=key===previous?stable+1:0;previous=key;if(last.rail>100 && last.contour>150&&stable>=2){await writeFile(new URL(mode+'-recovered.png',out),buf);return last;}}
     await delay(200);
    }
    return last;
   };
   let after;
   if(mode.endsWith('off')){
     const frame=await canvas.screenshot();await writeFile(new URL(mode+'-disabled.png',out),frame);
     const disabled=await paint(page,frame);const beforeEnable={paint:disabled,scriptRequests:s.scripts,demRequests:demRequests.length};
     assert.equal(disabled.contour,0,mode);
     await page.locator('#settings-open').click();await page.locator('#relief').check();
     after=await finish(23000);
     results[mode]={before,beforeEnable,after,scriptRequests:s.scripts,demRequests:demRequests.length,uniqueDem:new Set(demRequests.map(r=>r.url)).size,errors,consoleErrors:consoleErrors.slice(-12)};
     console.log(mode,JSON.stringify(results[mode]));await writeFile(new URL('native-relief-results.json',out),JSON.stringify(results,null,2));
     await writeFile(new URL(mode+'-request-log.json',out),JSON.stringify({requests:records[mode],demRequests},null,2));continue;
   }
   after=await finish(mode.endsWith('fail')?9000:23000);
   const beforeInteraction={paint:after,scriptRequests:s.scripts,demRequests:demRequests.length};
   let toggled=false;
   
   results[mode]={before,after,beforeInteraction,toggled,scriptRequests:s.scripts,demRequests:demRequests.length,uniqueDem:new Set(demRequests.map(r=>r.url)).size,errors,consoleErrors:consoleErrors.slice(-12)};
   console.log(mode,JSON.stringify(results[mode]));await writeFile(new URL('native-relief-results.json',out),JSON.stringify(results,null,2));
   await writeFile(new URL(mode+'-request-log.json',out),JSON.stringify({requests:records[mode],demRequests},null,2));
  }finally{release();await context.close();}
 }
 for(const [mode,v] of Object.entries(results)){
  assert.equal(v.before.contourResponse,0,mode);assert.equal(v.before.demRequests,0,mode);
  assert.equal(v.before.paint?.rail>100||false,mode.startsWith('new'),mode);
  assert.ok(v.after?.rail>100 && v.after?.contour>150,mode+' actual paint needed');
  assert.equal(v.errors.length,0,mode);if(mode.endsWith('off')){assert.equal(v.beforeEnable.scriptRequests,mode.startsWith('new')?0:1,mode);assert.equal(v.beforeEnable.demRequests,0,mode);assert.equal(v.scriptRequests,1,mode);}if(mode.endsWith('fail')){assert.equal(v.toggled,false,mode);assert.equal(v.scriptRequests,2,mode);assert.ok(v.beforeInteraction.paint?.contour>150,mode+' stationary recovery');}
 }
}finally{try{await browser?.close()}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}}
