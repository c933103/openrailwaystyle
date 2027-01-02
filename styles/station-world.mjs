// Runtime-only installation of a completed Atlas-owned worldwide OSM station
// snapshot. Incomplete or missing acquisition never changes live station layers.
// Built by station-overview.mjs from the selected OSM source and published only
// after an exhaustive geographic checkpoint. No public Overpass/ORM tile fanout.
import {readAssetBytes, withAssetDeadline} from './asset-request.mjs?v=20270101-webgl-display-density';
import {createBundleReader} from './tile-bundles.mjs?v=20270101-webgl-display-density';
import {activeWebglSourceTiles} from './station-fallback.mjs?v=20270101-webgl-display-density';
import {stationMarkerDiameter,STATION_GROWTH_LAYERS,GROWTH_HALO,GROWTH_MAX,stationGrowthIdentity,viewportStationGrowth} from './map-model.mjs?v=20270101-webgl-display-density';
export {nextStationGrowth} from './map-model.mjs?v=20270101-webgl-display-density';

export const WORLD_STATION_SOURCE = 'stationWorld';
export const WORLD_STATION_DOTS = 'station-world-dots';
export const WORLD_STATION_PROTOCOL = 'stationworldtiles';
export const WORLD_STATION_SUPERSEDED_DOTS = Object.freeze([
  'station-major-dots', 'station-stationLow-dots', 'station-stationMed-dots',
  'station-provider-dots', 'station-curated-fallback-dots',
  'station-basemap-fallback-dots',
]);
// All views share the station overlay. Match the outer diameter (including
// stroke) to one standard railway line, without inflating service bundles.
// Numeric zoom updates preserve the line's discontinuous overview/detail handoff.
export function createStationViewPaint() {
  return (layer, mode, zoom=7, growth=1) => {
    if (layer.type !== 'circle' || !layer.id.startsWith('station-')) return null;
    const factor=STATION_GROWTH_LAYERS.has(layer.id)&&Number.isFinite(growth)?Math.min(GROWTH_MAX,Math.max(1,growth)):1;
    const diameter=stationMarkerDiameter(mode,zoom)*factor;
    const former=layer.id==='station-former-dots';
    // At regional zooms the previous outline was about 0.17 CSS px.
    // Spend more of the *same* diameter on the rim, retaining its open
    // centre and the visual distinction of disused stations.
    const stroke=former?diameter*.1:Math.min(diameter*.28,Math.max(diameter*.1,.6));
    return {'circle-color':'#fffef8',
      'circle-stroke-color':former?'#8a8076':'#657571',
      'circle-opacity':0,'circle-stroke-opacity':former?.55:.88,
      'circle-radius':diameter/2-stroke,'circle-stroke-width':stroke,
      'circle-radius-transition':{duration:0,delay:0},
      'circle-stroke-width-transition':{duration:0,delay:0}};
  };
}
// The shared floor has an exact certificate: two distinct, currently painted
// station identities within 10 CSS pixels. A local query alone cannot
// establish this: a farther copy may become the globally selected identity.
// Reuse a bounded certificate only while the loaded tile feature indices and
// active source-layer inventory are unchanged, and all potential positions
// still lie inside this view and cannot select a wider pair.
const densityWitness=new WeakMap(),failedCertificate=new WeakMap();
function corePair(points,width,height){
  const seen=new Map(),bad=new Set(),grid=new Map();
  for(const p of points){
    if(!/^(node|way|relation)\/[1-9]\d*$/.test(p.id))continue;
    const a=seen.get(p.id);
    if(a&&(a.x!==p.x||a.y!==p.y))bad.add(p.id);
    else if(!a)seen.set(p.id,p);
  }
  for(const p of seen.values()){
    if(bad.has(p.id)||p.x<0||p.y<0||p.x>width||p.y>height)continue;
    const gx=Math.floor(p.x/10),gy=Math.floor(p.y/10);
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      for(const q of grid.get((gx+dx)+'/'+(gy+dy))??[])
        if(p.id!==q.id&&Math.hypot(p.x-q.x,p.y-q.y)<=10&&viewportStationGrowth([p,q],width,height)===1)return [p,q].map(({id,coordinates})=>({id,coordinates}));
    }
    const key=gx+'/'+gy;if(!grid.has(key))grid.set(key,[]);grid.get(key).push(p);
  }
  return null;
}
function certificateInventory(map, present, tilesBySource, zoom, width, height) {
  if(map.getProjection?.()?.type!=='mercator'||(map.getPitch?.()??NaN)!==0
     ||512*2**zoom<=2*(Math.max(width,height)+2*GROWTH_HALO))return null;
  const inventory=[], plans=[], seen=new Set(), wraps=new Set();
  for(const l of present){
    const source=map.getSource(l.source),tiles=tilesBySource.get(l.source);
    const name=l.sourceLayer??l['source-layer']??'';
    const key=l.source+'\0'+name;
    if(seen.has(key))continue;
    seen.add(key);inventory.push(l.source,name,source);
    for(const tile of tiles){
      // Pinned native renderer's feature index is replaced on a tile reload
      // even when the tile object survives. Missing raw data cannot certify.
      const index=tile.latestFeatureIndex,wrap=tile.tileID?.wrap;
      if(!index?.rawTileData||typeof tile.querySourceFeatures!=='function'||!Number.isInteger(wrap))return null;
      wraps.add(wrap);
      inventory.push(tile,index,index.rawTileData,wrap);
      plans.push({tile,source:l.source,name});
    }
  }
  if(wraps.size!==1)return null;
  return {inventory,plans};
}
function certifyPair(pair, snapshot) {
  if(!snapshot)return null;
  const positions=Object.fromEntries(pair.map(x=>[x.id,[]]));
  try{
    for(const {tile,source,name} of snapshot.plans){
      const features=[];
      tile.querySourceFeatures(features,{sourceLayer:name});
      for(const feature of features){
        const id=stationGrowthIdentity({properties:feature.properties,id:feature.id,source,sourceLayer:name},0,0);
        if(!Object.hasOwn(positions,id))continue;
        if(feature.geometry?.type!=='Point')return null;
        const c=feature.geometry.coordinates;
        if(!positions[id].some(p=>p[0]===c[0]&&p[1]===c[1]))positions[id].push(c);
        if(positions[id].length>32)return null;
      }
    }
  }catch{return null;}
  if(pair.some(p=>!positions[p.id].length || !positions[p.id].some(c=>c[0]===p.coordinates[0]&&c[1]===p.coordinates[1])))return null;
  return {pair,positions,inventory:snapshot.inventory};
}
function sameInventory(a,b){return !!a&&!!b&&a.length===b.length&&a.every((v,i)=>v===b[i]);}
function certificateStillDense(cert, map, sx, sy, rect) {
  const points=Object.entries(cert.positions).map(([id,positions])=>positions.map(coordinates=>{
    const p=map.project(coordinates);return {id,x:p.x*sx,y:p.y*sy,coordinates};
  }));
  if(points.some(g=>g.some(p=>p.x<0||p.y<0||p.x>rect.width||p.y>rect.height)))return false;
  // The global deduplicator can select ANY occurrence of an identity. Every
  // possible cross-pair must satisfy the exact shared model floor.
  return points[0].every(a=>points[1].every(b=>viewportStationGrowth([a,b],rect.width,rect.height)===1));
}
export function measureWebglStationGrowth(map, layers, zoom) {
  const present=Array.from(layers).filter(l=>l.type==='circle'&&STATION_GROWTH_LAYERS.has(l.id)
    && map.getLayoutProperty(l.id,'visibility')!=='none'
    && (l.minzoom??-Infinity)<=zoom&&zoom<(l.maxzoom??Infinity));
  if(!present.length)return 1;
  const tilesBySource=new Map();
  for(const source of new Set(present.map(l=>l.source))){
    if(!map.isSourceLoaded(source))return 1;
    // MapLibre's public loaded flag means there are no outstanding requests;
    // a terminal tile error also counts as loaded. Never infer low density
    // from missing coverage or substitute/retained detail.
    const inventory=activeWebglSourceTiles(map,source);
    if(!inventory?.length||inventory.some(tile=>!tile
      ||!tile.holdingForSymbolFade?.()&&(tile.aborted||tile.state!=='loaded')))return 1;
    tilesBySource.set(source,inventory);
  }
  const canvas=map.getCanvas(), rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height||!canvas.clientWidth||!canvas.clientHeight)return 1;
  const sx=rect.width/canvas.clientWidth,sy=rect.height/canvas.clientHeight;
  const haloX=GROWTH_HALO/sx,haloY=GROWTH_HALO/sy;
  const bounds=[[-haloX,-haloY],[canvas.clientWidth+haloX,canvas.clientHeight+haloY]];
  const layerIDs=present.map(l=>l.id);
  const rows=hits=>hits.flatMap(hit=>{
    if(hit.geometry?.type!=='Point')return [];
    const coordinates=hit.geometry.coordinates,center=map.project(coordinates),x=center.x*sx,y=center.y*sy;
    return [{id:stationGrowthIdentity(hit,x,y),x,y,coordinates}];
  });
  const snapshot=certificateInventory(map,present,tilesBySource,zoom,rect.width,rect.height);
  const witness=densityWitness.get(map);
  if(witness&&snapshot&&sameInventory(snapshot.inventory,witness.inventory)
     &&certificateStillDense(witness,map,sx,sy,rect)){
    const projected=witness.pair.map(p=>map.project(p.coordinates));
    const [p,q]=projected;
    const local=[[Math.min(p.x,q.x)-2/sx,Math.min(p.y,q.y)-2/sy],
                 [Math.max(p.x,q.x)+2/sx,Math.max(p.y,q.y)+2/sy]];
    const verified=rows(map.queryRenderedFeatures(local,{layers:layerIDs}))
      .filter(p=>witness.pair.some(w=>w.id===p.id));
    // Local confirmation prevents a hidden/collision-suppressed source from
    // qualifying a marker which no longer actually paints.
    const pair=corePair(verified,rect.width,rect.height);
    if(pair&&pair.every(p=>witness.positions[p.id].some(c=>c[0]===p.coordinates[0]&&c[1]===p.coordinates[1])))return 1;
  }
  densityWitness.delete(map);
  const hits=map.queryRenderedFeatures(bounds,{layers:layerIDs});
  if(hits.length>4096)return 1;
  const points=rows(hits),growth=viewportStationGrowth(points,rect.width,rect.height);
  if(growth===1&&snapshot){
    const pair=corePair(points,rect.width,rect.height);
    if(pair){
      const key=pair.map(p=>p.id).sort().join('|'),failed=failedCertificate.get(map);
      if(!failed||failed.key!==key||!sameInventory(failed.inventory,snapshot.inventory)){
        const cert=certifyPair(pair,snapshot);
        if(cert){densityWitness.set(map,cert);failedCertificate.delete(map);}
        else failedCertificate.set(map,{key,inventory:snapshot.inventory});
      }
    }
  }
  return growth;
}
const ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors, ODbL</a>';
const TILE_KEY = /^(3|4|5|6|7)\/(\d{1,3})\/(\d{1,3})$/;
const manifestValid = m => m && m.complete === true && m.schema === 1 &&
  m.license === 'ODbL-1.0' && m.minzoom === 3 && m.maxzoom === 7 &&
  m.polar === 0 && m.pendingRegions === 0 &&
  Number.isSafeInteger(m.completedRegions) && m.completedRegions >= 32 &&
  Number.isSafeInteger(m.stations) && m.stations > 0 &&
  Number.isSafeInteger(m.tiles) && m.tiles > 0 &&
  Number.isSafeInteger(m.bundles) && m.bundles > 0 && m.bundles <= 64;
