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
const sha=b=>createHash('sha256').update(b).digest('hex');
const baseCode=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js');
assert.equal(sha(baseCode),'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
const worldStyle=JSON.parse(await readFile('styles/world.style.json','utf8')),
 baseIntegrity=await readFile('styles/map-controls.mjs','utf8');
assert.equal(baseIntegrity.split(sha(baseCode)).length,2);
const center=[15,15], curated=[15.035,15.28], provider=[15.045,14.72], other=[15.86,14.72], marker=[15.03,15.02];
const id='node-97002', id2='node-97003', id3='node-97004';
const common={feature:'station',state:'present',station:'train',station_size:'normal'};
const point=(at,p)=>({type:'Feature',properties:p,geometry:{type:'Point',coordinates:at}});
const collection=(...features)=>({type:'FeatureCollection',features});
const hubs=collection({...point(curated,{id,osm_ids:id,osm_type:'node',osm_id:97002,tier:6,rank:1,...common}),id:97002});
worldStyle.sources.stationMajor.data=hubs;
for(const layer of worldStyle.layers){
 if(layer.type==='symbol'&&['stationMajor','stationLow','stationMed','stations'].includes(layer.source))
   { layer.metadata={...layer.metadata,'atlas:station-placement':true}; layer.paint={...layer.paint,'text-color':layer.source==='stationMajor'?'#00ff25':'#f900ec','text-halo-width':0}; }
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
 for(const test of [process.argv[2]??'recovery']){
  assert.ok(['healthy','recovery','stationary','stationary-no-fade','zero-paint'].includes(test));
  const consoleErrors=[], badResources=[];
  try {
  const page=await browser.newPage({viewport:{width:1320,height:760},serviceWorkers:'block'});
  const context=page.context(), errors=[], network=[], transport=[], started=performance.now();
  let failed=0, recovered=0, mode='healthy';
  await installEmptyMapProviders(context,base,{firstParty:'network'});
  await page.route('https://tuiles.enliberte.fr/planet.pmtiles',r=>r.fulfill(pmtilesBytesResponse(fallbackArchive,r.request().headers().range,'atlas-synthetic-poi-for-station-fallback')));
  await context.addInitScript(()=>{
   sessionStorage.setItem('atlas_manual_projection','mercator');
   const g=HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext=function(type,o){return g.call(this,type,/^webgl2?$/.test(type)?{...o,preserveDrawingBuffer:true}:o);};
  });
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{if(e.type()==='error')consoleErrors.push(e.text());});
  page.on('response',r=>{if(r.status()>=400)badResources.push([r.status(),new URL(r.url()).pathname]);});
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/world.style.json',r=>r.fulfill({json:worldStyle}));
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/major-stations.geojson',r=>r.fulfill({json:hubs}));
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/data/station-points/manifest.json',r=>r.fulfill({json:manifest}));
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/data/station-points/index.json',r=>r.fulfill({json:{zoom:3,bundles:[parentID]}}));
  await page.route(u=>u.href.startsWith(base)&&u.pathname===`/data/station-points/3/${parentID}.bundle.gz`,r=>r.fulfill({contentType:'application/octet-stream',body:stationFile}));
  await page.route(u=>u.hostname!=='127.0.0.1'&&u.pathname.includes('/fonts/'),r=>r.fulfill({contentType:'application/x-protobuf',body:glyph}));
  await page.route('https://openrailwaymap.app/**',async r=>{
   const u=new URL(r.request().url()), path=u.pathname;
   const res=ormVectorFixture(path,{standard_railway_text_stations_low:low,standard_railway_text_stations_med:low,
     standard_railway_text_stations:high},undefined,{emptyLayers:true});
   if(!res)return r.fallback();
   const [,layers,tileZoom]=path.split('/');
   if(layers?.split(',').includes('standard_railway_text_stations')&&Number(tileZoom)>=8){
     if(mode==='failure'){
       failed++;
       network.push(['owner-source-503',path]);transport.push({event:'503',path,tMs:Math.round(performance.now()-started)});
       return r.fulfill({status:503,body:'synthetic unavailable'});
     }
     if(mode==='recover'){recovered++;network.push(['owner-source-recovered',path]);transport.push({event:'200',path,tMs:Math.round(performance.now()-started)});}
   }
   network.push([path,res.body.length]);
   return r.fulfill(res);
  });
  await page.goto(base+'?mode=infrastructure&background=map&language=en&detail=0&stations=1&names=0&relief=0&inactive=0&trackCounts=0&transport=0&destinations=0&constraints=0#6.2/15/15',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('body[data-map-ready="true"]',{state:'attached',timeout:15000});
  await page.evaluate(async()=>{window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;});
  await page.evaluate(()=>{const m=window.fixtureMap;for(const l of m.getStyle().layers){if(l.metadata?.['atlas:station-placement']){m.setPaintProperty(l.id,'text-color',l.source==='stationMajor'?'#00ff25':'#f900ec');m.setPaintProperty(l.id,'text-halo-width',0);}else if(l.id==='station-basemap-fallback-names'){m.setPaintProperty(l.id,'text-color','#f57900');m.setPaintProperty(l.id,'text-halo-width',0);}}});
  await page.evaluate((other)=>{
    const m=window.fixtureMap, gl=m.getCanvas().getContext('webgl2');
    window.__stationEvents=[];
    window.__stationFrames=[];
    const buff=new Uint8Array(141*101*4);
    // Read-only, exact pinned-ABI experiment. Emitting evidence does not
    // mutate placement, actor timing, provider selection, buffers, or paint.
    function bucketFeatures() {
      const found=[];
      for (const layer of m.getStyle().layers.map(spec=>m.style.getLayer(spec.id))) {
        if (!layer || layer.type!=='symbol'||!['stations','openmaptiles'].includes(layer.source)) continue;
        if (layer.source==='openmaptiles' && layer.id!=='station-basemap-fallback-names') continue;
        const manager=m.style.tileManagers[layer.source];
        if (!manager?.getRenderableIds) throw Error('pinned tile inventory ABI changed');
        const canonicalSourceLayer=layer.sourceLayer;
        for (const key of manager.getRenderableIds(true)) {
          const tile=manager.getTileByID(key);
          const b=tile?.getBucket(layer);
          const a=b?.symbolInstances, opa=b?.text?.opacityVertexArray;
          if (!a?.length) continue;
          const raw=tile.latestFeatureIndex.loadVTLayers()[canonicalSourceLayer];
          if(!raw) continue;
          let offset=0;
          for(let i=0;i<a.length;i++){
            const row=a.get(i), n=(row.numHorizontalGlyphVertices+row.numVerticalGlyphVertices)/4;
            if(!Number.isInteger(n)) throw Error('invalid glyph quad count');
            const props=row.featureIndex<raw.length?raw.feature(row.featureIndex).properties:null;
            if(props?.id==='node-97003') {
              const p=Array.from({length:Math.min(n,Math.max(0,(opa?.length??0)-offset))},(_,j)=>opa.uint32[offset+j]);
              const indices=[row.rightJustifiedTextSymbolIndex,row.centerJustifiedTextSymbolIndex,
                  row.leftJustifiedTextSymbolIndex,row.verticalPlacedTextSymbolIndex].filter(j=>j>=0);
              found.push({layer:layer.id,position:[row.anchorX,row.anchorY],wrap:tile.tileID.wrap,
                tile:tile.tileID.canonical.key,state:tile.state,featureIndex:row.featureIndex,
                glyphQuads:n,words:p.length,packed:[...new Set(p)].map(v=>[v&1,(v>>>1)&127]),
                placedHidden:[...new Set(indices.map(j=>b.text.placedSymbolArray.get(j).hidden))],
                segments:b.text.segments.get().length, uploaded:!!b.text.opacityVertexBuffer,
                tileAtlas:!!tile.glyphAtlasTexture,bucketVisible:b.text.hasVisibleVertices,
                fadeDuration:m.painter.options?.fadeDuration, fade:m.painter.symbolFadeChange,
                constantPaint:layer.paint.get('text-opacity').constantOr(null),
                visibility:m.getLayoutProperty(layer.id,'visibility')??'visible'});
            }
            offset+=n;
          }
        }
      }
      return found;
    }
    m.on('render',()=>{
      if(m.getZoom()<8||window.__stationFrames.length>=600)return;
      const {x,y}=m.project(other);
      if(x<72||y<52||x>=gl.drawingBufferWidth-72||y>=gl.drawingBufferHeight-52)return;
      gl.readPixels(Math.floor(x)-70,gl.drawingBufferHeight-Math.floor(y)-50,141,101,gl.RGBA,gl.UNSIGNED_BYTE,buff);
      let normal=0,fallback=0;
      for(let i=0;i<buff.length;i+=4){
        const [r,g,b]=[buff[i],buff[i+1],buff[i+2]];
        if(r>135&&b>110&&r>g+50&&b>g+45)normal++;
        if(r>150&&g>50&&g<175&&b<45&&r>g+35)fallback++;
      }
      const names=m.queryRenderedFeatures().filter(f=>f.properties.id==='node-97003'&&f.layer.type==='symbol').map(f=>f.source);
      let buckets;try{buckets=bucketFeatures();}catch(e){buckets={error:String(e)};} window.__stationFrames.push({t:Math.round(performance.now()),normal,fallback,names,ready:m.isStyleLoaded(),buckets});
    });
    function relevant(event) {
      const c=event.tile?.tileID?.canonical??event.coord?.canonical;
      return event.sourceId==='stations'&&c?.z===8&&c.x===139&&c.y===117;
    }
    for(const kind of ['error','sourcedata','sourcedataabort'])
      m.on(kind,event=>{
        if(!relevant(event))return;
        window.__stationEvents.push({kind, subtype:event.sourceDataType??null,
          state:event.tile?.state??null, atMs:performance.now(),
          fallbackVisible:(m.getLayoutProperty('station-basemap-fallback-names','visibility')??'visible')==='visible'});
      });
  },other);
  const state=()=>page.evaluate(({id,id2,id3,curated,provider,marker,other})=>{
    const m=window.fixtureMap,z=m.getZoom(), style=m.getStyle(), q=m.queryRenderedFeatures(),
      names=q.filter(f=>([id,id2,id3].includes(f.properties.id))&&style.layers.find(l=>l.id===f.layer.id)?.type==='symbol');
    const visible=names.map(f=>[f.properties.id,f.source,f.layer.id,f.properties.atlas_name||f.properties.name]);
    const dots=m.getLayer('station-world-dots')?m.queryRenderedFeatures({layers:['station-world-dots']}).map(f=>f.properties.id):[];
    const gl=m.getCanvas().getContext('webgl2');
    const pix=(pos,isMajor=false)=>{const {x,y}=m.project(pos);const a=new Uint8Array(141*101*4);gl.readPixels(Math.floor(x)-70,gl.drawingBufferHeight-Math.floor(y)-50,141,101,gl.RGBA,gl.UNSIGNED_BYTE,a);let n=0;for(let i=0;i<a.length;i+=4)if(isMajor==='fallback' ? a[i]>150&&a[i+1]>50&&a[i+1]<175&&a[i+2]<45&&a[i]>a[i+1]+35 : isMajor ? a[i+1]>130&&a[i+1]>a[i]+65&&a[i+1]>a[i+2]+45 : a[i]>135&&a[i+2]>110&&a[i]>a[i+1]+50&&a[i+2]>a[i+1]+45)n++;return n;};
    const paint=style.layers.filter(l=>l.metadata?.['atlas:station-placement']).map(l=>[l.id,l.source,l.paint?.['text-color']]);
    const fallback=q.filter(f=>f.layer.id==='station-basemap-fallback-names').map(f=>f.properties.name);
    return {atPageMs:performance.now(),fallbackState:m.getLayoutProperty('station-basemap-fallback-names','visibility')??'visible',z,visible,dots,paint,fallback,pixels:{curated:pix(curated,true),provider:pix(provider),providerAtCurated:pix(curated),neighbour:pix(other),fallback:pix(provider,'fallback'),fallbackNeighbour:pix(other,'fallback')},ready:m.isStyleLoaded()};
  },{id,id2,id3,curated,provider,marker,other});

  async function until(fn,label,timeout=20000) {
    const until=Date.now()+timeout;
    do{
      const q=await state(); if(fn(q)) return q;
      await new Promise(r=>setTimeout(r,75));
    }while(Date.now()<until);
    throw Error(label+': '+JSON.stringify({last:await state(),failed,recovered,network:network.slice(-6)}));
  }
  const tracked=q=>q.visible.filter(f=>[id,id3].includes(f[0]));
  const neighbourListed=q=>q.visible.some(f=>f[0]===id2);
  const initial=await until(q=>tracked(q).length>0 && neighbourListed(q),'initial labelled viewport');
  if(test==='stationary-no-fade') await page.evaluate(()=>{
    const m=window.fixtureMap;if(m._fadeDuration!==300) throw Error('unexpected default fade ABI');
    m._fadeDuration=0;
  });
  const frames=[];
  const save=(stage,x)=>frames.push({stage,tMs:Math.round(performance.now()-started),...x});
  save('initial',initial);
  if(['stationary','stationary-no-fade','recovery'].includes(test))mode='failure';
  await page.evaluate(()=>window.fixtureMap.jumpTo({zoom:8.6}));
  if(['stationary','stationary-no-fade','recovery'].includes(test)) {
    const during=await until(q=>failed>=1,'first real adaptive provider request');
    save('first-503',during);
    // Keep the endpoint unavailable long enough to see the settled failed view
    // or terminal retry state; no cache clearing or direct source reload.
    const offStart=Date.now();
    do{save('outage',await state());await new Promise(r=>setTimeout(r,150));}while(Date.now()-offStart<3200);
    mode='recover';
    if(test.startsWith('stationary')){
      const t=Date.now()+12000;
      do{save('provider-restored-stationary',await state());await new Promise(r=>setTimeout(r,100));}
      while(Date.now()<t&&!frames.slice(-4).every(f=>f.stage==='provider-restored-stationary'&&
        f.visible.some(v=>v[0]===id2&&v[1]==='stations')&&f.pixels.neighbour>0&&f.pixels.fallbackNeighbour===0));
      save('stationary-result',await state());
    } else {
    await page.evaluate(()=>window.fixtureMap.jumpTo({zoom:6.7}));
    const back=await until(q=>q.z<7&&tracked(q).length>0,'zoom returned');save('zoom-return',back);
    await page.evaluate(()=>window.fixtureMap.jumpTo({zoom:8.6}));
    const deadline=Date.now()+8500;
    do{save('retry',await state());await new Promise(r=>setTimeout(r,150));if(recovered>0&&frames.slice(-1)[0].pixels.neighbour>0)break;}while(Date.now()<deadline);
    if(recovered===0){
      await page.evaluate(()=>window.fixtureMap.jumpTo({center:[18,15]}));
      await page.evaluate(()=>window.fixtureMap.jumpTo({center:[15,15]}));
      const revisedDeadline=Date.now()+6500;
      do{save('pan-return',await state());await new Promise(r=>setTimeout(r,150));}while(recovered===0&&Date.now()<revisedDeadline);
    }
    const end=await until(q=>recovered>0&&neighbourListed(q),'regular provider labels returned after 503',4000);save('settled-recovered',end);
    }
  } else {
    const end=await until(q=>q.z>8&&neighbourListed(q)&&tracked(q).length>0,'healthy upper zoom');
    save('settled-healthy',end);
    if(test==='zero-paint'){
      await until(q=>q.pixels.neighbour>190,'full provider glyph paint before zero-paint control');
      await page.evaluate(()=>{
        const m=window.fixtureMap;
        for(const l of m.getStyle().layers)if(l.source==='stations'&&l.type==='symbol')m.setPaintProperty(l.id,'text-opacity',0);
      });
      save('zero-paint-control',await until(q=>q.pixels.neighbour===0,'same loaded label with paint disabled'));
    }
  }
  assert.equal(errors.length,0,'unexpected uncaught page errors');
  const initialNeighbour=frames[0].visible.some(v=>v[0]===id2&&v[1]==='stationLow');
  assert.ok(initialNeighbour);
  assert.ok(frames.at(-1).dots.includes(id),'independent snapshot marker eventually present');
  if(['healthy','zero-paint'].includes(test)) {
    const f=frames.at(-1);
    assert.ok(f.pixels.fallbackNeighbour===0);
    if(test==='healthy')assert.ok(f.pixels.neighbour>0);
    else assert.ok(neighbourListed(f)&&f.pixels.neighbour===0,'query must still list the station without painted text');
  } else {
    assert.ok(failed>0,'provider error must be real');assert.ok(recovered>0,'provider re-entry must be real');
    assert.ok(frames.some(f=>f.stage==='outage'&&f.pixels.fallbackNeighbour>0),'known independent fallback label painted');
    const f=frames.at(-1);
    assert.ok(f.visible.some(v=>v[0]===id2&&v[1]==='stations')&&f.pixels.neighbour>0&&f.pixels.fallbackNeighbour===0,
      'station returned to native provider after valid replacement');
  }
  rows.push({test,frames,failed,recovered,network,transport,stationEvents:await page.evaluate(()=>window.__stationEvents),renderFrames:await page.evaluate(()=>window.__stationFrames),errors});
  await context.close();
  } catch(error){rows.push({test,fixtureError:String(error),consoleErrors:consoleErrors.slice(-12),badResources:badResources.slice(-20),stack:error.stack.split('\n').slice(0,5)});}
 }
 console.log(JSON.stringify({base:sha(baseCode),rows},null,2));
}finally{await browser.close();await server.close();}
if(rows.some(r=>r.fixtureError))process.exitCode=1;
