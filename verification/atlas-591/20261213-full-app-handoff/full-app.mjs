import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {zxyToTileId} from 'pmtiles';
import {pmtilesBytesResponse} from '../../../scripts/pmtiles-browser-fixture.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {encodeBundle} from '../../../styles/tile-bundles.mjs';
import {launchBrowser} from '../../../scripts/browser.mjs'; 
import {installEmptyMapProviders} from '../../../scripts/browser-renderer-fixture.mjs';
import {serveAtlasAppFixture} from '../../../scripts/atlas-app-browser-fixture.mjs';
import {ormVectorFixture} from '../../../scripts/orm-vector-fixture.mjs';
import {instrument} from './instrument.mjs';
import {stageUntilPlacement} from '../generation-handoff/frame-publication.mjs';

function ownerOnce(code) {
 const count="let lost=0;\n        for(const id of ids)if(!zooms.some(z=>z[id]))lost++;";
 const apply="if(lost){a=true;(globalThis.__atlasUrgent??=[]).push([i.id,lost,performance.now()]);}";
 for(const k of [count,apply])assert.equal(code.split(k).length,2,k);
 return code.replace(count,"const lost=[];for(const id of ids)if(!zooms.some(z=>z[id]))lost.push(id);")
 .replace(apply,`if(lost.length){
   this.__atlasRefreshedOwners??=new WeakMap;
   const old=this.placement;
   let pending=this.__atlasRefreshedOwners.get(old);
   if(!pending)this.__atlasRefreshedOwners.set(old,pending=new Set);
   let firstLoss=false;
   for(const id of lost) {
     const key=i.id+':'+id;
     if(!pending.has(key)){pending.add(key);firstLoss=true;}
   }
   if(firstLoss){
     a=true;
     (globalThis.__atlasUrgent??=[]).push([i.id,lost.length,performance.now()]);
   }
 }`);
}
const sha=b=>createHash('sha256').update(b).digest('hex'), baseCode=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js');
const configuredArm=process.env.ATLAS_VARIANT??'base';
const arm=configuredArm==='guarded'?'guarded-refresh':configuredArm==='unguarded'?'guarded-owner-once':configuredArm;
let patch=arm==='base'?baseCode:Buffer.from(arm==='guarded-owner-once'?ownerOnce(instrument(baseCode.toString(),true,true,true)):instrument(baseCode.toString(),true,true,true));
if(arm==='staged-frame')patch=Buffer.from(stageUntilPlacement(patch.toString()));
// Observe whether bucket changes landed inside a not-yet-committed pass.
function watchBuckets(code) {
 const key="const o=this.crossTileSymbolIndex.addLayer(i,n[i.source],e.center.lng);r||(r=o);";
 assert.equal(code.split(key).length,2);
 const limit=/([A-Za-z_$][\w$]*)=\(\)=>!this\._forceFullPlacement&&([A-Za-z_$][\w$]*\(\)-[A-Za-z_$][\w$]*>2)/g;
 const matches=[...code.matchAll(limit)];
 assert.equal(matches.length,1,'expected exactly one native placement time check');
 const point='z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;';
 assert.equal(code.split(point).length,2);
 return code.replace(limit,"$1=()=>!this._forceFullPlacement&&(globalThis.__atlasShouldHoldPass?.(this)===true||$2)")
 .replace(point,point+"if(globalThis.__atlasOverlapPhase){(this.__atlasFixturePlacedLayers??=new Set).add(a.layers[0].id);}")
 .replace(key,key+`if(globalThis.__atlasOverlapPhase==='compatible-natural'||globalThis.__atlasOverlapPhase==='overlap-paced'||globalThis.__atlasOverlapPhase==='repeat-independent')
    globalThis.__atlasObserveDrawableCandidates?.(i,n[i.source]??[]);
  if(o&&globalThis.__atlasOverlapPhase){
    const pass=this.pauseablePlacement,w=globalThis.__atlasFixtureWrite;
    const state={phase:globalThis.__atlasOverlapPhase,layer:i.id,active:!!pass&&!pass.isDone(),alreadyPlaced:pass?.placement?.__atlasFixturePlacedLayers?.has(i.id)??false,at:performance.now(),attemptToken:w?.token??null,renderableTiles:(n[i.source]??[]).map(t=>String(t.tileID?.key??t.tileID??''))};
    if(w&&w.committed===this.placement&&i.id===w.layer&&state.active&&
        (w.ordinal>1||(w.pass===pass&&state.alreadyPlaced))){
      state.sameActivePass=w.pass===pass;
      const byZoom=this.crossTileSymbolIndex.layerIndexes[i.id]?.usedCrossTileIDs;
      if(this.placement?.__atlasStationOwners?.get(w.identity)===w.owner&&!Object.values(byZoom??{}).some(z=>z[w.owner])){
        Object.assign(state,{identity:w.identity,token:w.token,generation:w.generation,lostOwner:w.owner});
        w.observed=true;
      }
    }
    (globalThis.__atlasBucketChanges??=[]).push(state);
  }`);
}
patch=Buffer.from(watchBuckets(patch.toString()));
// Collect the actual layout decision at the native entry point. Never run a
// counterfactual placement against the live collision index or change its order.
function watchAdmission(code){
 const start=code.indexOf('placeLayerBucketPart(e,i,o){');
 const end=code.indexOf('storeCollisionData(e,t,i,o,a,r){',start);
 assert(start>0&&end>start);
 let part=code.slice(start,end);
 function replace(old,next){assert.equal(part.split(old).length,2,old);part=part.replace(old,next);}
 const entry='z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;';
 replace(entry,`z=(e,d,b)=>{var P,z;
   const atlasAdmission=globalThis.__atlasBeginAdmission?.(this,a,e,I);
   if(i[e.crossTileID]){if(atlasAdmission)atlasAdmission.decision='native-seen';return;}`);
 const alias='this.placements[e.crossTileID]=new dt(!1,!1,!0);';
 if(part.includes(alias))replace(alias,`if(atlasAdmission){atlasAdmission.decision='typed-owner';atlasAdmission.owner=atlasKeys.map(k=>this.__atlasStationOwners.get(k)).find(x=>x!==undefined)??null;}`+alias);
 const fade='if(u)return void(this.placements[e.crossTileID]=new dt(!1,!1,!1));';
 replace(fade,`if(u){if(atlasAdmission)atlasAdmission.decision='fade-only';return void(this.placements[e.crossTileID]=new dt(!1,!1,!1));}
 if(atlasAdmission)this.collisionIndex.__atlasFixtureBoxWitness=atlasAdmission.boxes;`);
 const done='const q=D&&j.placeable;';
 replace(done,`if(atlasAdmission){
   this.collisionIndex.__atlasFixtureBoxWitness=null;
   Object.assign(atlasAdmission,{decision:(R||C)&&!B?.occluded?'accepted':'native-rejected',
     offscreen:!!A,occluded:!!B?.occluded,textCollisionMode:g});
 } const q=D&&j.placeable;`);
 code=code.slice(0,start)+part+code.slice(end);
 const grid='b||"always"!==t&&this.grid.hitTest(m,f,g,v,t,l)?';
 assert.equal(code.split(grid).length,2);
 return code.replace('return b||(b=d.perspectiveRatio<this.perspectiveRatioCutoff),b||(b=!this.isInsideGrid(m,f,g,v)),'+grid,
 `b||(b=d.perspectiveRatio<this.perspectiveRatioCutoff),b||(b=!this.isInsideGrid(m,f,g,v));
  const atlasGridHit=!b&&"always"!==t&&this.grid.hitTest(m,f,g,v,t,l);
  this.__atlasFixtureBoxWitness?.push(b?(x?'occluded':'outside-grid-or-perspective'):atlasGridHit?'grid-collision':'available');
  return b||atlasGridHit?`);
}
patch=Buffer.from(watchAdmission(patch.toString()));
const worldStyle=JSON.parse(await readFile('styles/world.style.json','utf8')),
 baseIntegrity=await readFile('styles/map-controls.mjs','utf8');
