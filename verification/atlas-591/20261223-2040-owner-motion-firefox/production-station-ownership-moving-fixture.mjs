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
const raw=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.14.js','utf8');
const event='const n=sp(g,e.glyphMap,e.glyphPositions,e.imagePositions,p,b,l,"center",i,a,v,t.ax.horizontal,!1,d,f);';
const worker='const __lay=e.bucket.layers[0],__props=o.properties??{}; if(typeof __props.name==="string"&&/[\\u1800-\\u18af]/u.test(__props.name)) console.log("ATLAS_PRODUCTION_INPUT "+JSON.stringify({id:__lay.id,source:__lay.source,sourceLayer:__lay.sourceLayer,metadata:__lay.metadata,featureId:o.id,featureType:o.type,props:__props,sections:g.sections.map(q=>q.text),anchors:y?.values,justify:i}));';
assert.equal(raw.split(event).length,2);
let bundled=raw.replace(event,worker+event);
if(['candidate','ownership'].includes(fixtureVersion)){
 const code=await readFile(new URL('production-station-multirun-experiment.js',import.meta.url),'utf8');
 const insertion='/*atlas-mongolian-end*/';assert.equal(bundled.split(insertion).length,2);
 bundled=bundled.replace(insertion,()=>code+insertion);
 const anchorBranch='if(!u&&y){const n=new Set;';
 assert.equal(bundled.split(anchorBranch).length,2);
 bundled=bundled.replace(anchorBranch,'const atlasCandidate=!u&&y?atlasPlainOrientations(g,e.glyphMap,e.glyphPositions,e.imagePositions,p,b,l,a,v,t.ax.horizontal,d,f,e.bucket.layers[0],o,y):null;if(atlasCandidate){m.horizontal=atlasCandidate;w();}else '+anchorBranch);
 const offset='}(e.textAnchorOffsets,J)';assert.equal(bundled.split(offset).length,2);
 bundled=bundled.replace(offset,'}(e.textAnchorOffsets,atlasPlainOffsets(J,i))');
}
if(fixtureVersion==='ownership'){
 const start='if(u)return void(this.placements[e.crossTileID]=new dt(!1,!1,!1));let R=!1,D=!1,A=!0';
 const end='this.placements[e.crossTileID]=new dt((R||C)&&!(null==B?void 0:B.occluded),(D||M)&&!(null==j?void 0:j.occluded),A||a.justReloaded),i[e.crossTileID]=!0;';
 assert.equal(bundled.split(start).length,2);assert.equal(bundled.split(end).length,2);
 const probe=`const __layer=a.layers[0],__m=__layer.metadata??{},__lid=__layer.id,__isCurated=/^station-major-[3-6]-names$/.test(__lid)&&__layer.source==="stationMajor",__isProvider=/^station-(?:stationLow|stationMed|stations|detail)-(?:mover|light-rail|metro|halt|small|normal|large)-names$/.test(__lid);
 let __keys=[],__long=null,__name=null,__lang=null;
 if((__isCurated||__isProvider)&&__m["atlas:group"]==="stations"&&__m["atlas:localize"]===true&&__m["atlas:semantics-version"]===1&&a.hasTextData()&&!a.hasIconData()){
  const __ret=this.retainedQueryData[a.bucketInstanceId],__fi=__ret.featureIndex,__layers=__fi.loadVTLayers(),__source=__layers[__fi.sourceLayerCoder.decode(__ret.sourceLayerIndex)],__f=__source?.feature(e.featureIndex),__props=__f?.properties??{};
  const __typed=(raw)=>/^(?:node|way|relation)-[1-9]\\d*$/.test(raw??"");
  if(__f?.type===1&&["station","halt","tram_stop"].includes(__props.feature)&&typeof __props.atlas_name==="string"&&__props.atlas_name.trim()&&typeof __props.atlas_language==="string"){
   let __id=__props.id;
   if(!__typed(__id)&&__isProvider){const m=/^((node|way|relation)-([1-9]\\d*))(?:-[a-z0-9_]+)+$/.exec(__id??"");if(m&&__props.osm_type===m[2]&&String(__props.osm_id)===m[3])__id=m[1];}
   if(__typed(__id)&&(!__isCurated||__props.curated===true)){
    __keys=[...new Set([__id,...(__isCurated&&typeof __props.osm_ids==="string"?__props.osm_ids.split(";").filter(__typed):[])])];
    __name=__props.atlas_name;__lang=__props.atlas_language;__long=I.wrap+(I.canonical.x+e.anchorX/8192)/2**I.canonical.z;
    this.atlasStationClaims??=new Map();
    if(__keys.some(k=>(this.atlasStationClaims.get(k)??[]).some(x=>Math.abs(x-__long)<0.5))){
     console.log("ATLAS_PLACEMENT_CLAIM "+JSON.stringify({action:"suppress",layer:__lid,keys:__keys,longitude:__long}));
     this.placements[e.crossTileID]=new dt(!1,!1,!0);i[e.crossTileID]=!0;return;
    }
   }
  }
 }`;
 bundled=bundled.replace(start,()=>start.replace('let R=!1,D=!1,A=!0',probe+'let R=!1,D=!1,A=!0'));
 bundled=bundled.replace(end,()=>end+`if(__keys.length&&!A&&(R||C)&&!(null==B?void 0:B.occluded)){for(const k of __keys){let xs=this.atlasStationClaims.get(k)??[];xs.push(__long);this.atlasStationClaims.set(k,xs);}this.atlasStationOwnerRecords??=[];this.atlasStationOwnerRecords.push({id:e.crossTileID,keys:__keys,long:__long,name:__name,lang:__lang,layer:__lid});console.log("ATLAS_PLACEMENT_CLAIM "+JSON.stringify({action:"accept",layer:__lid,keys:__keys,longitude:__long}));}`);
}
if(atomicTransfer){
 assert.equal(fixtureVersion,'ownership');
 const at='for(const e in r)this.variableOffsets[e]';
 assert.equal(bundled.split(at).length,2);
 const code=`const __prevOwners=t?.atlasStationOwnerRecords??[],__nextOwners=this.atlasStationOwnerRecords??[];
 const __priorByKey=new Map();for(const __old of __prevOwners)for(const __k of __old.keys){let __list=__priorByKey.get(__k)??[];__list.push(__old);__priorByKey.set(__k,__list);}
 const __currentIds=new Set(__nextOwners.map(x=>String(x.id)));
 for(const __owner of __nextOwners){const __current=this.opacities[__owner.id];if(!__current?.text.placed)continue;
  const __matches=[...new Set(__owner.keys.flatMap(k=>__priorByKey.get(k)??[]))].filter(x=>String(x.id)!==String(__owner.id)&&!__currentIds.has(String(x.id))&&x.name===__owner.name&&x.lang===__owner.lang&&Math.abs(x.long-__owner.long)<0.5&&a[x.id]?.text?.placed);
  if(!__matches.length)continue;
  const __visible=Math.max(...__matches.map(x=>Math.min(1,a[x.id].text.opacity+o)));
  if(__visible<=0)continue;
  __current.text.opacity=Math.max(__current.text.opacity,__visible);
  for(const __old of __matches){const __retired=this.opacities[__old.id];if(__retired&&!__retired.text.placed)__retired.text.opacity=0;}
  console.log("ATLAS_TRANSFER_CLAIM "+JSON.stringify({from:__matches.map(x=>x.layer),to:__owner.layer,oldOpacity:__visible,newOpacity:__current.text.opacity,keys:__owner.keys}));
 }
 `;
 bundled=bundled.replace(at,()=>code+at);
}
const html=await readFile('styles/index.html'),woff=await readFile('tests/fixtures/mongolian-font/mongolian-400-018.woff2');
const baseStyle=JSON.parse(await readFile('styles/world.style.json','utf8'));
const preview=createPreviewServer({root:'styles'});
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
 if(p.endsWith('/maplibre-gl-5.24.0-atlas.14.js'))return res.writeHead(200,{'content-type':'text/javascript'}).end(bundled);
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
 browser=await launchBrowser({engine:process.env.ENGINE??'chromium',executablePath:process.env.CHROMIUM_EXECUTABLE,...(process.env.ENGINE==='firefox'?{firefoxUserPrefs:{'webgl.force-enabled':true,'gfx.webrender.software':true}}:{})});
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
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.text().startsWith('ATLAS_TRANSFER_CLAIM '))transfers.push(JSON.parse(m.text().slice('ATLAS_TRANSFER_CLAIM '.length)));if(m.text().startsWith('ATLAS_PLACEMENT_CLAIM ')){const d=JSON.parse(m.text().slice('ATLAS_PLACEMENT_CLAIM '.length));claims.push(d);console.log('claim',JSON.stringify(d));}if(m.text().startsWith('ATLAS_PRODUCTION_INPUT ')){let d=JSON.parse(m.text().slice('ATLAS_PRODUCTION_INPUT '.length));workerInputs.push(d);console.log('worker',JSON.stringify(d));}if(m.text().startsWith('ATLAS_PRODUCTION_LAYOUT ')){let d=JSON.parse(m.text().slice('ATLAS_PRODUCTION_LAYOUT '.length));layouts.push(d);console.log('layout',JSON.stringify(d));}});
 await page.goto(origin+'/?mode=infrastructure&background=plain&relief=0&names=1&stations=1&transport=0&destinations=0&constraints=0#'+zoom+'/'+center[1]+'/'+center[0]);
 const cv=page.locator('canvas.maplibregl-canvas');
 await cv.waitFor({timeout:20000});
 if(await page.locator('#controls').isVisible())await page.locator('#collapse').click();
 await page.evaluate(async()=>{const a=await import(document.querySelector('script[type="module"]').src);Object.defineProperty(window,'probeMap',{get:()=>a.map})});
 await page.waitForFunction(()=>window.probeMap?.getSource('stationMajor'),null,{timeout:12000});
 await page.evaluate(coord=>{const m=window.probeMap,frames=[],gl=m.painter.context.gl,W=gl.drawingBufferWidth,H=gl.drawingBufferHeight;
  const initial=m.project(coord),RW=230,RH=310,bytes=new Uint8Array(RW*RH*4);let last=-1;
  const cb=()=>{const now=performance.now();if(now-last<15)return;last=now;
   const projected=m.project(coord),dx=Math.round(projected.x-initial.x),dy=Math.round(projected.y-initial.y); const X=Math.max(0,Math.min(W-RW,390+dx)),Y=Math.max(0,Math.min(H-RH,180+dy));gl.readPixels(X,H-Y-RH,RW,RH,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
   let top=0,bottom=0,weakTop=0,weakBottom=0;const rows=new Array(RH).fill(0);
   for(let i=0;i<RH;i++)for(let j=0;j<RW;j++){const o=(i*RW+j)*4,r=bytes[o],g=bytes[o+1],b=bytes[o+2],y=Y+RH-1-i;
    if(r<98&&g>=45&&g<145&&b>=65&&b<170&&b>g+8&&g>r+14){rows[RH-1-i]++;if(y<350+dy)top++;else bottom++;}
    if(r<200&&g>r+6&&b>g+3&&b<228){if(y<350+dy)weakTop++;else weakBottom++;}
   }
   const p=m.style.placement;const owners=(p?.atlasStationOwnerRecords??[]).filter(x=>x.keys.includes('node-566997277')).map(x=>({id:x.id,layer:x.layer,opacity:p.opacities[x.id]?.text?.opacity,placed:p.opacities[x.id]?.text?.placed}));
   frames.push({now:Math.round(now*10)/10,top,bottom,weakTop,weakBottom,rows,owners,dx,dy,moving:m.isMoving(),zoom:m.getZoom()});};
  m.on('render',cb);window.gatedFrames=frames;window.stopGatedFrames=()=>m.off('render',cb);
 },center);
 const samples=[];let fallbackStable=0,settledStable=0,releaseAt=null,startTime=Date.now();
 for(let i=0;i<300;i++){
  const d=await page.evaluate(()=>{const m=window.probeMap;
   const ls=m.getStyle().layers.filter(l=>l.type==='symbol'&&['stationMajor','stationMed','stationLow'].includes(l.source)&&l.id.endsWith('-names')).map(l=>l.id);
   const hits=m.queryRenderedFeatures({layers:ls}).filter(f=>f.properties.id==='node-566997277');
   const source=m.querySourceFeatures('stationMajor').filter(f=>f.properties.id==='node-566997277');
   return {now:performance.now(),sources:[...new Set(hits.map(f=>f.source))].sort(),hits:hits.map(f=>({source:f.source,layer:f.layer.id,id:f.properties.id,name:f.properties.atlas_name})),curatedSource:source.map(f=>({id:f.properties.id,name:f.properties.atlas_name,language:f.properties.atlas_language})),zoom:m.getZoom(),moving:m.isMoving(),center:m.getCenter().toArray(),loaded:m.isSourceLoaded('stationMajor')};});
  const elapsed=Date.now()-startTime;
  const row={elapsed,release:targetReleased,targetPending:targetedPending,...d};samples.push(row);
  if(d.sources.includes('stationMed')&&!d.sources.includes('stationMajor'))fallbackStable++;else fallbackStable=0;
  if(!targetReleased&&targetedPending&&fallbackStable>=5){releaseAt=elapsed;await cv.screenshot({path:join(evidence,'transition-'+fixtureVersion+'-'+gateMode+(atomicTransfer?'-atomic':'')+'-strict-fallback.png')});await page.evaluate(coord=>{window.probeMap.easeTo({center:[coord[0]+.15,coord[1]+.025],zoom:6.86,duration:1700,essential:true});},center);release();}
  if(targetReleased&&d.sources.includes('stationMajor'))settledStable++;else settledStable=0;
  if(gateMode!=='fail'&&settledStable>=8&&!d.moving)break;
  if(gateMode==='fail'&&targetReleased&&elapsed-releaseAt>8000&&new Set(providerRequests.filter(r=>r.status===503&&r.targetGate).map(r=>r.path)).size>=5)break;
  await page.waitForTimeout(100);
 }
 const pixelFrames=await page.evaluate(()=>{window.stopGatedFrames();return window.gatedFrames;});records.push({transitions:samples,releaseAt,gateMode,pixelFrames});
 console.log(JSON.stringify({releaseAt,sampleCount:samples.length,initialProvider:samples.filter(x=>!x.release&&x.sources.includes('stationMed')).length,curated:samples.filter(x=>x.sources.includes('stationMajor')).length,blankAfterProvider:samples.slice(samples.findIndex(x=>x.sources.includes('stationMed'))).filter(x=>x.sources.length===0).length}));
 assert.ok(targetReleased,'curated target was not released after observed fallback');assert.ok(samples.some(x=>x.release&&x.moving),'no post-release moving sample');
 if(gateMode!=='fail')assert.ok(samples.some(x=>x.release&&x.sources.includes('stationMajor')),'no curated recovery after exact target release');
 else {assert.equal(new Set(providerRequests.filter(r=>r.status===503&&r.targetGate).map(r=>r.path)).size,5,'not all five name lookup candidates returned failure');assert.ok(samples.at(-1).sources.includes('stationMed')&&!samples.at(-1).sources.includes('stationMajor'),'failed curated source did not retain provider fallback');}
 await cv.screenshot({path:join(evidence,'transition-'+fixtureVersion+'-'+gateMode+(atomicTransfer?'-atomic':'')+'-strict-settled.png')});
 console.log(JSON.stringify({records,requests:providerRequests.length,workerCount:workerInputs.length,errors}));
}finally{release();await writeFile(join(evidence,'transition-'+fixtureVersion+'-'+gateMode+(atomicTransfer?'-atomic':'')+'-strict.json'),JSON.stringify({records,providerRequests,workerInputs,layouts,claims,transfers,errors},null,2));await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