const indexValid = (i, m) => i && i.zoom === 3 && Array.isArray(i.bundles) &&
  i.bundles.length === m.bundles &&
  new Set(i.bundles).size === i.bundles.length &&
  i.bundles.every(key => {
    if (typeof key !== 'string' || !/^[0-7]\/[0-7]$/.test(key)) return false;
    const [x,y] = key.split('/').map(Number);
    return x >= 0 && x < 8 && y >= 0 && y < 8;
  });

export function validWorldStationSnapshot(manifest, index) {
  return Boolean(manifestValid(manifest) && indexValid(index, manifest));
}
export function worldStationLayer() {
  return {
    id: WORLD_STATION_DOTS, type: 'circle', source: WORLD_STATION_SOURCE,
    'source-layer': 'atlas_station_points', minzoom: 3, maxzoom: 12,
    filter: ['all', ['==',['get','state'],'present'],
      ['match',['get','feature'],['station','halt','tram_stop'],true,false]],
    layout: {'circle-sort-key':['match',['get','feature'],'station',2,'halt',1,0],
      'visibility':'none'},
    paint: {
      'circle-color':'#ffa323','circle-stroke-color':'#123e52',
      // Keep the full inventory legible without turning dense networks into
      // orange bands. Stronger station symbols return near the z12 detail handoff.
      'circle-stroke-width':['interpolate',['linear'],['zoom'],3,0.25,7,0.4,10,0.6,12,1.45],
      'circle-radius':['interpolate',['linear'],['zoom'],3,0.55,5,0.75,7,1,10,1.6,12,3.4],
    },
    metadata:{
      'atlas:semantics-version':1, 'atlas:group':'stations',
      'atlas:category':'current', 'atlas:views':[], 'atlas:settings':['stations'],
      'atlas:initial-hidden':false, 'atlas:base-map':false,'atlas:terrain':false,
      'atlas:runtime':false, 'atlas:background':null,'atlas:hide-backgrounds':[],
      'atlas:localize':false,
    },
  };
}
function snapshotSource() {
  return {
    type:'vector', tiles:[WORLD_STATION_PROTOCOL+'://{z}/{x}/{y}'],
    minzoom:3,maxzoom:7,promoteId:'id',attribution:ATTRIBUTION,
  };
}
function validKey(value) {
  const match=TILE_KEY.exec(value);
  if(!match)return false;
  const z=Number(match[1]),x=Number(match[2]),y=Number(match[3]);
  return x < 2 ** z && y < 2 ** z;
}