assert.equal(baseIntegrity.split(sha(baseCode)).length,2);
const center=[15,15], curated=[15.035,15.28], provider=[15.045,14.72], other=[16.13,14.72], marker=[15.03,15.02];
const id='node-97002', id2='node-97003', id3='node-97004';
const common={feature:'station',state:'present',station:'train',station_size:'normal'};
const point=(at,p)=>({type:'Feature',properties:p,geometry:{type:'Point',coordinates:at}});
const collection=(...features)=>({type:'FeatureCollection',features});
const hubs=collection({...point(curated,{id,osm_ids:id,osm_type:'node',osm_id:97002,tier:6,rank:1,...common}),id:97002});
worldStyle.sources.stationMajor.data=hubs;
for(const layer of worldStyle.layers){
 if(layer.type==='symbol'&&['stationMajor','stationLow','stationMed','stations'].includes(layer.source))
   { layer.metadata={...layer.metadata,'atlas:station-placement':true}; layer.paint={...layer.paint,'text-color':layer.source==='stationMajor'?['case',['==',['get','fixture_replay_witness'],true],'#00e6ff','#00ff25']:'#f900ec','text-halo-width':0}; }
}
const index=v=>geojsonvt(v,{maxZoom:16,indexMaxZoom:6,extent:4096,buffer:64,tolerance:0});
const low=index(collection(point(provider,{id:id3,osm_ids:id3+';'+id,name:'Central',...common}),point(other,{id:id2,name:'Central',...common})));
const high=index(collection(point(curated,{id,name:'Central',...common}),point(other,{id:id2,name:'Central',...common})));
const stationGrid=index(collection(point(marker,{id,osm_id:'97002',osm_type:'node',name:'Central',...common})));
const tileAt=(at,z)=>{const [lon,lat]=at,n=2**z;return [Math.floor((lon+180)/360*n),Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n)];};
const fallbackIndex=index(collection(point(provider,{id:id3,class:'railway',subclass:'station',name:'Fallback Central'}),point(other,{id:id2,class:'railway',subclass:'station',name:'Other Central'})));
const fallbackInputs=[...new Set([provider,other].map(at=>[8,...tileAt(at,8)].join('/')))].map(k=>{
 const [,x,y]=k.split('/').map(Number);
 const tile=gzipSync(vtpbf.fromGeojsonVt({poi:fallbackIndex.getTile(8,x,y)},{version:2,extent:4096}));
 return {id:zxyToTileId(8,x,y),tile};
}).sort((a,b)=>a.id-b.id);
const varint=n=>{const b=[];while(n>=128){b.push(n%128+128);n=Math.floor(n/128);}b.push(n);return b;};
const rootDir=Buffer.from([...varint(fallbackInputs.length),
 ...fallbackInputs.flatMap((r,i)=>varint(r.id-(fallbackInputs[i-1]?.id??0))),
 ...fallbackInputs.flatMap(()=>varint(1)),
 ...fallbackInputs.flatMap(r=>varint(r.tile.length)),
 ...fallbackInputs.flatMap((_,i)=>varint(i===0?1:0))]);
