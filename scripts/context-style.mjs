import {CONTEXT_CATEGORIES, AREA_CATEGORIES} from '../styles/context.mjs';
import {labelExpression} from '../styles/map-model.mjs';
const base = (id, type, sourceLayer, minzoom, filter) => ({id,type,source:'openmaptiles','source-layer':sourceLayer,minzoom,filter});
const values = (key, list) => ['match',['coalesce',['get',key],''],list,true,false];
// Keep the same precedence as contextCategory for point labels. Coalesce
// alone treats an empty subclass as a distinct, supplied type.
const subtype = ['coalesce',['get','subclass'],''];
const poiType = ['case',['==',subtype,''],['coalesce',['get','class'],''],subtype];
const knownTypes = CONTEXT_CATEGORIES.flatMap(c=>c.values || []);
function poiFilter(c) {
  const specific = c.values && ['match',poiType,c.values,true,false];
  if (!c.classes) return specific;
  const fallback = ['all',values('class',c.classes),['match',poiType,knownTypes,false,true]];
  return specific ? ['any',specific,fallback] : fallback;
}
const text = {
  'text-field':labelExpression('local'),'text-font':['Noto Sans Regular'],
  'text-size':['interpolate',['linear'],['zoom'],9,11,15,12.5],
  'text-variable-anchor':['left','right','top','bottom'],'text-radial-offset':1.1,
  'text-max-width':9,'text-padding':5,'text-optional':true,
  'icon-size':0.75,'icon-padding':4,'icon-allow-overlap':false,'icon-ignore-placement':false,
  'symbol-sort-key':['to-number',['coalesce',['get','rank'],100],100],
};
export function contextLayers() {
  const areas = [], lines = [], labels = [];
  for (const c of AREA_CATEGORIES) {
    const b=base(`context-destinations-${c.id}-area`,'fill','landuse',10,values('class',c.values));
    areas.push({...b,paint:{'fill-color':c.color,'fill-opacity':0.12}});
    lines.push({...b,id:`context-destinations-${c.id}-edge`,type:'line',minzoom:12,paint:{'line-color':c.color,'line-width':0.65,'line-opacity':0.35}});
  }
  areas.push({...base('context-transport-grounds','fill','landuse',12,values('class',['bus_station','railway'])),paint:{'fill-color':'#6ca6a8','fill-opacity':0.2}});
  lines.push({...base('context-transport-grounds-edge','line','landuse',12,values('class',['bus_station','railway'])),paint:{'line-color':'#4d8d91','line-width':1,'line-opacity':0.65}});
  areas.push({...base('context-transport-airport-area','fill','aeroway',10,['all',['==',['geometry-type'],'Polygon'],values('class',['aerodrome','apron','terminal','runway','taxiway'])]),paint:{'fill-color':'#929bc2','fill-opacity':0.25}});
  // Runways as grey-blue strips about their real width (runways about 45 m,
  // taxiways about 20 m), in place of the base map's broad white stripe.
  const runway=['==',['get','class'],'runway'];
  lines.push({...base('context-transport-airport-runways','line','aeroway',10,['all',['==',['geometry-type'],'LineString'],values('class',['runway','taxiway'])]),
    layout:{'line-cap':'butt','line-join':'round'},
    paint:{'line-color':['case',runway,'#8d95b0','#aab1c8'],'line-width':['interpolate',['exponential',2],['zoom'],10,['case',runway,1,0.5],13,['case',runway,2.5,1],16,['case',runway,18,8],19,['case',runway,140,62]],'line-opacity':0.85}});
  lines.push({...base('context-transport-ferry-routes','line','transportation',9,values('class',['ferry'])),paint:{'line-color':'#388b9b','line-width':1.2,'line-opacity':0.65,'line-dasharray':[4,3]}});
  // Destinations are placed below transport and all rail labels. Named major
  // facilities lead; ordinary schools/cultural sites enter a little later.
  const priority=c=>c.group==='transport'?(c.local?(c.id==='bike-parking'?0.5:1):2):0;
  for (const c of [...CONTEXT_CATEGORIES].sort((a,b)=>priority(a)-priority(b))) {
    const airport=c.id==='airport';
    const destination=c.group==='destinations';
    const filter=airport ? ['all',['!',values('class',['military','private'])],['any',['>=',['zoom'],12],values('class',['international']),['!=',['coalesce',['get','iata'],''],'']]]
      : poiFilter(c);
    labels.push({...base(`context-${c.group}-${c.id}-label`,'symbol',airport?'aerodrome_label':'poi',airport?8:(c.zoom||12),filter),
      layout:{...text,'icon-image':`context-${c.id}`,'icon-size':c.local?0.62:c.group==='transport'?0.85:destination?0.55:0.7,
        ...(destination?{'text-size':['interpolate',['linear'],['zoom'],12,10,16,11,19,12],'text-padding':8,'text-radial-offset':0.9}: {})},
      paint:{'text-color':destination?'#707973':c.color,'text-halo-color':'#fffef8','text-halo-width':destination?1:1.8,
        ...(destination?{'icon-opacity':0.7,'text-opacity':0.85}: {})}});
  }
  return {areas,lines,labels};
}
