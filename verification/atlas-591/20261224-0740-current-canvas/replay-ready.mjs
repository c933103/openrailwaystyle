import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {launchBrowser} from '../../../scripts/browser.mjs';
import geojsonvt from 'geojson-vt';
import {createPreviewServer} from '../../../scripts/serve.mjs';
import {installEmptyMapProviders} from '../../../scripts/browser-renderer-fixture.mjs';
import {ormVectorFixture} from '../../../scripts/orm-vector-fixture.mjs';
import {flatCamera} from '../../../styles/flat-camera.mjs';
const evidence=process.env.EVIDENCE_DIR??'../../atlas-1840-multirun/evidence';
const historical=JSON.parse(await readFile(new URL('historical-names.geojson',import.meta.url),'utf8'));
const curated=process.env.CURATED==='1',center=curated?[106.8838584,47.9081991]:[106.88392639160156,47.90805777537145],width=900,height=600,zoom=Number(process.env.ZOOM??12.8);
const camera=flatCamera({center,width,height,zoom});
const fixtureVersion=process.env.MODE??'stock', anchor=process.env.ANCHOR??'all', scene=process.env.SCENE??'real';
const atomicTransfer=process.env.TRANSFER==='1';
const html=await readFile('styles/index.html'),woff=await readFile('tests/fixtures/mongolian-font/mongolian-400-018.woff2');
const baseStyle=JSON.parse(await readFile(process.env.STYLE_OVERRIDE??'styles/world.style.json','utf8'));
const preview=createPreviewServer({root:'styles'});
const app=await readFile('styles/app.mjs','utf8'); const insert='flatSourceContext=flat;';assert.equal(app.split(insert).length,2);const flatApp=app.replace(insert,insert+'window.__flatTest=flat;');
const actual=historical.features.find(f=>f.properties.id==='node-566997277');
const nativeA=actual.properties.name.split(' ').at(-1),nativeB=historical.features.find(f=>f.properties.id==='node-1317293828').properties.name.split(' ').at(-1);
const variants={real:actual.properties.name,'one-real':actual.properties.name,prefix:'Улаанбаатар Таван шар Улаанбаатар '+actual.properties.name.split(' ').at(-1),suffix:actual.properties.name.split(' ').at(-1)+' Улаанбаатар Таван шар Улаанбаатар',ordinary:'Ordinary Station',distinct:'Улаанбаатар '+nativeA+' Transport '+nativeB,reverse:nativeA+' Transport '+nativeB+' Улаанбаатар',repeat:'Улаанбаатар '+nativeA+' '+nativeA+' '+nativeA,split:actual.properties.name+' Transport '+actual.properties.name.split(' ').at(-1)};
const features=scene==='real'?historical.features.map(f=>({...f,id:Number(f.properties.osm_id)})):[{...actual,id:566997277,properties:{...actual.properties,id:scene==='untyped'?'unknown-566997277':scene==='way'?'way-566997277-train-station':scene==='relation'?'relation-566997277-train-station':actual.properties.id,name:scene==='untyped'||scene==='way'||scene==='relation'?actual.properties.name:variants[scene]}}];
const index=geojsonvt({type:'FeatureCollection',features},{extent:4096,indexMaxZoom:14,buffer:128});
const layerIndex={standard_railway_text_stations:index,standard_railway_text_stations_med:index,standard_railway_text_stations_low:index};
const providerRequests=[];
const targetTile='8/204/89';const targetNeighbors=['8/204/89','8/205/89','8/203/89','8/204/90','8/204/88'];
let releaseTarget, targetedPending=false, targetReleased=false;
const targetGate=new Promise(r=>releaseTarget=r);
const started=Date.now();
const gateMode='recover';
const release=()=>{targetReleased=true;releaseTarget();};