// The optional anchor carrier is part of the immutable station generation.
// This reader is qualification-only: no existing renderer requests it by
// default. Its lookup returns separate display coordinates, never changes
// a station's canonical geometry, identity, search or inspector metadata.
const ANCHOR_ENCODED_LIMIT=20*1024*1024, ANCHOR_DECODED_LIMIT=96*1024*1024;
const anchorHash=/^[a-f0-9]{64}$/;
const exactID=(id,kind)=>typeof id==='string'&&kind.test(id)&&Number.isSafeInteger(Number(id.split('-')[1]));
const stationID=/^(node|way|relation)-[1-9][0-9]*$/,stopID=/^node-[1-9][0-9]*$/,wayID=/^way-[1-9][0-9]*$/;
function checkedAnchorDescriptor(d) {
  if(!d||Object.keys(d).sort().join(',')!=='assembly,bytes,decodedSHA256,schema,sha256,stationSha256'
    ||d.schema!==1||typeof d.assembly!=='string'||!d.assembly.length||d.assembly.length>256
    ||![d.sha256,d.decodedSHA256,d.stationSha256].every(v=>typeof v==='string'&&anchorHash.test(v))
    ||!Number.isSafeInteger(d.bytes)||d.bytes<=0||d.bytes>ANCHOR_ENCODED_LIMIT)
    throw new Error('Invalid station anchor descriptor');
  return Object.freeze({...d});
}
function checkedAnchorLookup(data,d,stationCount) {
  if(!data||data.schema!==1||data.assembly!==d.assembly||data.stationSha256!==d.stationSha256
    ||!Array.isArray(data.stations)||!data.stations.length||data.stations.length>stationCount)
    throw new Error('Station anchor generation or inventory mismatch');
  const anchors=new Map();
  for(const row of data.stations){
    const {id,coordinates,stop,ways}=row??{};
    if(!exactID(id,stationID)||anchors.has(id)||!exactID(stop,stopID)
      ||!Array.isArray(coordinates)||coordinates.length!==2
      ||!coordinates.every(Number.isFinite)||Math.abs(coordinates[0])>180||Math.abs(coordinates[1])>90
      ||!Array.isArray(ways)||!ways.length||!ways.every(w=>exactID(w,wayID))
      ||new Set(ways).size!==ways.length)
      throw new Error('Invalid or duplicate station anchor row');
    anchors.set(id,Object.freeze({coordinates:Object.freeze([...coordinates]),stop,ways:Object.freeze([...ways])}));
  }
  // Expose exact typed identity only, with no mutable index and no fuzzy match.
  return Object.freeze({size:anchors.size,get:id=>anchors.get(id)});
}
function createTrackAnchorRead({root,descriptor,stationCount,fetcher,logger,signal,digest}) {
  let task;
  return () => task ||= withAssetDeadline(20000,async child=>{
    if(!descriptor)return null;
    const response=await fetcher(new URL('anchors/'+descriptor.sha256+'.json.gz',root),
      {signal:child,redirect:'error'});
    if(child.aborted){
      void response.body?.cancel().catch(()=>{});
      child.throwIfAborted();
    }
    const length=Number(response.headers?.get?.('content-length'));
    if(response.status!==200||length>ANCHOR_DECODED_LIMIT){
      void response.body?.cancel().catch(()=>{});
      throw new Error('Station anchor unavailable or oversized');
    }
    // HTTP can deliver file gzip bytes or transparently decoded JSON. Check
    // the corresponding digest, never accept an unchecked representation.
    let bytes=await readAssetBytes(response.body,ANCHOR_DECODED_LIMIT);
    child.throwIfAborted();
    if(bytes[0]===0x1f&&bytes[1]===0x8b){
      if(bytes.length!==descriptor.bytes||await digest(bytes)!==descriptor.sha256)
        throw new Error('Station anchor encoded digest mismatch');
      child.throwIfAborted();
      bytes=await readAssetBytes(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),ANCHOR_DECODED_LIMIT);
    }
    if(await digest(bytes)!==descriptor.decodedSHA256)throw new Error('Station anchor decoded digest mismatch');
    child.throwIfAborted();
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    const lookup=checkedAnchorLookup(data,descriptor,stationCount);
    child.throwIfAborted();
    return lookup;
  },'Station anchor timed out',signal).catch(error=>{
    if(error?.name!=='AbortError')logger.warn?.('Station anchor not usable:',error.message);
    return null;
  });
}

