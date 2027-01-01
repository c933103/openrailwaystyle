import {STATION_GROWTH_LAYERS,GROWTH_HALO,stationGrowthIdentity,viewportStationGrowth} from './map-model.mjs';
import {latest, normalizePropertyExpression} from '@maplibre/maplibre-gl-style-spec';
import {drawFlatRasterLayer} from './flat-raster.mjs';
import {flatReliefPaint} from './flat-relief.mjs';
import {compileFlatGeometryStyle,createFlatFrameGeometryOrder} from './flat-style.mjs';
import {drawFlatVectorTile,flatLineIntersectsViewport} from './flat-vector.mjs';
import {compileFlatTextLabel,flatLabelPriority,drawFlatTextLabels,flatLabelCandidates} from './flat-labels.mjs';

function paintExpression(layer, name) {
  const spec = latest['paint_' + layer.type][name];
  return normalizePropertyExpression(layer.paint?.[name] ?? spec.default, spec);
}

// A full opaque first layer is itself the replacement for the previous
// frame. Clearing and then immediately overwriting the whole surface can
// leave the old frame visible on accelerated Canvas when no geometry follows.
// Never use this shortcut for a partial, filtered or translucent backdrop.
function replacesSurface(context,camera,color,opacity) {
  if (opacity!==1 || color.a!==1 || context.globalAlpha!==1 ||
      context.globalCompositeOperation!=='source-over' ||
      (context.filter!=null && context.filter!=='none')) return false;
  const t=context.getTransform?.();
  return t && t.b===0 && t.c===0 && t.e===0 && t.f===0 &&
    t.a*camera.width>=context.canvas.width && t.d*camera.height>=context.canvas.height;
}

