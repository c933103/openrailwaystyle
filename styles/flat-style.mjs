import {featureFilter, latest, normalizePropertyExpression} from '@maplibre/maplibre-gl-style-spec';

// Use the installed Style Specification evaluator rather than interpreting
// expression syntax separately in the CPU renderer. The caller decides when
// to recompile after paint/layout/filter changes and supplies its same state.
const propertyNames = {
  line: {color:'line-color',opacity:'line-opacity',width:'line-width',dash:'line-dasharray',
    offset:'line-offset',gapWidth:'line-gap-width',blur:'line-blur',lineCap:['layout','line-cap'],lineJoin:['layout','line-join']},
  fill: {color:'fill-color',opacity:'fill-opacity',antialias:'fill-antialias'},
  circle: {color:'circle-color',opacity:'circle-opacity',radius:'circle-radius',
    strokeColor:'circle-stroke-color',strokeWidth:'circle-stroke-width',strokeOpacity:'circle-stroke-opacity'},
};
export function compileFlatGeometryStyle(layer) {
  const {type} = layer;
  if (!Object.hasOwn(propertyNames,type)) throw new TypeError('Not a flat geometry layer');
  const compiled = Object.entries(propertyNames[type]).map(([key, property]) => {
    const [kind,name] = typeof property === 'string' ? ['paint',property] : property;
    const spec = latest[kind + '_' + type][name];
    return [key,normalizePropertyExpression(layer[kind]?.[name] ?? spec.default,spec)];
  });
  // The style-spec evaluator classifies constant/camera expressions as feature
  // independent. Source/composite expressions still evaluate per feature with
  // its state; canonical and both zoom contexts remain bound to this tile.
  const sortSpec = latest.layout_line['line-sort-key'];
  const sortValue = type === 'line' ? layer.layout?.['line-sort-key'] : null;
  const sort = sortValue == null ? null : normalizePropertyExpression(sortValue,sortSpec);
  const {filter,needGeometry} = featureFilter(layer.filter);
  return {
    id: layer.id,
    source: layer.source,
    sourceLayer: layer['source-layer'],
    needGeometry,
    sort,
    // Identical raw expressions use the same Style Specification and inputs.
    sortKey:sort?JSON.stringify(sortValue):null,
    includes: (global,feature,canonical)=>filter(global,feature,canonical),
    visibleAt(zoom) {
      return layer.layout?.visibility !== 'none' &&
        zoom >= (layer.minzoom ?? -Infinity) && zoom < (layer.maxzoom ?? Infinity);
    },
    prepare(global,canonical,filterGlobal=global) {
      let values;
      return (feature,state={})=>{
        if(!filter(filterGlobal,feature,canonical))return null;
        if(!values){
          values=new Array(compiled.length);
          for(let i=0;i<compiled.length;i++){
            const [key,e]=compiled[i];
            if(e.kind==='constant'||e.kind==='camera'){
              const value=e.evaluate(global,feature,state,canonical);
              values[i]=(key==='color'||key==='strokeColor')&&value!=null?value.toString():value;
            }
          }
        }
        const paint={type};
        for(let i=0;i<compiled.length;i++){
          const [key,e]=compiled[i];
          if(e.kind==='constant'||e.kind==='camera')paint[key]=values[i];
          else{
            const value=e.evaluate(global,feature,state,canonical);
            paint[key]=(key==='color'||key==='strokeColor')&&value!=null?value.toString():value;
          }
        }
        if(paint.dash)paint.dashPixels=paint.dash.map(d=>d*paint.width);
        delete paint.dash;
        return paint;
      };
    },
    resolve(global, feature, state = {}, canonical, filterGlobal=global) {
      if (!filter(filterGlobal,feature,canonical)) return null;
      const paint = {type};
      for (const [key, expression] of compiled) paint[key] = expression.evaluate(global,feature,state,canonical);
      for (const key of ['color','strokeColor']) {
        if (paint[key] != null) paint[key] = paint[key].toString();
      }
      if (paint.dash) paint.dashPixels = paint.dash.map(d => d * paint.width);
      delete paint.dash;
      return paint;
    },
  };
}

// Keep unsorted styles on the existing hot path. A sort key controls
// per-tile paint order; queries walk that same order from the top down.
export function flatGeometryOrder(style,features,global,canonical,topFirst=false) {
  if(!style.sort)return features;
  const ranked=features.map(feature=>{
    const key=style.sort.evaluate(global,feature,{},canonical);
    return {feature,key:Number.isFinite(key)?key:0};
  }).sort((a,b)=>a.key-b.key);
  if(topFirst)ranked.reverse();
  return ranked.map(({feature})=>feature);
}

// This cache is strictly frame-local. The decoded feature array and canonical
// tile identify the data; the caller provides one immutable global zoom
// context for this frame. No additional references survive a tile eviction.
export function createFlatFrameGeometryOrder(global, sharedKeys) {
  const cached=new Map();
  return (geometry,features,canonical)=>{
    const key=geometry.sortKey==null?null:JSON.stringify([geometry.source,geometry.sourceLayer,geometry.sortKey]);
    if(!geometry.sort||!sharedKeys.has(key))return flatGeometryOrder(geometry,features,global,canonical);
    if(!cached.has(features))cached.set(features,new Map());
    const groups=cached.get(features),identity=JSON.stringify([key,canonical?.z,canonical?.x,canonical?.y]);
    if(!groups.has(identity))groups.set(identity,flatGeometryOrder(geometry,features,global,canonical));
    return groups.get(identity);
  };
}

// Painting and picking must use the same rendered radius and rim.
export function applyStationCircle(paint, station) {
  paint.radius=station['circle-radius'];
  paint.strokeWidth=station['circle-stroke-width'];
  paint.strokeOpacity=station['circle-stroke-opacity'] ?? paint.strokeOpacity;
}