// The index is small (at most 64 z3 bundles). Fetch it and the manifest before
// ever registering a new source, so old deployments or partial maintenance
// runs do not send any vector tile requests. A snapshot failure is optional,
// not an excuse to hide the curated/ORM/basemap fallback dots.
export async function prepareWorldStationOverlay({
  root,fetcher=fetch,logger=console,signal,createStationTileReader,enableTrackAnchors=false,
}={}) {
  if (!(root instanceof URL) || root.protocol !== 'https:' && root.protocol !== 'http:')
    throw new Error('World station root must be a local absolute HTTP(S) URL');
  const hex64 = /^[a-f0-9]{64}$/;
  const digest = async bytes=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes)),
    x=>x.toString(16).padStart(2,'0')).join('');
  const json = (name,expected) => withAssetDeadline(20000, async child => {
    const response=await fetcher(new URL(name,root),{signal:child,redirect:'error'});
    const declared=Number(response.headers?.get?.('content-length'));
    if(response.status!==200||declared>65536){
      void response.body?.cancel().catch(()=>{});
      if(response.status!==200)return null;
      throw new Error('Station metadata oversized');
    }
    const bytes=await readAssetBytes(response.body,65536);
    if(expected && await digest(bytes)!==expected)
      throw new Error('Station index does not belong to the selected release');
    child.throwIfAborted();
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  },'Station metadata timed out',signal);
  let manifest,index,bundleIdentity;
  try {
    manifest=await json('manifest.json');
    if(!manifestValid(manifest))return null;
    const id=manifest.memberIdentity;
    // Keep the established member-map version while extending the index path.
    // A present but malformed extension must not fall back to mutable URLs.
    const immutable=id?.version===2 || (id?.version===1 && Object.hasOwn(id,'sha256Index'));
    if(Object.hasOwn(manifest,'memberIdentity') && (
      (id?.version!==1 && !immutable) || !globalThis.crypto?.subtle
      || (immutable && (typeof id.sha256Index!=='string' || !hex64.test(id.sha256Index)))))
      throw new Error('Invalid station metadata identity');
    index=immutable ? await json(`indexes/${id.sha256Index}.json`,id.sha256Index)
      : await json('index.json');
    if(!validWorldStationSnapshot(manifest,index)) {
      logger.warn?.('Station snapshot has no valid complete tile index; retaining existing markers');
      return null;
    }
    if (Object.hasOwn(manifest,'memberIdentity')) {
      const digests=id.sha256Atb1;
      if (!digests || typeof digests!=='object' || Array.isArray(digests)
        || Object.keys(digests).length!==index.bundles.length
        || !index.bundles.every(key=>Object.hasOwn(digests,key)
          && typeof digests[key]==='string' && /^[a-f0-9]{64}$/.test(digests[key])))
        throw new Error('Invalid station bundle identity');
      bundleIdentity=new Map(index.bundles.map(key=>['3/'+key,{expected:digests[key],digest,immutable}]));
    }
  } catch(error) {
    if(error?.name!=='AbortError')logger.warn?.('Worldwide station snapshot not usable:',error.message);
    return null;
  }
  const fallback=createBundleReader({root,fetcher,keep:16,validatedBundleIndex:index,bundleIdentity});
  const reader=createStationTileReader?.({root,fetcher,manifest,index,fallback,logger}) ?? fallback;
  // Capture the selected immutable descriptor before exposing the manifest.
  // A bad optional member cannot make an otherwise complete canonical
  // overlay unusable. No mutable alias or cross-generation retry is allowed.
  let loadTrackAnchors;
  if(enableTrackAnchors===true){
    let descriptor;
    try {
      if(Object.hasOwn(manifest,'stationTrackAnchors')){
        if(!bundleIdentity||!manifest.memberIdentity?.sha256Index)throw new Error('Unbound station anchor manifest');
        descriptor=checkedAnchorDescriptor(manifest.stationTrackAnchors);
      }
    } catch(error) { logger.warn?.('Station anchor not usable:',error.message); }
    loadTrackAnchors=createTrackAnchorRead({root:new URL(root),descriptor,stationCount:manifest.stations,fetcher,logger,signal,digest});
  }
  return {
    manifest,
    ...(loadTrackAnchors?{loadTrackAnchors}:{}),
    memberIdentityVerifiedOnRead:Boolean(bundleIdentity),
    // Only the station snapshots that passed the complete index check can
    // register a protocol. Never translate a network error into fake data.
    register(maplibregl) {
      maplibregl.addProtocol(WORLD_STATION_PROTOCOL, async(params,controller)=>{
        const key=String(params.url).slice((WORLD_STATION_PROTOCOL+'://').length);
        if(!validKey(key))throw new Error('Invalid station-world tile coordinate');
        const [z,x,y]=key.split('/').map(Number);
        // The per-tile queue and a retired generation's bundle fallback
        // share a single budget, including time spent waiting for a slot.
        const bytes=reader===fallback ? await fallback.tile(z,x,y,controller?.signal)
          : await withAssetDeadline(20000, child=>reader.tile(z,x,y,child),
            'Station tile timed out',controller?.signal);
        return {data:bytes || new ArrayBuffer(0)};
      });
    },
    // Canvas uses serialized style objects rather than imperative MapLibre
    // objects. Share the exact same validated source and ordering policy.
    installStyle(style) {
      const anchor=id=>style.layers.findIndex(layer=>layer.id===id);
      return this.install({
        getSource:id=>style.sources[id],getLayer:id=>style.layers[anchor(id)],
        addSource:(id,source)=>{style.sources[id]=source;},
        addLayer:(layer,before)=>style.layers.splice(anchor(before),0,layer),
      });
    },
    install(map) {
      // A serialized language reload can retain both runtime objects; a fresh
      // style has neither. Reuse the verified protocol/cache in either case.
      if(map.getSource(WORLD_STATION_SOURCE)&&map.getLayer(WORLD_STATION_DOTS))return true;
      // Original visible place labels still paint over the dots, but crossing
      // markers appear beneath them. This intentionally matches PR #202.
      if(!map.getLayer('place_label_city') || !map.getLayer('infrastructure-crossing-overview'))
        throw new Error('Required station/crossing ordering anchors absent');
      if(!map.getSource(WORLD_STATION_SOURCE))map.addSource(WORLD_STATION_SOURCE,snapshotSource());
      // Service colours paint above the station rings; accepted place names
      // still paint above both. Isolated/legacy styles can lack that route layer.
      map.addLayer(worldStationLayer(),map.getLayer('service-routes')?'service-routes':'place_label_city');
      return true;
    },
  };
}