const md=Buffer.from(JSON.stringify({vector_layers:[{id:'poi',fields:{class:'String',subclass:'String',name:'String'}}]}));
const tileBytes=Buffer.concat(fallbackInputs.map(x=>x.tile)), header=Buffer.alloc(127), tileStart=127+rootDir.length+md.length;
header.write('PMTiles');header[7]=3;
for(const [offset,value] of [[8,127],[16,rootDir.length],[24,127+rootDir.length],[32,md.length],[40,tileStart],[48,0],[56,tileStart],[64,tileBytes.length],[72,fallbackInputs.length],[80,fallbackInputs.length],[88,fallbackInputs.length]])header.writeBigUInt64LE(BigInt(value),offset);
header[96]=1;header[97]=1;header[98]=2;header[99]=1;header[100]=0;header[101]=8;
for(const [off,val] of [[102,-180],[106,-85],[110,180],[114,85]])header.writeInt32LE(val*1e7,off);
const fallbackArchive=Buffer.concat([header,rootDir,md,tileBytes]);
const parent=[];
for(let z=3;z<=7;z++){
 const [x,y]=tileAt(marker,z);const tile=stationGrid.getTile(z,x,y);
 assert(tile?.features.length);
 parent.push([`${z}/${x}/${y}`,vtpbf.fromGeojsonVt({atlas_station_points:tile},{version:2,extent:4096})]);
}
const stationFile=gzipSync(encodeBundle(new Map(parent))), parentID=tileAt(marker,3).join('/');
const manifest={complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,stations:1,tiles:parent.length,bundles:1,polar:0,pendingRegions:0,completedRegions:32};
const server=await serveAtlasAppFixture(), base=server.origin+'/', browser=await launchBrowser({engine:'chromium',executablePath:process.env.CHROMIUM_EXECUTABLE});
const glyph=await readFile('tests/fixtures/browser-glyphs/0-255.pbf'), rows=[];
try{
 for(const test of (process.env.ATLAS_CASES??'healthy,provider-high-fail,healthy-dense').split(',')){
  try {
  const page=await browser.newPage({viewport:{width:1320,height:760},serviceWorkers:'block'});
  const context=page.context(), errors=[], network=[];
  await installEmptyMapProviders(context,base,{firstParty:'network'});
  await page.route('https://tuiles.enliberte.fr/planet.pmtiles',r=>r.fulfill(pmtilesBytesResponse(fallbackArchive,r.request().headers().range,'atlas-synthetic-poi-for-station-fallback')));
  await context.addInitScript(()=>{
   sessionStorage.setItem('atlas_manual_projection','mercator');
   const g=HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext=function(type,o){return g.call(this,type,/^webgl2?$/.test(type)?{...o,preserveDrawingBuffer:true}:o);};
  });
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/world.style.json',r=>r.fulfill({json:worldStyle}));
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/major-stations.geojson',r=>r.fulfill({json:hubs}));
  {
   await page.route(u=>u.href.startsWith(base)&&u.pathname==='/map-controls.mjs',r=>r.fulfill({contentType:'text/javascript',body:baseIntegrity.replace(sha(baseCode),sha(patch))}));
   await page.route(u=>u.href.startsWith(base)&&u.pathname==='/vendor/maplibre-gl-5.24.0-atlas.10.js',r=>r.fulfill({contentType:'text/javascript',body:patch}));
  }
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/data/station-points/manifest.json',r=>r.fulfill({json:manifest}));
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/data/station-points/index.json',r=>r.fulfill({json:{zoom:3,bundles:[parentID]}}));
  await page.route(u=>u.href.startsWith(base)&&u.pathname===`/data/station-points/3/${parentID}.bundle.gz`,r=>r.fulfill({contentType:'application/octet-stream',body:stationFile}));
  await page.route(u=>u.hostname!=='127.0.0.1'&&u.pathname.includes('/fonts/'),r=>r.fulfill({contentType:'application/x-protobuf',body:glyph}));
  await page.route('https://openrailwaymap.app/**',async r=>{
   const u=new URL(r.request().url()), path=u.pathname;
   const res=ormVectorFixture(path,{standard_railway_text_stations_low:low,standard_railway_text_stations_med:low,
     standard_railway_text_stations:test!=='provider-high-fail'?high:undefined},undefined,{emptyLayers:true});
   if(!res)return r.fallback();
   const [,layers,tileZoom]=path.split('/');
   if(layers?.split(',').includes('standard_railway_text_stations')&&Number(tileZoom)>=8){
     network.push(['high-pending',path]); await new Promise(yes=>setTimeout(yes,600));
     if(test==='provider-high-fail'){network.push(['high-503',path]); return r.fulfill({status:503,body:'fixture unavailable'});}
   }
   network.push([path,res.body.length]);
   return r.fulfill(res);
  });
  await page.goto(base+'?mode=infrastructure&background=map&language=en&detail=0&stations=1&names=0&relief=0&inactive=0&trackCounts=0&transport=0&destinations=0&constraints=0#6.7/15/15',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('body[data-map-ready="true"]',{state:'attached',timeout:15000});
  await page.evaluate(async()=>{window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;});
  await page.evaluate(()=>{const m=window.fixtureMap;for(const l of m.getStyle().layers){if(l.metadata?.['atlas:station-placement']){m.setPaintProperty(l.id,'text-color',l.source==='stationMajor'?['case',['==',['get','fixture_replay_witness'],true],'#00e6ff','#00ff25']:'#f900ec');m.setPaintProperty(l.id,'text-halo-width',0);}else if(l.id==='station-basemap-fallback-names'){m.setPaintProperty(l.id,'text-color','#f57900');m.setPaintProperty(l.id,'text-halo-width',0);}}});
  if(test==='healthy-dense'){
   await page.evaluate(async()=>{
    const m=window.fixtureMap;
    const features=Array.from({length:4160},(_,i)=>({type:'Feature',geometry:{type:'Point',coordinates:[12.15+0.058*(i%65),15.72+0.038*Math.floor(i/65)]},properties:{n:'Background '+i}}));
    const src='fixture-dense-background';m.addSource(src,{type:'geojson',data:{type:'FeatureCollection',features}});
    m.addLayer({id:src,type:'symbol',source:src,layout:{'text-field':['get','n'],'text-font':['DejaVu Sans Book'],'text-size':11,'text-padding':1},paint:{'text-color':'#456789'}},'station-major-6-names');
   });
   await page.waitForFunction(()=>window.fixtureMap.queryRenderedFeatures({layers:['fixture-dense-background']}).length>35,null,{timeout:12000});
  }
  const state=()=>page.evaluate(({id,id2,id3,curated,provider,marker,other})=>{
    const m=window.fixtureMap,z=m.getZoom(), style=m.getStyle(), q=m.queryRenderedFeatures(),
      names=q.filter(f=>([id,id2,id3].includes(f.properties.id))&&style.layers.find(l=>l.id===f.layer.id)?.type==='symbol');
    const visible=names.map(f=>[f.properties.id,f.source,f.layer.id,f.properties.atlas_name||f.properties.name]);
    const dots=m.getLayer('station-world-dots')?m.queryRenderedFeatures({layers:['station-world-dots']}).map(f=>f.properties.id):[];
    const gl=m.getCanvas().getContext('webgl2');
    const pix=(pos,isMajor=false)=>{const {x,y}=m.project(pos);const a=new Uint8Array(81*39*4);gl.readPixels(Math.floor(x)-40,gl.drawingBufferHeight-Math.floor(y)-19,81,39,gl.RGBA,gl.UNSIGNED_BYTE,a);let n=0;for(let i=0;i<a.length;i+=4)if(isMajor==='fallback' ? a[i]>150&&a[i+1]>50&&a[i+1]<175&&a[i+2]<45&&a[i]>a[i+1]+35 : isMajor==='witness' ? a[i+2]>170&&a[i+1]>130&&a[i+2]>a[i]+100&&a[i+1]>a[i]+90 : isMajor ? a[i+1]>130&&a[i+1]>a[i]+65&&a[i+1]>a[i+2]+45 : a[i]>135&&a[i+2]>110&&a[i]>a[i+1]+50&&a[i+2]>a[i+1]+45)n++;return n;};
    const paint=style.layers.filter(l=>l.metadata?.['atlas:station-placement']).map(l=>[l.id,l.source,l.paint?.['text-color']]);
    const fallback=q.filter(f=>f.layer.id==='station-basemap-fallback-names').map(f=>f.properties.name);
    return {z,visible,dots,paint,fallback,pixels:{curated:pix(curated,true),provider:pix(provider),providerAtCurated:pix(curated),neighbour:pix(other),fallback:pix(provider,'fallback'),fallbackNeighbour:pix(other,'fallback')},ready:m.isStyleLoaded()};
  },{id,id2,id3,curated,provider,marker,other});
  await page.waitForFunction(id2=>window.fixtureMap?.queryRenderedFeatures().some(f=>f.layer.type==='symbol'&&f.properties.id===id2),id2,{timeout:10000});
  const during=await state();
  if(test!=='provider-high-fail')await page.waitForFunction(id=>window.fixtureMap.querySourceFeatures('stationMajor').some(f=>f.properties.id===id&&f.properties.atlas_name),id,{timeout:10000});
  await page.waitForTimeout(1000);
  const cold=await state();
  await page.evaluate(()=>window.fixtureMap.jumpTo({zoom:7.15}));
  await page.waitForTimeout(1000);const upper=await state();
  await page.evaluate(()=>window.fixtureMap.jumpTo({zoom:6.7}));
  await page.waitForTimeout(1000);const back=await state();
  const lifecycle=await page.evaluate(async ({id,id2,id3,curated,provider,other,test,arm})=>{
    const map=window.fixtureMap,src=map.getSource('stationMajor');
    const orig=src.serialize().data;
    if(!orig||orig.type!=='FeatureCollection'||(test!=='provider-high-fail'&&!orig.features.some(f=>f.properties.id===id&&f.properties.atlas_name)))throw new Error('Not the real localized data');
    const placementMs=[], nativeUpdate=map.style._updatePlacement, passReplacements=[];
    const passProto=Object.getPrototypeOf(map.style.pauseablePlacement), nativeContinue=passProto.continuePlacement;
    let phase='steady', slicedFrames=0, activeSends=0, releaseAt=0;
    const handoffWrites=[], sourceTrace=[], independentWrites=[];
    const recordSource=e=>{
      const w=globalThis.__atlasFixtureWrite;
      if(phase!=='overlap-paced'||!w||e.sourceId!=='stationMajor'||sourceTrace.length>=180)return;
      sourceTrace.push({token:w.token,at:performance.now(),stage:'source-event',type:e.sourceDataType??null,tile:String(e.coord?.key??''),loaded:e.isSourceLoaded===true});
    };
    map.on('sourcedata',recordSource);
    const targetLayer='station-major-6-names', identity='0/'+id;
    const generations=new WeakMap();
    let generationSeq=0;
    let repeatedCommitted=false;
    const repeatAcknowledged=[];
    const stationOwner=pass=>{
      const id=pass?.placement?.__atlasStationOwners?.get(identity);
      return pass?.placement?.__atlasOwnerIds?.get(targetLayer)?.has(id)?id:null;
    };
    globalThis.__atlasShouldHoldPass=pass=>{
      if(phase!=='overlap-paced'||arm==='base'||!(performance.now()<releaseAt))return false;
      const state=globalThis.__atlasFixtureWrite;
      if(state) {
        // Keep the former committed generation in use while three independent
        // source writes reach the native layer, irrespective of pass restarts.
        // Still release on a commit change or watchdog expiry.
        if(state.committed!==map.style.placement)return false;
        return !(state.ordinal===3&&state.observed);
      }
      const owner=stationOwner(pass);
      return owner!=null&&map.style.placement?.__atlasStationOwners?.get(identity)===owner;
    };
    // Deliberately defer continuation in one separately labelled test phase.
    // This is fixture pressure, not a production budget or effect estimate.
    passProto.continuePlacement=function(...args){
      const write=globalThis.__atlasFixtureWrite;
      // A candidate-induced replacement sets the constructed pass's own
      // force flag, even when the outer renderer call's input flag was false.
      // Native time-slicing then ignores shouldHoldPass. Hold this fixture
      // continuation itself until the last source change reaches the layer.
      // Hold the comparable old incremental pass, not the candidate's explicitly
      // synchronous transaction. It may commit after only one paced write;
      // measure repeat coverage separately rather than calling it equivalent.
      if(map.style.__atlasAtomicPublishing!==true&&phase==='overlap-paced'&&write&&performance.now()<releaseAt&&
         write.committed===map.style.placement&&
         (write.ordinal<3||!write.observed))return;
      const beforeIndex=this._currentPlacementIndex, b=this._inProgressLayer;
      const before=[b?._currentTileIndex,b?._currentPartIndex];
      const result=nativeContinue.apply(this,args);
      if(phase==='overlap-paced'&&!this._forceFullPlacement&&performance.now()<releaseAt&&!this.isDone()){
        const after=this._inProgressLayer;
        if(beforeIndex!==this._currentPlacementIndex||before[0]!==after?._currentTileIndex||before[1]!==after?._currentPartIndex)
          slicedFrames++;
      }
      return result;
    };
    map.style._updatePlacement=function(...args){
      const start=performance.now(),before=this.pauseablePlacement, active=!!before&&!before.isDone();
      candidateMap=new Map;
      try{return nativeUpdate.apply(this,args);}finally{
        placementMs.push([phase,performance.now()-start]);
        if(active&&this.pauseablePlacement!==before)passReplacements.push({phase,at:performance.now(),nativeForce:!!args[4],
          repeatToken:globalThis.__atlasFixtureWrite?.token??null,constructedForce:this.pauseablePlacement?._forceFullPlacement===true});
      }
    };
    const denseDrawn=map.getLayer('fixture-dense-background')?map.queryRenderedFeatures({layers:['fixture-dense-background']}).length:0;
    const wantedLayers=new Set(map.getStyle().layers.filter(l=>l.metadata?.['atlas:station-placement']&&l.type==='symbol').map(l=>l.id));
    let candidateMap=new Map;
    const watchedBuckets=new WeakMap();
    const sameStation=v=>[v.id,...String(v.osm_ids??'').split(';')]
      .some(key=>key===id||(typeof key==='string'&&key.startsWith(id+'-')));
    // Copy primitive evidence only; never retain native bucket/texture ownership.
    globalThis.__atlasObserveDrawableCandidates=(layer,tiles)=>{
      if(!wantedLayers.has(layer.id))return;
      for(const tile of tiles){
        const b=tile.getBucket(layer),fi=tile.latestFeatureIndex;
        if(!b?.symbolInstances||!fi||b.layerIds[0]!==layer.id)continue;
        let hits=watchedBuckets.get(b);
        if(!hits){
          const vt=fi.loadVTLayers()[fi.sourceLayerCoder.decode(b.sourceLayerIndex)];
          hits=[];
          if(vt)for(let n=0;n<b.symbolInstances.length;n++){
            const instance=b.symbolInstances.get(n), f=vt.feature(instance.featureIndex)?.properties;
            if(f&&sameStation(f))hits.push({index:n,text:f.atlas_name||f.name||null});
          }
          watchedBuckets.set(b,hits);
        }
        for(const hit of hits){
          const instance=b.symbolInstances.get(hit.index);
          const tileKey=String(tile.tileID.key);
          candidateMap.set(layer.id+'/'+tileKey+'/'+hit.index,
            {layer:layer.id,source:layer.source,wrap:tile.tileID.wrap,tile:tileKey,id:instance.crossTileID,text:hit.text});
        }
      }
    };
    const admissionByPlacement=new WeakMap(), decisionFeatures=new WeakMap();
    globalThis.__atlasBeginAdmission=(placement,bucket,instance,tile)=>{
      if(!wantedLayers.has(bucket.layerIds[0])||!['empty','provider-control-blocked','provider-control-unblocked','compatible-natural','overlap-natural','overlap-paced','overlap-paced-restore','repeat-independent'].includes(phase))return;
      let match=decisionFeatures.get(bucket);
      if(!match){match=new Map;decisionFeatures.set(bucket,match);}
      if(!match.has(instance.featureIndex)){
        const q=placement.retainedQueryData[bucket.bucketInstanceId], f=q.featureIndex;
        const props=f.loadVTLayers()[f.sourceLayerCoder.decode(q.sourceLayerIndex)]?.feature(instance.featureIndex)?.properties;
        match.set(instance.featureIndex,!!props&&sameStation(props));
      }
      if(!match.get(instance.featureIndex))return;
      let entries=admissionByPlacement.get(placement);
      if(!entries){entries=new Map;admissionByPlacement.set(placement,entries);}
      const layer=bucket.layerIds[0], tileKey=String(tile.key);
      const sample={layer,tile:tileKey,wrap:tile.wrap,id:instance.crossTileID,decision:'entered',boxes:[]};
      entries.set(layer+'/'+tileKey+'/'+instance.crossTileID+'/'+entries.size,sample);
      return sample;
    };
    const admissionFor=placement=>[...admissionByPlacement.get(placement)?.values()??[]];
    const frames=[], gl=map.getCanvas().getContext('webgl2'), witnessPos=[curated[0]+0.37,curated[1]+0.29];
    const pix=(pos,isMajor=false)=>{const {x,y}=map.project(pos), w=121,h=53;const a=new Uint8Array(w*h*4);gl.readPixels(Math.floor(x)-60,gl.drawingBufferHeight-Math.floor(y)-26,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);let n=0;for(let i=0;i<a.length;i+=4)if(isMajor==='fallback' ? a[i]>150&&a[i+1]>50&&a[i+1]<175&&a[i+2]<45&&a[i]>a[i+1]+35 : isMajor==='witness' ? a[i+2]>170&&a[i+1]>130&&a[i+2]>a[i]+100&&a[i+1]>a[i]+90 : isMajor ? a[i+1]>130&&a[i+1]>a[i]+65&&a[i+1]>a[i+2]+45 : a[i]>135&&a[i+2]>110&&a[i]>a[i+1]+50&&a[i+2]>a[i+1]+45)n++;return n;};
    const take=()=>{
      const rows=map.queryRenderedFeatures().filter(f=>f.layer.type==='symbol'&&[id,id2,id3].includes(f.properties.id));
      frames.push({phase,ms:performance.now(),providers:map.querySourceFeatures('stations').filter(f=>f.properties.id===id||String(f.properties.osm_ids??'').split(';').includes(id)).length,
        names:rows.map(f=>[f.source,f.properties.id,f.properties.osm_ids??null]),fallback:map.queryRenderedFeatures().filter(f=>f.layer.id==='station-basemap-fallback-names').map(f=>f.properties.name),projected:[curated,provider,other].map(at=>((p)=>[p.x,p.y])(map.project(at))),pixels:{curated:pix(curated,true),provider:pix(provider),providerAtCurated:pix(curated),neighbour:pix(other),fallback:pix(provider,'fallback'),fallbackNeighbour:pix(other,'fallback'),fixtureWitness:pix(witnessPos,'witness')}, owners:map.style.placement?.__atlasStationOwners?[...map.style.placement.__atlasStationOwners]:[],preferred:map.querySourceFeatures('stationMajor').filter(f=>f.properties.id===id&&f.properties.atlas_name).length,
        urgent:globalThis.__atlasUrgent?.length??0,
        admission:{active:admissionFor(map.style.pauseablePlacement?.placement),
          activePending:!!map.style.pauseablePlacement&&!map.style.pauseablePlacement.isDone(),
          committed:admissionFor(map.style.placement)},
        renderable:['compatible-natural','overlap-paced','repeat-independent'].includes(phase)?[...candidateMap.values()].map(c=>{
          const p=map.style.placement;
          const opacity=p?.opacities?.[c.id]?.text;
          return {...c,committedText:p?.placements?.[c.id]?.text??false,
            opacity:opacity?{placed:opacity.placed,opacity:opacity.opacity}:null};
        }):null});
    };
    map.on('render',take);
    async function record(name,cb,ms=700){phase=name;globalThis.__atlasOverlapPhase=name;cb();const start=performance.now();await new Promise(done=>{
       const tick=()=>{if(performance.now()-start>=ms){done();return;}map.triggerRepaint();requestAnimationFrame(tick);};tick();
    });}
    await record('steady',()=>{});
    await record('empty',()=>src.setData({type:'FeatureCollection',features:[]}));
    await record('restore',()=>src.setData(orig));
    await record('rapid',()=>{src.setData({type:'FeatureCollection',features:[]});setTimeout(()=>src.setData(orig),65);});
    await record('zoom-provider-threshold',()=>map.jumpTo({zoom:8.1}),5000);
    await record('zoom-return',()=>map.jumpTo({zoom:6.7}),1000);
    if(test==='healthy-dense'){
      const empty={type:'FeatureCollection',features:[]};
      const relabel=structuredClone(orig);
      for(const ft of relabel.features)if(ft.properties.id===id)
        ft.properties.atlas_name='Central East';
      // An ordinary same-ID, same-anchor source update, not a withdrawal.
      // Do not force placement, sleep for a chosen collision boundary, or hold a pass.
      await record('compatible-natural',()=>src.setData(relabel),2200);
      await record('compatible-restore',()=>src.setData(orig),900);
      await record('overlap-natural',()=>{
        src.setData(empty);
        setTimeout(()=>src.setData(orig),72);
        setTimeout(()=>src.setData(empty),136);
        setTimeout(()=>src.setData(orig),219);
      },1300);
      if(arm!=='base'){
        await record('overlap-paced',()=>{
          releaseAt=performance.now()+5500; // Harness watchdog, not a production timer.
          // Start native placement with a tiny camera move.
          const c=map.getCenter();
          map.jumpTo({center:[c.lng+0.00035,c.lat]});
          let priorCommit=null, formerOwner=null;
          const seek=()=>{
            if(phase!=='overlap-paced'||performance.now()>=releaseAt-650)return;
            const pass=map.style.pauseablePlacement, commit=map.style.placement;
            const prior=globalThis.__atlasFixtureWrite;
            if(prior&&!prior.sourceVisible&&sourceTrace.length<180){
              const matches=map.querySourceFeatures('stationMajor').filter(f=>f.properties.atlas_name===prior.witness&&f.properties.tier===6);
              if(matches.length){
                prior.sourceVisible=true;
                sourceTrace.push({token:prior.token,stage:'query-source',type:'fixture-witness',at:performance.now(),matches:matches.length});
              }
            }
            if(prior?.observed&&!repeatAcknowledged.includes(prior.token))repeatAcknowledged.push(prior.token);
            if(repeatAcknowledged.length===3){repeatedCommitted=priorCommit===prior.committed;return;}
            const ordinal=handoffWrites.length+1;
            const eligible=ordinal===1
              ? pass&&!pass.isDone()&&stationOwner(pass)!=null&&commit?.__atlasStationOwners?.get(identity)===stationOwner(pass)
              : prior?.observed&&pass&&!pass.isDone()&&commit===priorCommit;
            if(eligible&&ordinal<=3) {
              if(ordinal===1){priorCommit=commit; formerOwner=stationOwner(pass);}
              let generation=generations.get(commit);
              if(generation===undefined){generation=++generationSeq;generations.set(commit,generation);}
              const write={phase,layer:targetLayer,identity,token:handoffWrites.length+1,ordinal,generation,
                owner:formerOwner,at:performance.now(),alreadyPlaced:stationOwner(pass)===formerOwner,witness:'Replay witness '+ordinal};
              handoffWrites.push(write);
              globalThis.__atlasFixtureWrite={...write,pass,committed:commit,observed:false};
              activeSends++;
              // Change the same source's real native layer each time, retaining
              // loss of its old target. Only unrelated typed IDs vary.
              const template=orig.features.find(f=>f.properties.id===id);
              const otherId=97100+ordinal;
              const unrelated=[{...template,type:'Feature',id:otherId,
                geometry:{type:'Point',coordinates:witnessPos},
                properties:{...template?.properties,id:'node-'+otherId,osm_ids:'node-'+otherId,osm_id:otherId,
                  tier:6,rank:1,feature:'station',station:'train',atlas_name:write.witness,fixture_replay_witness:true}}];
              src.setData({type:'FeatureCollection',features:unrelated});
            }
            map.triggerRepaint();requestAnimationFrame(seek);
          };
          requestAnimationFrame(seek);
        },6500);
        globalThis.__atlasFixtureWrite=null;
        await record('overlap-paced-restore',()=>src.setData(orig),900);
      }
      // Repeat after ordinary source visibility, regardless of which placement
      // object happens to be committed. Same witness IDs/data for both arms.
      // This is an independent case, not a replacement for the held-pass control.
      await record('repeat-independent',()=>{
        const template=orig.features.find(f=>f.properties.id===id);
        const started=performance.now();
        const next=()=>{
          if(phase!=='repeat-independent'||performance.now()-started>=7600)return;
          let w=independentWrites.at(-1);
          if(w&&!w.visibleAt){
            const seen=map.querySourceFeatures('stationMajor').some(f=>f.properties.id===w.id);
            if(seen){w.visibleAt=performance.now();w.queryPresent=true;}
          }
          if(independentWrites.length===3&&w?.visibleAt)return;
          if(!w||w.visibleAt){
            const ordinal=independentWrites.length+1;
            const otherId=97200+ordinal;
            w={id:'node-'+otherId,submittedAt:performance.now(),visibleAt:null};
            independentWrites.push(w);
            src.setData({type:'FeatureCollection',features:[
              {...template,id:otherId,geometry:{type:'Point',coordinates:witnessPos},
               properties:{...template.properties,id:w.id,osm_ids:w.id,osm_id:otherId,
                atlas_name:'Independent witness '+ordinal,fixture_replay_witness:true}}
            ]});
          }
          map.triggerRepaint(); requestAnimationFrame(next);
        };
        requestAnimationFrame(next);
      },8300);
      await record('repeat-independent-restore',()=>src.setData(orig),850);
      // In a separate, normal placement phase, force a known stationary grid
      // blocker and remove it again, without holding or restarting placement.
      await record('provider-control-blocked',()=>{
        src.setData(empty);
        const blocker='fixture-admission-control';
        map.addSource(blocker,{type:'geojson',data:{type:'FeatureCollection',features:[
          {type:'Feature',geometry:{type:'Point',coordinates:provider},properties:{}}]}});
        map.addLayer({id:blocker,source:blocker,type:'symbol',
          layout:{'text-field':'Central collision control','text-font':['Noto Sans Bold'],
            'text-size':23,'text-padding':25,'text-allow-overlap':true,'text-ignore-placement':false},
          paint:{'text-color':'#79b9f5','text-halo-width':0}});
      },1300);
      await record('provider-control-unblocked',()=>{map.removeLayer('fixture-admission-control');map.removeSource('fixture-admission-control');},1200);
      await record('provider-control-restore',()=>src.setData(orig),500);
    }
    globalThis.__atlasOverlapPhase=null;
    globalThis.__atlasFixtureWrite=null;
    globalThis.__atlasShouldHoldPass=null;
    globalThis.__atlasObserveDrawableCandidates=null;
    globalThis.__atlasBeginAdmission=null;
    map.off('render',take);
    passProto.continuePlacement=nativeContinue;
    map.style._updatePlacement=nativeUpdate;
    map.off('sourcedata',recordSource);
    return {denseDrawn,placementMs,frames,slicedFrames,activeSends,handoffWrites,sourceTrace,repeatedCommitted,repeatAcknowledged,passReplacements,bucketChanges:globalThis.__atlasBucketChanges??[],transitions:globalThis.__atlasOwnerTransitions??[],forced:globalThis.__atlasUrgent??[],publications:globalThis.__atlasPublicationFrames??[],independentWrites};
  },{id,id2,id3,curated,provider,other,test,arm});
  rows.push({test,during,cold,upper,back,network,errors,lifecycle});
 console.log(JSON.stringify({arm,test,during,cold,upper,back,errors}));
  await context.close();
  } catch(error){rows.push({test,fixtureError:String(error),stack:error.stack.split('\n').slice(0,5)});}
 }
 await writeFile(`label-evidence/full-app-${arm}.json`,JSON.stringify({arm,base:sha(baseCode),lib:sha(patch),rows},null,2)+'\n');
}finally{await browser.close();await server.close();}
if(rows.some(r=>r.fixtureError))process.exitCode=1;

