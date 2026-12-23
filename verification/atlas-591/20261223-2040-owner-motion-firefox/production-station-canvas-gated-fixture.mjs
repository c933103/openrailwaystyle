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
const historical=JSON.parse(await readFile('../../atlas-1840-multirun/evidence/historical-names.geojson','utf8'));
const curated=process.env.CURATED==='1',center=curated?[106.8838584,47.9081991]:[106.88392639160156,47.90805777537145],width=900,height=600,zoom=Number(process.env.ZOOM??12.8);
const camera=flatCamera({center,width,height,zoom});
const fixtureVersion=process.env.MODE??'stock', anchor=process.env.ANCHOR??'all', scene=process.env.SCENE??'real';
const atomicTransfer=process.env.TRANSFER==='1';
const html=await readFile('styles/index.html'),woff=await readFile('tests/fixtures/mongolian-font/mongolian-400-018.woff2');
const baseStyle=JSON.parse(await readFile('styles/world.style.json','utf8'));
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
const gateMode=process.env.GATE_MODE??'recover';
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
 browser=await launchBrowser({engine:'firefox',executablePath:process.env.FIREFOX_EXECUTABLE,firefoxUserPrefs:{'webgl.force-enabled':true,'gfx.webrender.software':true}});
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,serviceWorkers:'block'});
 await installEmptyMapProviders(context,origin+'/',{firstParty:'network'});
 await context.route('https://openrailwaymap.app/standard_railway_text_stations**',async route=>{
  const u=new URL(route.request().url()),p=u.pathname;
  const row={path:p,lang:u.searchParams.get('lang'),startMs:Date.now()-started};providerRequests.push(row);
  if(/^\/standard_railway_text_stations(?:_low|_med)?$/.test(p)){
   const group=p.slice(1);return route.fulfill({json:{tilejson:'3.0.0',tiles:['https://openrailwaymap.app/'+group+'/{z}/{x}/{y}'],minzoom:group.endsWith('_low')?4:group.endsWith('_med')?6:8,maxzoom:group.endsWith('_low')?6:group.endsWith('_med')?7:16,vector_layers:[{id:group,fields:{id:'String',name:'String'}}]}});
  }
  if((p.endsWith('/'+targetTile)||(gateMode==='fail'&&targetNeighbors.some(k=>p.endsWith('/'+k))))&&(p.startsWith('/standard_railway_text_stations,')||p.startsWith('/standard_railway_text_stations/'))){
    targetedPending=true;row.targetGate=true;await targetGate;
    if(gateMode==='fail'||gateMode==='neighbor'){row.endMs=Date.now()-started;row.status=503;return route.fulfill({status:503,body:'Synthetic unavailable'});}
  }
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
 const samples=[];let stable=0,settled=0,releaseAt=null;
 const start=Date.now();
 for(let i=0;i<300;i++){
  const d=await page.evaluate(()=>{
    const f=window.__flatTest,cv=document.querySelector('canvas.atlas-flat-preview');
    const t=window.__frameText;
    const hits=[];for(const r of t){
     for(const off of [-12,0,12]){
      const loc=f.platformProjection.unproject([r.x+off,r.y]);
      for(const h of f.inspectionAt([loc.lng,loc.lat]))if(h.layer?.type==='symbol'&&h.properties?.id==='node-566997277')hits.push({source:h.source,layer:h.layer.id,id:h.properties.id,name:h.properties.atlas_name??h.properties.name});
     }
    }
    const ctx=cv.getContext('2d'),pix=ctx.getImageData(390,180,230,310).data;
    let strong=0;for(let i=0;i<pix.length;i+=4){const r=pix[i],g=pix[i+1],b=pix[i+2];if(r<98&&g>=45&&g<145&&b>=65&&b<170&&b>g+8&&g>r+14)strong++;}
    return {zoom:f.getZoom(),center:f.getCenter(),text:t,hits:[...new Map(hits.map(h=>[h.source+'|'+h.layer+'|'+h.id,h])).values()],strong,
     sourceStates:['stationLow','stationMed','stationMajor'].map(s=>[s,f.readSourcePoints(s,s==='stationMajor'?['curated-stations']:['standard_railway_text_stations_'+(s==='stationMed'?'med':'low')]).state])};
  });
  const elapsed=Date.now()-start;const row={elapsed,release:targetReleased,targetPending:targetedPending,...d};samples.push(row);
  if(d.text.length&&targetedPending&&!targetReleased)stable++;else if(!targetReleased)stable=0;
  if(stable>=5&&!targetReleased){releaseAt=elapsed;await cv.screenshot({path:join(evidence,'canvas-'+gateMode+'-fallback.png')});release();}
  if(targetReleased&&d.text.length&&elapsed-releaseAt>1500)settled++;else settled=0;
  if(targetReleased&&settled>=10&&(gateMode!=='fail'||(elapsed-releaseAt>7000&&new Set(providerRequests.filter(q=>q.status===503&&q.targetGate).map(q=>q.path)).size===5)))break;
  await page.waitForTimeout(100);
 }
 records.push({browser:browser.version(),nativeContext,samples,releaseAt,gateMode,frames:await page.evaluate(()=>window.__canvasFrames)});
 await cv.screenshot({path:join(evidence,'canvas-'+gateMode+'-settled.png')});
 console.log(JSON.stringify({nativeContext,releaseAt,samples:samples.length,last:samples.at(-1),errors}));
 assert.ok(targetReleased,'curated name request did not release after actual Canvas label');
 assert.ok(samples.at(-1).text.length,'Canvas label missing after gate');if(gateMode==='fail')assert.equal(new Set(providerRequests.filter(q=>q.status===503&&q.targetGate).map(q=>q.path)).size,5,'all five eligible Canvas lookup tiles must actually fail');
}finally{release();await writeFile(join(evidence,'canvas-'+gateMode+'.json'),JSON.stringify({records,providerRequests,errors},null,2));await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
