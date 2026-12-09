import {latest, normalizePropertyExpression} from '@maplibre/maplibre-gl-style-spec';
import {drawFlatRasterLayer} from './flat-raster.mjs';
import {flatReliefPaint} from './flat-relief.mjs';
import {compileFlatGeometryStyle,flatGeometryOrder} from './flat-style.mjs';
import {drawFlatVectorTile,flatLineIntersectsViewport} from './flat-vector.mjs';
import {compileFlatTextLabel,flatLabelPriority,drawFlatTextLabels,flatLabelCandidates} from './flat-labels.mjs';

function paintExpression(layer, name) {
  const spec = latest['paint_' + layer.type][name];
  return normalizePropertyExpression(layer.paint?.[name] ?? spec.default, spec);
}

// Prepare one ordered style for repeat frames. The application owns data
// loading, permissions, style mutations and the lifetime of decoded tiles.
// Recompile after style changes. Unsupported visible layers are surfaced,
// rather than treated as successfully rendered.
export function compileFlatFrame(layers) {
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
      compiled.geometry = compileFlatGeometryStyle(layer);
    }
    if (type==='symbol') compiled.label=compileFlatTextLabel(layer);
    return compiled;
  });
  return function draw(context, camera, sources, {featureState = () => undefined,getIcon,getMongolianFont,getCjkFont,overviewLanguage,onSymbol,allowFeature,layerClip,legendLayers,onLegendFeature,stationPaint,styleZoom=camera.zoom} = {}) {
    const unsupported = [];
    // Keep paint and layout sizes on the ground camera. A style filter
    // determines feature membership at the same zoom as its layer.
    const global = {zoom:camera.zoom}, filterGlobal = {zoom:styleZoom};
    const layerDraws = new Map(), labels=[];
    // Shared within one frame so repeated layers reuse the MVT decoding
    // for each canonical source layer and all its wrapped copies.
    const decoded = new Map();
    // One token per real draw; vector loaders use it for bounded admission.
    // Wrap copies and repeated style layers still share one frame-local result.
    const frame=Symbol();
    context.save();
    try {
      context.clearRect(0,0,camera.width,camera.height);
      for (const layer of ordered) {
        if (!layer.visibleAt(styleZoom)) continue;
        const {id,type,source,geometry} = layer;
        const tiles = sources.get(source) ?? [];
        let draws = 0;
        if (type === 'background') {
          context.save();
          try {
            context.globalAlpha *= layer.opacity.evaluate(global);
            context.fillStyle = layer.color.evaluate(global).toString();
            context.fillRect(0,0,camera.width,camera.height);
          } finally { context.restore(); }
          draws = 1;
        } else if (type === 'raster' || type === 'hillshade') {
          draws = drawFlatRasterLayer(context,camera,tiles,{opacity:layer.opacity?.evaluate(global)??1});
        } else if (layer.label) {
          const candidates=[];
          for (const {tile,vector} of tiles){
            if(!vector)continue;
            if(!decoded.has(vector))decoded.set(vector,new Map());
            const cached=decoded.get(vector),name=layer.label.sourceLayer;
            if(!cached.has(name))cached.set(name,vector.layer(name,frame));
            const features=allowFeature?cached.get(name).filter(feature=>allowFeature(id,feature,tile)):cached.get(name);
            for(const candidate of flatLabelCandidates(layer.label,features,tile,camera,global,
              featureId=>featureState(source,name,featureId),filterGlobal)) candidates.push(candidate);
          }
          labels.push({id,candidates,source,sourceLayer:layer.label.sourceLayer});
          continue;
        } else if (geometry) {
          const currentStationPaint=type==='circle'&&id.startsWith('station-')?stationPaint?.(layer,camera.zoom):null;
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
              if (!decoded.has(vector)) decoded.set(vector,new Map());
              const cached = decoded.get(vector);
              const name = geometry.sourceLayer;
              if (!cached.has(name)) cached.set(name,vector.layer(name,frame));
              drawFlatVectorTile(context,camera,tile,drawFeature=>{
                for (const feature of flatGeometryOrder(geometry,cached.get(name),global,canonical)) {
                  if(allowFeature&&!allowFeature(id,feature,tile))continue;
                  const paint = geometry.resolve(global,feature,featureState(source,name,feature.id) ?? {},canonical,filterGlobal);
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
      // Accepted curated stations claim their identities before provider
      // overview labels. Other railway labels still place before basemap text.
      labels.sort((a,b)=>flatLabelPriority(b.id)-flatLabelPriority(a.id));
      const groups=new Map(labels.map(group=>[group.id,group]));
      if(labels.length)for(const [id,count] of drawFlatTextLabels(context,camera,labels,{getIcon,getMongolianFont,getCjkFont,overviewLanguage,
        onSymbol:(id,label,bounds)=>onSymbol?.(groups.get(id),label,bounds),
      }))layerDraws.set(id,count);
    } finally { context.restore(); }
    return {layerDraws,unsupported};
  };
}
