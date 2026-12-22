// Runtime-only installation of a completed Atlas-owned worldwide OSM station
// snapshot. Incomplete or missing acquisition never changes live station layers.
// Source: station-points-data, built by station-overview.mjs and published only
// after an exhaustive geographic checkpoint. No public Overpass/ORM tile fanout.
import {createBundleReader} from './tile-bundles.mjs?v=20261220-single-touch-pan';
import {activeWebglSourceTiles} from './station-fallback.mjs?v=20261220-single-touch-pan';
import {stationMarkerDiameter,STATION_GROWTH_LAYERS,GROWTH_HALO,GROWTH_MAX,stationGrowthIdentity,viewportStationGrowth} from './map-model.mjs?v=20261220-single-touch-pan';
export {nextStationGrowth} from './map-model.mjs?v=20261220-single-touch-pan';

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
export function measureWebglStationGrowth(map, layers, zoom) {
  const present=Array.from(layers).filter(l=>l.type==='circle'&&STATION_GROWTH_LAYERS.has(l.id)
    && map.getLayoutProperty(l.id,'visibility')!=='none'
    && (l.minzoom??-Infinity)<=zoom&&zoom<(l.maxzoom??Infinity));
  if(!present.length)return 1;
  for(const source of new Set(present.map(l=>l.source))){
    if(!map.isSourceLoaded(source))return 1;
    // MapLibre's public loaded flag means there are no outstanding requests;
    // a terminal tile error also counts as loaded. Never infer low density
    // from missing coverage or substitute/retained detail.
    const inventory=activeWebglSourceTiles(map,source);
    if(!inventory?.length||inventory.some(tile=>!tile
      ||!tile.holdingForSymbolFade?.()&&(tile.aborted||tile.state!=='loaded')))return 1;
  }
  const canvas=map.getCanvas(), rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height||!canvas.clientWidth||!canvas.clientHeight)return 1;
  const sx=rect.width/canvas.clientWidth,sy=rect.height/canvas.clientHeight;
  const haloX=GROWTH_HALO/sx,haloY=GROWTH_HALO/sy;
  const bounds=[[-haloX,-haloY],[canvas.clientWidth+haloX,canvas.clientHeight+haloY]];
  const hits=map.queryRenderedFeatures(bounds,{layers:present.map(l=>l.id)});
  if(hits.length>4096)return 1;
  const points=[];
  for(const hit of hits){
    if(hit.geometry?.type!=='Point')continue;
    const center=map.project(hit.geometry.coordinates),x=center.x*sx,y=center.y*sy;
    points.push({id:stationGrowthIdentity(hit,x,y),x,y});
  }
  return viewportStationGrowth(points,rect.width,rect.height);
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
    if (!/^[0-7]\/[0-7]$/.test(key)) return false;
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

// The index is small (at most 64 z3 bundles). Fetch it and the manifest before
// ever registering a new source, so old deployments or partial maintenance
// runs do not send any vector tile requests. A snapshot failure is optional,
// not an excuse to hide the curated/ORM/basemap fallback dots.
export async function prepareWorldStationOverlay({
  root,fetcher=fetch,logger=console,signal,
}={}) {
  if (!(root instanceof URL) || root.protocol !== 'https:' && root.protocol !== 'http:')
    throw new Error('World station root must be a local absolute HTTP(S) URL');
  const hex64 = /^[a-f0-9]{64}$/;
  const digest = async bytes=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes)),
    x=>x.toString(16).padStart(2,'0')).join('');
  const json = async (name,expected) => {
    const response=await fetcher(new URL(name,root),{signal,redirect:'error'});
    if(!response.ok)return null;
    // First-party generated assets only; keep the metadata bounded.
    const declared=Number(response.headers?.get?.('content-length'));
    if(Number.isFinite(declared)&&declared>65536)throw new Error('Station metadata oversized');
    const bytes=await response.arrayBuffer();
    if(bytes.byteLength>65536)throw new Error('Station metadata oversized');
    if(expected && await digest(bytes)!==expected)
      throw new Error('Station index does not belong to the selected release');
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  };
  let manifest,index,bundleIdentity,bandIdentity;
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
      const split = Object.hasOwn(id,'sha256Atb1Coarse') || Object.hasOwn(id,'sha256Atb1Detail');
      if (split) {
        if (!immutable) throw new Error('Station band identity requires immutable members');
        bandIdentity=new Map();
        for (const [band,table] of [['coarse',id.sha256Atb1Coarse],['detail',id.sha256Atb1Detail]]) {
          if (!table || typeof table!=='object' || Array.isArray(table)
            || Object.keys(table).length!==index.bundles.length
            || !index.bundles.every(key=>Object.hasOwn(table,key) &&
                (table[key]===null || typeof table[key]==='string'&&hex64.test(table[key]))))
            throw new Error('Invalid station band identity');
          for (const key of index.bundles) bandIdentity.set('3/'+key+'.'+band,
            table[key]===null?null:{expected:table[key],digest,immutable:true});
        }
        if (index.bundles.some(key=>bandIdentity.get('3/'+key+'.coarse')===null &&
          bandIdentity.get('3/'+key+'.detail')===null)) throw new Error('Empty indexed station bundle');
      }
    }
  } catch(error) {
    if(error?.name!=='AbortError')logger.warn?.('Worldwide station snapshot not usable:',error.message);
    return null;
  }
  const reader=createBundleReader({root,fetcher,keep:16,validatedBundleIndex:index,bundleIdentity,bandIdentity});
  return {
    manifest,
    memberIdentityVerifiedOnRead:Boolean(bundleIdentity),
    // Only the station snapshots that passed the complete index check can
    // register a protocol. Never translate a network error into fake data.
    register(maplibregl) {
      maplibregl.addProtocol(WORLD_STATION_PROTOCOL, async(params,controller)=>{
        const key=String(params.url).slice((WORLD_STATION_PROTOCOL+'://').length);
        if(!validKey(key))throw new Error('Invalid station-world tile coordinate');
        const [z,x,y]=key.split('/').map(Number);
        const bytes=await reader.tile(z,x,y,controller?.signal);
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
  let task,active=false,disabled=false,removed=false,styleReady=false,revision=0;
  const change=(value,force=false)=>{if(force||active!==value){active=value;onChange(value,styleReady);}};
  const loading=()=>{styleReady=false;revision++;change(false);};
  const loaded=async()=>{
    const current=++revision;
    styleReady=true;change(false,true);
    if(disabled||removed)return;
    task ||= prepareWorldStationOverlay({...options,logger}).then(overlay=>{
      if(overlay&&!removed)overlay.register(maplibregl);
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
  const remove=()=>{removed=true;revision++;};
  map.on('styledataloading',loading);
  map.on('style.load',loaded);
  map.on('remove',remove);
  return {disable(){disabled=true;revision++;change(false);}};
}
