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
const center=[106.88392639160156,47.90805777537145],width=900,height=600,zoom=Number(process.env.ZOOM??12.8);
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
const dense=scene==='dense',denseFeatures=[{...actual,id:566997277,properties:{...actual.properties,name:variants.distinct}},...Array.from({length:10},(_,i)=>({type:'Feature',id:90000000+i,geometry:{type:'Point',coordinates:[center[0]+(((i%5)-2)*.016),center[1]+(i<5?.009:-.009)]},properties:{...actual.properties,id:'node-'+(90000000+i),osm_id:String(90000000+i),name:i%2?variants.distinct:'Толгойт '+nativeB}}))];
const features=dense?denseFeatures:scene==='real'?historical.features.map(f=>({...f,id:Number(f.properties.osm_id)})):[{...actual,id:566997277,properties:{...actual.properties,id:scene==='untyped'?'unknown-566997277':scene==='way'?'way-566997277-train-station':scene==='relation'?'relation-566997277-train-station':actual.properties.id,name:scene==='untyped'||scene==='way'||scene==='relation'?actual.properties.name:variants[scene]}}];
const index=geojsonvt({type:'FeatureCollection',features},{extent:4096,indexMaxZoom:14,buffer:128});
const layerIndex={standard_railway_text_stations:index,standard_railway_text_stations_med:index,standard_railway_text_stations_low:index};
const providerRequests=[];
const server=createServer((req,res)=>{
 const p=new URL(req.url,'http://localhost').pathname;
 if(p==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
 if(p.endsWith('/maplibre-gl-5.24.0-atlas.14.js'))return res.writeHead(200,{'content-type':'text/javascript'}).end(bundled);
 if(p==='/world.style.json'){
 const style=structuredClone(baseStyle);
 for(const layer of style.layers)if(layer.source==='stations'&&layer.type==='symbol'&&layer.id.endsWith('-names')){if(anchor!=='all')layer.layout['text-variable-anchor']=[anchor];if(process.env.WRAP==='1')layer.layout['text-max-width']=5;}
 return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(style));}
 if(p==='/fonts/world-v1/index.json')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({families:{mongolian:{400:[24]}}}));
 if(p==='/fonts/world-v1/mongolian-400-018.woff2')return res.writeHead(200,{'content-type':'font/woff2'}).end(woff);
 preview.emit('request',req,res);
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser;let records=[],errors=[],workerInputs=[],layouts=[],claims=[],transfers=[];
try{
 browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,serviceWorkers:'block'});
 await installEmptyMapProviders(context,origin+'/',{firstParty:'network'});
 await context.route('https://openrailwaymap.app/standard_railway_text_stations**',async route=>{
  const u=new URL(route.request().url()),p=u.pathname;
  providerRequests.push({path:p,lang:u.searchParams.get('lang')});
  if(/^\/standard_railway_text_stations(?:_low|_med)?$/.test(p)){
   const group=p.slice(1);return route.fulfill({json:{tilejson:'3.0.0',tiles:['https://openrailwaymap.app/'+group+'/{z}/{x}/{y}'],minzoom:group.endsWith('_low')?4:group.endsWith('_med')?6:8,maxzoom:group.endsWith('_low')?6:group.endsWith('_med')?7:16,vector_layers:[{id:group,fields:{id:'String',name:'String'}}]}});
  }
  const t=ormVectorFixture(p,layerIndex);
  if(!t)return route.fallback();
  return route.fulfill({contentType:t.contentType,body:t.body});
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.text().startsWith('ATLAS_TRANSFER_CLAIM '))transfers.push(JSON.parse(m.text().slice('ATLAS_TRANSFER_CLAIM '.length)));if(m.text().startsWith('ATLAS_PLACEMENT_CLAIM ')){const d=JSON.parse(m.text().slice('ATLAS_PLACEMENT_CLAIM '.length));claims.push(d);console.log('claim',JSON.stringify(d));}if(m.text().startsWith('ATLAS_PRODUCTION_INPUT ')){let d=JSON.parse(m.text().slice('ATLAS_PRODUCTION_INPUT '.length));workerInputs.push(d);console.log('worker',JSON.stringify(d));}if(m.text().startsWith('ATLAS_PRODUCTION_LAYOUT ')){let d=JSON.parse(m.text().slice('ATLAS_PRODUCTION_LAYOUT '.length));layouts.push(d);console.log('layout',JSON.stringify(d));}});
 await page.goto(origin+'/?mode=infrastructure&background=plain&relief=0&names=1&stations=1&transport=0&destinations=0&constraints=0#'+zoom+'/'+center[1]+'/'+center[0]);
 const cv=page.locator('canvas.maplibregl-canvas');
 await cv.waitFor({timeout:20000});
 if(await page.locator('#controls').isVisible())await page.locator('#collapse').click();
 await page.evaluate(async()=>{const a=await import(document.querySelector('script[type="module"]').src);Object.defineProperty(window,'probeMap',{get:()=>a.map})});
 await page.waitForFunction(()=>window.probeMap?.isSourceLoaded('stations'),null,{timeout:12000});
 for(let i=0;i<20;i++){
  const d=await page.evaluate(()=>{const m=window.probeMap,ls=m.getStyle().layers.filter(l=>l.type==='symbol'&&l.source==='stations'&&l.id.endsWith('-names')).map(l=>l.id);
   const src=m.querySourceFeatures('stations',{sourceLayer:'standard_railway_text_stations'});
   const found=m.queryRenderedFeatures({layers:ls});return {sourceNames:[...new Map(src.map(f=>[f.properties.id,{id:f.properties.id,name:f.properties.name,atlas_name:f.properties.atlas_name,atlas_language:f.properties.atlas_language}])).values()],rendered:[...new Map(found.map(f=>[f.properties.id,{id:f.properties.id,layer:f.layer.id,name:f.properties.atlas_name,point:m.project(f.geometry.coordinates)}])).values()]};});
  if(d.rendered.some(x=>x.id===features.find(f=>f.id===566997277)?.properties.id)){records.push(d);break;}
  await page.waitForTimeout(200);
 }
 assert.ok(records.length,'actual production station layer did not render real station input');
 if(['candidate','ownership'].includes(fixtureVersion)&&['real','one-real','prefix','suffix','way','relation','split','distinct','reverse','repeat'].includes(scene))assert.ok(layouts.some(x=>x.id===features.find(f=>f.id===566997277)?.properties.id),'candidate did not qualify real plain station input');
 if(['candidate','ownership'].includes(fixtureVersion)&&['untyped','ordinary'].includes(scene))assert.equal(layouts.length,0,'unqualified control must use stock shape');
 await cv.screenshot({path:join(evidence,'ownership-dense-'+fixtureVersion+'-'+anchor+'-'+scene+'.png')});
 if(process.env.MOTION==='1'){
  const capture=async(name)=>{
    const before=await page.evaluate(()=>{const m=window.probeMap;return {t:performance.now(),moving:m.isMoving(),zoom:m.getZoom(),center:m.getCenter().toArray()};});
    await page.screenshot({path:join(evidence,name+'.png'),clip:{x:0,y:0,width,height},timeout:10000,animations:'allow'});
    const after=await page.evaluate(()=>{const m=window.probeMap;const layers=m.getStyle().layers.filter(l=>l.type==='symbol'&&l.id.endsWith('-names')&&['stations','stationMed','stationLow','stationMajor'].includes(l.source)).map(l=>l.id);return {t:performance.now(),moving:m.isMoving(),zoom:m.getZoom(),center:m.getCenter().toArray(),hits:m.queryRenderedFeatures({layers}).map(f=>({id:f.properties.id,source:f.source,layer:f.layer.id}))};});
    return {name,before,after};
  };
  const captures=[];captures.push(await capture('dense-still-before'));
  await page.evaluate(coord=>{window.probeMap.easeTo({center:coord,zoom:10.2,duration:5000,essential:true});},center);
  await page.waitForTimeout(1700);captures.push(await capture('dense-during-1'));
  await page.waitForTimeout(800);captures.push(await capture('dense-during-2'));
  await page.waitForFunction(()=>!window.probeMap.isMoving(),null,{timeout:15000});
  captures.push(await capture('dense-still-after'));
  records.push({captures});

  const movement=await page.evaluate(async coord=>{
   const m=window.probeMap,render=[],raf=[],segments=[];let running=true,seg=-1;
   const sample=()=>{if(seg>=0){const p=m.style.placement, owners=(p?.atlasStationOwnerRecords??[]); const seen=new Set(),duplicates=[]; for(const x of owners)for(const k of x.keys){const key=k+'/'+Math.floor(x.long+.5);if(seen.has(key))duplicates.push(key);seen.add(key);} render.push({seg,t:performance.now(),moving:m.isMoving(),ownerCount:owners.length,duplicates,visibleOwners:owners.filter(x=>p.opacities[x.id]?.text?.placed&&p.opacities[x.id]?.text?.opacity>0).length});}};
   let rafId;const tick=t=>{if(!running)return;if(seg>=0)raf.push({seg,t});rafId=requestAnimationFrame(tick);};rafId=requestAnimationFrame(tick);
   const layers=()=>m.getStyle().layers.filter(l=>l.type==='symbol'&&l.source==='stations'&&l.id.endsWith('-names')).map(l=>l.id);
   const query=()=>[...new Map(m.queryRenderedFeatures({layers:layers()}).map(f=>[f.properties.id,{id:f.properties.id,layer:f.layer.id,point:m.project(f.geometry.coordinates)}])).values()];
   const animate=async v=>{seg=segments.length;const start=performance.now();const done=new Promise(resolve=>m.once('moveend',resolve));m.easeTo({...v,duration:1700,essential:true});await done;const end=performance.now();seg=-1;await new Promise(r=>setTimeout(r,300));segments.push({start,end,ids:query(),zoom:m.getZoom(),pitch:m.getPitch(),projection:m.getProjection()?.type});};
   m.on('render',sample);try{
    await animate({center:[coord[0]+.010,coord[1]],zoom:12.8,pitch:0});
    await animate({center:coord,zoom:10.2,pitch:0});
    await animate({center:coord,zoom:12.8,pitch:42});
    await animate({center:coord,zoom:12.8,pitch:0});
   }finally{running=false;cancelAnimationFrame(rafId);m.off('render',sample);}
   return {segments,render,raf};
  },center);
  records.push({movement,atomicTransfer});await cv.screenshot({path:join(evidence,'ownership-dense-'+fixtureVersion+'-'+anchor+'-'+scene+'-motion-end.png')});
 }
 console.log(JSON.stringify({records,requests:providerRequests.length,workerCount:workerInputs.length,errors}));
}finally{await writeFile(join(evidence,'ownership-dense-'+fixtureVersion+'-'+anchor+'-'+scene+'.json'),JSON.stringify({records,providerRequests,workerInputs,layouts,claims,transfers,errors},null,2));await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
