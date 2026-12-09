import {osmObject} from './map-model.mjs';

export const STATION_GROWTH_LAYERS = new Set([
  'station-world-dots','station-major-dots','station-stationLow-dots',
  'station-stationMed-dots','station-stations-dots','station-provider-dots','station-curated-fallback-dots',
  'station-basemap-fallback-dots',
]);
export const GROWTH_MAX=1.8;
export const GROWTH_HALO=48;
const DENSE=10, ROOMY=28, POINT_LIMIT=4096, PAIR_LIMIT=65536;
const smooth=t=>{const x=Math.max(0,Math.min(1,t));return x*x*(3-2*x);};
export function stationGrowthIdentity(feature, x, y) {
  const id=osmObject(feature);
  return id ? id.type+'/'+id.id : 'untyped/'+x+'/'+y;
}

// Use distance between distinct stations in CSS pixels. Only the tightest
// portion of the view limits growth, but every eligible circle uses the
// same factor. The wider band allows a close pair to enter smoothly.
export function viewportStationGrowth(points,width,height,{complete=true}={}) {
  if(!complete||!Number.isFinite(width)||width<=0||!Number.isFinite(height)||height<=0
    ||points.length>POINT_LIMIT)return 1;
  const unique=new Map();
  let core=0;
  for(const p of points) {
    const {x,y,id}=p;
    if(!Number.isFinite(x)||!Number.isFinite(y)||id==null)continue;
    const edge=Math.max(0,-x,x-width,-y,y-height);
    if(edge>=GROWTH_HALO)continue;
    const center=(x-width/2)**2+(y-height/2)**2;
    const previous=unique.get(id);
    if(previous&&(previous.edge<edge||previous.edge===edge&&(previous.center<center
      ||previous.center===center&&(previous.x<x||previous.x===x&&previous.y<=y))))continue;
    unique.set(id,{x,y,edge,center});
  }
  if(!unique.size)return 1;
  const grid=new Map();
  let crowded=0, pairs=0;
  for(const p of unique.values()) {
    if(p.edge===0)core++;
    const gx=Math.floor(p.x/ROOMY),gy=Math.floor(p.y/ROOMY);
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      for(const q of grid.get((gx+dx)+'/'+(gy+dy))??[]) {
        if(++pairs>PAIR_LIMIT)return 1;
        const distance=Math.hypot(p.x-q.x,p.y-q.y);
        if(distance>=ROOMY)continue;
        const proximity=1-smooth((distance-DENSE)/(ROOMY-DENSE));
        const nearView=(1-smooth(p.edge/GROWTH_HALO))*(1-smooth(q.edge/GROWTH_HALO));
        crowded=Math.max(crowded,proximity*nearView);
        if(crowded===1)return 1;
      }
    }
    const key=gx+'/'+gy;
    if(!grid.has(key))grid.set(key,[]);
    grid.get(key).push(p);
  }
  return core?1+(GROWTH_MAX-1)*(1-crowded):1;
}

// Curves are applied to the viewport's scalar, never independently per dot.
// Clamp clock gaps (e.g. suspension) to keep tile-readiness transitions tame.
export function nextStationGrowth(value,target,elapsed) {
  if(!Number.isFinite(value)||!Number.isFinite(target))return 1;
  if(Math.abs(value-target)<.005)return target;
  return value+(target-value)*(1-Math.exp(-Math.max(0,Math.min(50,elapsed))/55));
}