const server=createServer((req,res)=>{
 const p=new URL(req.url,'http://localhost').pathname;
 if(p==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
 if(p==='/app.mjs')return res.writeHead(200,{'content-type':'text/javascript'}).end(flatApp);
 if(p==='/world.style.json'){
 const style=structuredClone(baseStyle);
 for(const layer of style.layers)if(['stations','stationLow','stationMed','stationMajor'].includes(layer.source)&&layer.type==='symbol'&&layer.id.endsWith('-names')){if(anchor!=='all')layer.layout['text-variable-anchor']=[anchor];if(process.env.WRAP==='1')layer.layout['text-max-width']=5;}
 return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(style));}
 if(p==='/fonts/world-v1/index.json')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({families:{mongolian:{400:[24]}}}));
 if(p==='/fonts/world-v1/mongolian-400-018.woff2')return res.writeHead(200,{'content-type':'font/woff2'}).end(woff);
 preview.emit('request',req,res);
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser;let records=[],errors=[],workerInputs=[],layouts=[],claims=[],transfers=[];
try{
 browser=await launchBrowser({engine:'firefox',executablePath:process.env.FIREFOX_EXECUTABLE,firefoxUserPrefs:{'webgl.disabled':true,'gfx.webrender.software':true}});
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,serviceWorkers:'block'});
 await installEmptyMapProviders(context,origin+'/',{firstParty:'network'});
 await context.route('https://openrailwaymap.app/standard_railway_text_stations**',async route=>{
  const u=new URL(route.request().url()),p=u.pathname;
  const row={path:p,lang:u.searchParams.get('lang'),startMs:Date.now()-started};providerRequests.push(row);
  if(/^\/standard_railway_text_stations(?:_low|_med)?$/.test(p)){
   const group=p.slice(1);return route.fulfill({json:{tilejson:'3.0.0',tiles:['https://openrailwaymap.app/'+group+'/{z}/{x}/{y}'],minzoom:group.endsWith('_low')?4:group.endsWith('_med')?6:8,maxzoom:group.endsWith('_low')?6:group.endsWith('_med')?7:16,vector_layers:[{id:group,fields:{id:'String',name:'String'}}]}});
  }
  if(false){
    targetedPending=true;row.targetGate=true;await targetGate;
    if(gateMode==='fail'||gateMode==='neighbor'){row.endMs=Date.now()-started;row.status=503;return route.fulfill({status:503,body:'Synthetic unavailable'});}
  }
  if(process.env.TILE_DELAY==='1'&&/\/(?:10|11)\/\d+\/\d+$/.test(p))await new Promise(resolve=>setTimeout(resolve,450));
  const t=ormVectorFixture(p,layerIndex);
  if(!t)return route.fallback();
  row.endMs=Date.now()-started;row.status=200;return route.fulfill({contentType:t.contentType,body:t.body});
 });

 await context.addInitScript(()=>{
  window.__canvasFrames=[];window.__frameText=[];window.__canvasFirst=performance.now();window.__seenClear=false;
  const p=CanvasRenderingContext2D.prototype,fill=p.fillText,clear=p.clearRect;
  p.clearRect=function(...args){
    if(this.canvas.matches('canvas.atlas-flat-preview')){
      if(window.__seenClear)window.__canvasFrames.push({t:performance.now(),text:window.__frameText});window.__seenClear=true;
      window.__frameText=[];
    }
    return clear.apply(this,args);
  };
  p.fillText=function(str,x,y,...rest){
    if(this.canvas.matches('canvas.atlas-flat-preview')&&typeof str==='string'&&str.includes('Улаанбаатар')){
      const m=this.getTransform(),w=this.measureText(str).width;
      window.__frameText.push({str,x:m.a*x+m.c*y+m.e,y:m.b*x+m.d*y+m.f,w,align:this.textAlign});
    }
    return fill.call(this,str,x,y,...rest);
  };
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/?mode=infrastructure&background=plain&relief=0&names=1&stations=1&transport=0&destinations=0&constraints=0#'+zoom+'/'+center[1]+'/'+center[0],{waitUntil:'domcontentloaded'});
 const cv=page.locator('canvas.atlas-flat-preview');await cv.waitFor({timeout:20000});
 await page.waitForFunction(()=>window.__flatTest,null,{timeout:10000});
 const nativeContext=await page.evaluate(()=>!!document.createElement('canvas').getContext('webgl2'));
 assert.equal(nativeContext,false,'test must verify natural WebGL-unavailable fallback');
 const samples=[];
 for(const z of [12.8,12.15,12.01,11.99,11.85,12.01,12.8,10.2,12.8]){
  await page.evaluate(({coord,z})=>{window.__flatTest.moveTo({center:coord,zoom:z});},{coord:center,z});
  const rows=[];
  for(let i=0;i<30;i++){
   const d=await page.evaluate(()=>{
    const f=window.__flatTest,c=document.querySelector('canvas.atlas-flat-preview'),text=window.__frameText;
    const a=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let blue=0,dark=0,teal=0;
    for(let i=0;i<a.length;i+=4){const r=a[i],g=a[i+1],b=a[i+2];if(r<80&&g>=45&&g<160&&b>160&&b>g+30)blue++;if(Math.max(r,g,b)<160&&a[i+3])dark++;if(r<98&&g>=45&&g<145&&b>=65&&b<170&&b>g+8&&g>r+14)teal++;}
    return {z:f.getZoom(),styleZoom:f.getStyleZoom(),text:text.length,blue,dark,teal,state:f.readSourcePoints('stations',['standard_railway_text_stations']).state};
   });rows.push(d);
   if(rows.length>=4&&rows.slice(-4).every(x=>x.text>0&&x.z===z&&x.state==='ready'))break;await page.waitForTimeout(100);
  }
  samples.push({z,rows});assert.equal(rows.at(-1).z,z);assert.equal(rows.at(-1).state,'ready');assert.ok(rows.at(-1).text>0,'station label missing at settled zoom '+z);
  await cv.screenshot({path:join(evidence,'canvas-station-'+samples.length+'-z'+z+'.png')});
 }
 records.push({browser:browser.version(),nativeContext,samples,frames:await page.evaluate(()=>window.__canvasFrames)});
 console.log(JSON.stringify({samples:samples.map(s=>({z:s.z,n:s.rows.length,final:s.rows.at(-1)})),errors}));
}finally{release();await writeFile(join(evidence,'canvas-'+gateMode+'.json'),JSON.stringify({records,providerRequests,errors},null,2));await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