// Prepare one ordered style for repeat frames. The application owns data
// loading, permissions, style mutations and the lifetime of decoded tiles.
// Recompile after style changes. Unsupported visible layers are surfaced,
// rather than treated as successfully rendered.
export function compileFlatFrame(layers, {compileGeometry = compileFlatGeometryStyle} = {}) {
  const ordered = layers.map(layer => {
    const {id, type, source, minzoom = -Infinity, maxzoom = Infinity} = layer;
    const visible = layer.layout?.visibility !== 'none';
    const compiled = {id, type, source, visibleAt: zoom => visible && zoom >= minzoom && zoom < maxzoom};
    if (type === 'background') {
      if (layer.paint?.['background-pattern'] != null) return {...compiled, type:'unsupported'};
      compiled.color = paintExpression(layer,'background-color');
      compiled.opacity = paintExpression(layer,'background-opacity');
    } else if (type === 'raster') {
      compiled.opacity = paintExpression(layer,'raster-opacity');
    } else if (type === 'hillshade' && !flatReliefPaint(layer)) {
      return {...compiled,type:'unsupported'};
    } else if (type === 'fill' || type === 'line' || type === 'circle') {
      if (layer['source-layer'] == null) return {...compiled, type:'unsupported'};
      if (layer.paint?.['fill-pattern'] != null || layer.paint?.['line-pattern'] != null)
        return {...compiled, type:'unsupported'};
      compiled.geometry = compileGeometry(layer);
    }
    if (type==='symbol') compiled.label=compileFlatTextLabel(layer);
    return compiled;
  });
  // Reuse sort evaluation/order only where two enabled style layers can
  // share the same source expression. No unshared order occupies the cache.
  const sortCounts=new Map();
  for(const {geometry} of ordered){
    if(geometry?.sortKey==null)continue;
    const key=JSON.stringify([geometry.source,geometry.sourceLayer,geometry.sortKey]);
    sortCounts.set(key,(sortCounts.get(key)??0)+1);
  }
  const sharedSortKeys=new Set([...sortCounts].filter(([,count])=>count>1).map(([key])=>key));
  let priorDensity, priorCandidates;
  // Geometry membership at a fixed style zoom depends on the decoded tile
  // and compiled layer, not on camera translation. Keep one bounded plan
  // of tile-relative points; fallback masks remain live per frame.
  const DENSITY_CANDIDATE_LIMIT=16384;
  const sameSignature=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>v===b[i]);

  return function draw(context, camera, exactSources, {featureState = () => undefined,getIcon,getMongolianFont,getCjkFont,overviewLanguage,onSymbol,allowFeature,layerClip,legendLayers,onLegendFeature,prepareSources,onDecodedFrame,stationPaint,stationCoverage,stationLayerSelected,stationGrowthFrame,styleZoom=camera.zoom} = {}) {
    const unsupported = [];
    // Keep paint and layout sizes on the ground camera. A style filter
    // determines feature membership at the same zoom as its layer.
    const global = {zoom:camera.zoom}, filterGlobal = {zoom:styleZoom};
    const geometryOrder=createFlatFrameGeometryOrder(global,sharedSortKeys);
    const layerDraws = new Map(), labels=[];
    // Shared within one frame so repeated layers reuse the MVT decoding
    // for each canonical source layer and all its wrapped copies.
    const decoded = new Map();
    // One token per real draw; vector loaders use it for bounded admission.
    // Wrap copies and repeated style layers still share one frame-local result.
    const frame=Symbol();
    const decodedLayer=(vector,name)=>{
      if(!decoded.has(vector))decoded.set(vector,new Map());
      const cache=decoded.get(vector);
      if(!cache.has(name))cache.set(name,vector.layer(name,frame));
      return cache.get(name);
    };
    const sources=prepareSources?.(exactSources,decodedLayer)??exactSources;
    let stationGrowth=1;
    if(stationCoverage){
      const expected=ordered.filter(l=>l.geometry&&l.visibleAt(styleZoom)
        &&STATION_GROWTH_LAYERS.has(l.id)&&(!stationLayerSelected||stationLayerSelected(l.id)));
      const complete=expected.length&&expected.every(l=>stationCoverage(l.source));
      if(complete){
        // The target depends on the camera, style and actual selected decoded
        // tiles, not the animation frame. Do not walk all station points again
        // for each paint of the same settled growth transition.
        const cacheable=!expected.some(l=>l.id.includes('-fallback-'));
        const signature=cacheable?expected.flatMap(l=>(sources.get(l.source)??[]).flatMap(({tile,vector})=>
          [l.id,vector,tile.z,tile.x,tile.y,tile.worldX])):null;
        const old=priorDensity;
        if(cacheable&&old?.camera===camera&&old.styleZoom===styleZoom&&old.signature.length===signature.length
          && signature.every((value,i)=>value===old.signature[i]))stationGrowth=old.stationGrowth;
        else {
          const points=[];
          // A stable signature includes world-copy identity and actual vector
          // objects, plus exact style zoom. Never reuse a failed/incomplete
          // source, changed style, source generation or wrap.
          if(!cacheable||priorCandidates?.styleZoom!==styleZoom||
              !sameSignature(priorCandidates?.signature,signature))priorCandidates=undefined;
          if(priorCandidates?.groups){
            scan: for(const {id,tile,rows} of priorCandidates.groups){
              const [a,b,c,d,tx,ty]=camera.tileTransform(tile);
              for(const row of rows){
                const {f,source,u,v}=row;
                if(allowFeature&&!allowFeature(id,f,tile))continue;
                const x=a*u+c*v+tx,y=b*u+d*v+ty;
                if(x < -GROWTH_HALO||x>camera.width+GROWTH_HALO||y < -GROWTH_HALO||y>camera.height+GROWTH_HALO)continue;
                if(row.typedId===undefined){
                  const identity=stationGrowthIdentity({...f,source},x,y);
                  row.typedId=identity.startsWith('untyped/')?null:identity;
                  points.push({id:identity,x,y});
                }else points.push({id:row.typedId??'untyped/'+x+'/'+y,x,y});
                if(points.length>4096)break scan;
              }
            }
          }else{
            // Build the bounded reusable plan while performing the original
            // exact first-frame scan. No second decode/geometry/filter pass.
            // If the exact scan stops early, the partial plan MUST be discarded.
            let groups=cacheable&&!priorCandidates?[]:null,count=0,finished=true;
            scan: for(const l of expected)for(const {tile,vector} of sources.get(l.source)??[]){
              if(!vector)continue;
              const canonical={z:tile.z,x:tile.x,y:tile.y};
              const [a,b,c,d,tx,ty]=camera.tileTransform(tile);
              const group=groups?{id:l.id,tile,rows:[]}:null;
              const candidates=decodedLayer(vector,l.geometry.sourceLayer);
              for(const f of candidates){
                if(f.type!==1)continue;
                const allowed=!allowFeature||allowFeature(l.id,f,tile);
                if(!allowed&&!groups)continue;
                if(!l.geometry.includes(filterGlobal,f,canonical))continue;
                for(const path of f.paths)for(const p of path){
                  const u=p.x/f.extent,v=p.y/f.extent;
                  const row=groups?{f,source:l.source,u,v,typedId:undefined}:null;
                  if(row){
                    if(++count>DENSITY_CANDIDATE_LIMIT)groups=null;
                    else group.rows.push(row);
                  }
                  if(!allowed)continue;
                  const x=a*u+c*v+tx,y=b*u+d*v+ty;
                  if(x < -GROWTH_HALO||x>camera.width+GROWTH_HALO||y < -GROWTH_HALO||y>camera.height+GROWTH_HALO)continue;
                  const id=stationGrowthIdentity({...f,source:l.source},x,y);
                  if(row)row.typedId=id.startsWith('untyped/')?null:id;
                  points.push({id,x,y});
                  if(points.length>4096){finished=false;break scan;}
                }
              }
              if(groups)groups.push(group);
            }
            if(cacheable&&!priorCandidates)priorCandidates={styleZoom,signature,groups:finished?groups:null};
          }
          stationGrowth=viewportStationGrowth(points,camera.width,camera.height);
          priorDensity=cacheable?{camera,styleZoom,signature,stationGrowth}:undefined;
        }
      } else {priorDensity=undefined;priorCandidates=undefined;}
    }
    if(stationGrowthFrame)stationGrowth=stationGrowthFrame(stationGrowth);
    context.save();
    try {
      const first=ordered[0];
      const startsWithBackground=first?.type==='background' && first.visibleAt(styleZoom);
      if (!startsWithBackground) context.clearRect(0,0,camera.width,camera.height);
      for (const layer of ordered) {
        if (!layer.visibleAt(styleZoom)) continue;
        const {id,type,source,geometry} = layer;
        const tiles = sources.get(source) ?? [];
        let draws = 0;
        if (type === 'background') {
          context.save();
          try {
            const opacity=layer.opacity.evaluate(global), color=layer.color.evaluate(global);
            if (layer===first && !replacesSurface(context,camera,color,opacity)) {
              context.clearRect(0,0,camera.width,camera.height);
            }
            context.globalAlpha *= opacity;
            context.fillStyle = color.toString();
            context.fillRect(0,0,camera.width,camera.height);
          } finally { context.restore(); }
          draws = 1;
        } else if (type === 'raster' || type === 'hillshade') {
          draws = drawFlatRasterLayer(context,camera,tiles,{opacity:layer.opacity?.evaluate(global)??1});
        } else if (layer.label) {
          const candidates=[];
          for (const {tile,vector} of tiles){
            if(!vector)continue;
            const name=layer.label.sourceLayer, decodedFeatures=decodedLayer(vector,name);
            const features=allowFeature?decodedFeatures.filter(feature=>allowFeature(id,feature,tile)):decodedFeatures;
            for(const candidate of flatLabelCandidates(layer.label,features,tile,camera,global,
              featureId=>featureState(source,name,featureId),filterGlobal)) candidates.push(candidate);
          }
          labels.push({id,candidates,source,sourceLayer:layer.label.sourceLayer});
          continue;
        } else if (geometry) {
          const currentStationPaint=type==='circle'&&id.startsWith('station-')?stationPaint?.(layer,camera.zoom,stationGrowth):null;
          const observe=type==='line'&&legendLayers?.has(id)&&onLegendFeature;
          const clip=layerClip?.(id);
          if(clip===false)continue;
          if(clip)context.save();
          try {
            clip?.(context);
            for (const {tile,vector} of tiles) {
              if (!vector) continue;
              const {z,x,y}=tile;
              const canonical={z,x,y};
              const name = geometry.sourceLayer,features=decodedLayer(vector,name);
              const resolve=geometry.prepare?.(global,canonical,filterGlobal) ??
                ((feature,state)=>geometry.resolve(global,feature,state,canonical,filterGlobal));
              drawFlatVectorTile(context,camera,tile,drawFeature=>{
                for (const feature of geometryOrder(geometry,features,canonical)) {
                  if(allowFeature&&!allowFeature(id,feature,tile))continue;
                  const paint = resolve(feature,featureState(source,name,feature.id) ?? {});
                  if (!paint)continue;
                  if(currentStationPaint){
                    paint.radius=currentStationPaint['circle-radius'];
                    paint.strokeWidth=currentStationPaint['circle-stroke-width'];
                    paint.strokeOpacity=currentStationPaint['circle-stroke-opacity'] ?? paint.strokeOpacity;
                  }
                  const count=drawFeature(feature,paint);
                  draws+=count;
                  if(observe&&count&&flatLineIntersectsViewport(camera,tile,feature,
                    paint.width+2*Math.abs(paint.offset)+(paint.gapWidth>0?paint.gapWidth+paint.width:0)))
                    observe(feature.properties);
                }
              });
            }
          } finally {if(clip)context.restore();}
        } else {
          unsupported.push(id);
          continue;
        }
        layerDraws.set(id,draws);
      }
      // Current-language curated stations place first. In the overlapping
      // provider zoom bands, try the finer source before the coarser source.
      // Only actual placement claims a name; other rail labels still precede basemap text.
      labels.sort((a,b)=>flatLabelPriority(b.id)-flatLabelPriority(a.id));
      const groups=new Map(labels.map(group=>[group.id,group]));
      if(labels.length)for(const [id,count] of drawFlatTextLabels(context,camera,labels,{getIcon,getMongolianFont,getCjkFont,overviewLanguage,
        onSymbol:(id,label,bounds)=>onSymbol?.(groups.get(id),label,bounds),
      }))layerDraws.set(id,count);
    } finally { context.restore(); }
    onDecodedFrame?.((vector,name)=>decoded.get(vector)?.get(name));
    return {layerDraws,unsupported};
  };
}