// Preparation belongs to the map session, installation to each loaded style.
// In-flight preparation must never add layers to a superseded/loading style.
export function installWorldStationLifecycle({map,maplibregl,onChange=()=>{},logger=console,...options}) {
  const lifetime=new AbortController();
  let task,active=false,disabled=false,removed=false,styleReady=false,revision=0;
  const change=(value,force=false)=>{if(force||active!==value){active=value;onChange(value,styleReady);}};
  const loading=()=>{styleReady=false;revision++;change(false);};
  const loaded=async()=>{
    const current=++revision;
    styleReady=true;change(false,true);
    if(disabled||removed)return;
    task ||= prepareWorldStationOverlay({signal:lifetime.signal,...options,logger}).then(overlay=>{
      if(overlay&&!removed&&!disabled)overlay.register(maplibregl);
      return overlay;
    });
    try {
      const overlay=await task;
      if(!overlay||disabled||removed||current!==revision)return;
      overlay.install(map);
      change(true);
    } catch(error) {
      logger.warn?.('World station snapshot not activated:',error.message);
    }
  };
  const remove=()=>{removed=true;revision++;lifetime.abort();};
  map.on('styledataloading',loading);
  map.on('style.load',loaded);
  map.on('remove',remove);
  return {disable(){disabled=true;revision++;lifetime.abort();change(false);}};
}
