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
 let __keys=[],__long=null;
 if((__isCurated||__isProvider)&&__m["atlas:group"]==="stations"&&__m["atlas:localize"]===true&&__m["atlas:semantics-version"]===1&&a.hasTextData()&&!a.hasIconData()){
  const __ret=this.retainedQueryData[a.bucketInstanceId],__fi=__ret.featureIndex,__layers=__fi.loadVTLayers(),__source=__layers[__fi.sourceLayerCoder.decode(__ret.sourceLayerIndex)],__f=__source?.feature(e.featureIndex),__props=__f?.properties??{};
  const __typed=(raw)=>/^(?:node|way|relation)-[1-9]\\d*$/.test(raw??"");
  if(__f?.type===1&&["station","halt","tram_stop"].includes(__props.feature)&&typeof __props.atlas_name==="string"&&__props.atlas_name.trim()&&typeof __props.atlas_language==="string"){
   let __id=__props.id;
   if(!__typed(__id)&&__isProvider){const m=/^((node|way|relation)-([1-9]\\d*))(?:-[a-z0-9_]+)+$/.exec(__id??"");if(m&&__props.osm_type===m[2]&&String(__props.osm_id)===m[3])__id=m[1];}
   if(__typed(__id)&&(!__isCurated||__props.curated===true)){
    __keys=[...new Set([__id,...(__isCurated&&typeof __props.osm_ids==="string"?__props.osm_ids.split(";").filter(__typed):[])])];
    __long=I.wrap+(I.canonical.x+e.anchorX/8192)/2**I.canonical.z;
    this.atlasStationClaims??=new Map();
    if(__keys.some(k=>(this.atlasStationClaims.get(k)??[]).some(x=>Math.abs(x-__long)<0.5))){
     console.log("ATLAS_PLACEMENT_CLAIM "+JSON.stringify({action:"suppress",layer:__lid,keys:__keys,longitude:__long}));
     this.placements[e.crossTileID]=new dt(!1,!1,!0);i[e.crossTileID]=!0;return;
    }
   }
  }
 }`;
 bundled=bundled.replace(start,()=>start.replace('let R=!1,D=!1,A=!0',probe+'let R=!1,D=!1,A=!0'));
 bundled=bundled.replace(end,()=>end+`if(__keys.length&&!A&&(R||C)&&!(null==B?void 0:B.occluded)){for(const k of __keys){let xs=this.atlasStationClaims.get(k)??[];xs.push(__long);this.atlasStationClaims.set(k,xs);}console.log("ATLAS_PLACEMENT_CLAIM "+JSON.stringify({action:"accept",layer:__lid,keys:__keys,longitude:__long}));}`);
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
const translatedIndex=geojsonvt({type:'FeatureCollection',features:features.map(f=>({...f,properties:{...f.properties,localized_name:'Ulaanbaatar English fixture'}}))},{extent:4096,indexMaxZoom:14,buffer:128});
const translatedLayerIndex={standard_railway_text_stations:translatedIndex,standard_railway_text_stations_med:translatedIndex,standard_railway_text_stations_low:translatedIndex};
const providerRequests=[];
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
let browser;let records=[],errors=[],workerInputs=[],layouts=[],claims=[];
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
  if(u.searchParams.get('lang')==='en'){await new Promise(r=>setTimeout(r,1600));}
  if(u.searchParams.get('lang')==='ja')return route.fulfill({status:503,body:'fixture language unavailable'});
  const t=ormVectorFixture(p,u.searchParams.get('lang')==='en'?translatedLayerIndex:layerIndex);
  if(!t)return route.fallback();
  return route.fulfill({contentType:t.contentType,body:t.body});
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.text().startsWith('ATLAS_PLACEMENT_CLAIM ')){const d=JSON.parse(m.text().slice('ATLAS_PLACEMENT_CLAIM '.length));claims.push(d);console.log('claim',JSON.stringify(d));}if(m.text().startsWith('ATLAS_PRODUCTION_INPUT ')){let d=JSON.parse(m.text().slice('ATLAS_PRODUCTION_INPUT '.length));workerInputs.push(d);console.log('worker',JSON.stringify(d));}if(m.text().startsWith('ATLAS_PRODUCTION_LAYOUT ')){let d=JSON.parse(m.text().slice('ATLAS_PRODUCTION_LAYOUT '.length));layouts.push(d);console.log('layout',JSON.stringify(d));}});
 await page.goto(origin+'/?mode=infrastructure&background=plain&relief=0&names=1&stations=1&transport=0&destinations=0&constraints=0#'+zoom+'/'+center[1]+'/'+center[0]);
 const cv=page.locator('canvas.maplibregl-canvas');
 await cv.waitFor({timeout:20000});
 if(await page.locator('#controls').isVisible())await page.locator('#collapse').click();
 await page.evaluate(async()=>{const a=await import(document.querySelector('script[type="module"]').src);Object.defineProperty(window,'probeMap',{get:()=>a.map})});
 await page.waitForFunction(()=>window.probeMap?.getSource('stationMajor'),null,{timeout:12000});
 for(let i=0;i<60;i++){
  const d=await page.evaluate(curated=>{
   const m=window.probeMap,ls=m.getStyle().layers.filter(l=>l.type==='symbol'&&['stations','stationLow','stationMed','stationMajor'].includes(l.source)&&l.id.endsWith('-names')).map(l=>l.id);
   const src=[...m.querySourceFeatures('stationMajor'),...m.querySourceFeatures('stations',{sourceLayer:'standard_railway_text_stations'}),...m.querySourceFeatures('stationMed',{sourceLayer:'standard_railway_text_stations_med'}),...m.querySourceFeatures('stationLow',{sourceLayer:'standard_railway_text_stations_low'})];
   const found=m.queryRenderedFeatures({layers:ls});return {sourceNames:[...new Map(src.filter(f=>f.properties.id==='node-566997277').map(f=>[f.source+'/'+f.properties.id,{source:f.source,id:f.properties.id,name:f.properties.name,atlas_name:f.properties.atlas_name,atlas_language:f.properties.atlas_language,curated:f.properties.curated}])).values()],rendered:[...new Map(found.filter(f=>f.properties.id==='node-566997277').map(f=>[f.source+'/'+f.properties.id,{source:f.source,id:f.properties.id,layer:f.layer.id,name:f.properties.atlas_name,point:m.project(f.geometry.coordinates)}])).values()]};},curated);
  if(d.rendered.some(x=>x.id==='node-566997277'&&(!curated||x.source==='stationMajor'))){records.push(d);break;}
  await page.waitForTimeout(250);
 }
 assert.ok(records.length,'actual production station layer did not render station input');
 if(['candidate','ownership'].includes(fixtureVersion))assert.ok(layouts.some(x=>x.id==='node-566997277'&&(!curated||x.layer.startsWith('station-major-'))),'candidate did not qualify real plain station input');
 if(['candidate','ownership'].includes(fixtureVersion)&&['untyped','ordinary'].includes(scene))assert.equal(layouts.length,0,'unqualified control must use stock shape');
 await cv.screenshot({path:join(evidence,'ownership-language-'+fixtureVersion+'-'+anchor+'-'+scene+'.png')});
 const labels=async()=>await page.evaluate(()=>{
  const m=window.probeMap,lang=document.getElementById('language').value;
  const layers=m.getStyle().layers.filter(l=>l.type==='symbol'&&['stations','stationLow','stationMed','stationMajor'].includes(l.source)&&l.id.endsWith('-names')).map(l=>l.id);
  const sr=m.getStyle().sources.stationMajor?.data,raw=sr?.features?.filter(f=>f.properties.id==='node-566997277').map(f=>f.properties)??[];
  const rows=m.queryRenderedFeatures({layers}).filter(f=>f.properties.id==='node-566997277').map(f=>({source:f.source,id:f.properties.id,name:f.properties.atlas_name,language:f.properties.atlas_language,layer:f.layer.id}));
  const dots=m.queryRenderedFeatures({layers:['station-major-dots']}).filter(f=>f.properties.id==='node-566997277').length;
  const expr=m.getLayoutProperty('station-major-3-names','text-field');
  return {lang,rows,raw,dots,expr};
 });
 const setlang=async value=>await page.evaluate(v=>{let x=document.getElementById('language');x.value=v;x.dispatchEvent(new Event('change',{bubbles:true}));},value);
 const snapshots=[{stage:'local',...await labels()}];
 await setlang('en');
 await page.waitForFunction(()=>{let e=window.probeMap?.getLayoutProperty('station-major-3-names','text-field');return JSON.stringify(e??'').includes('"en"');},null,{timeout:20000});
 for(let i=0;i<8;i++){snapshots.push({stage:'pending-en',...await labels()});await page.waitForTimeout(150);}
 for(let i=0;i<80;i++){
  const x=await labels();if(x.rows.some(r=>r.source==='stationMajor'&&r.language==='en'&&r.name==='Ulaanbaatar English fixture')){snapshots.push({stage:'settled-en',...x});break;}
  await page.waitForTimeout(200);
 }
 const settled=snapshots.find(x=>x.stage==='settled-en');assert.ok(settled,'English translation did not reach curated labels');
 await cv.screenshot({path:join(evidence,'ownership-language-'+fixtureVersion+'-en.png')});
 await setlang('ja');
 await page.waitForFunction(()=>{let e=window.probeMap?.getLayoutProperty('station-major-3-names','text-field');return JSON.stringify(e??'').includes('"ja"');},null,{timeout:20000});
 for(let i=0;i<10;i++){snapshots.push({stage:'failed-ja',...await labels()});await page.waitForTimeout(250);}
 await cv.screenshot({path:join(evidence,'ownership-language-'+fixtureVersion+'-ja.png')});
 records.push({languageSnapshots:snapshots});
 console.log(JSON.stringify({records,requests:providerRequests.length,workerCount:workerInputs.length,errors}));
}finally{await writeFile(join(evidence,'ownership-language-'+fixtureVersion+'-'+anchor+'-'+scene+'.json'),JSON.stringify({records,providerRequests,workerInputs,layouts,claims,errors},null,2));await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
