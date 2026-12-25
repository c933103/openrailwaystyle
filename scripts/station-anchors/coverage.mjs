import {createHash} from 'node:crypto';
// Deterministic coverage from the exact rail index and region plan. Bounding
// boxes prune candidates but never decide coverage; holes and pieces matter.
const coordinate = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
  && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const ring = r => Array.isArray(r) && r.length >= 4 && r.every(coordinate)
  && r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1];
const polygon = parts => Array.isArray(parts) && parts.length > 0
  && parts.every(p => Array.isArray(p) && p.length && p.every(ring));
const bounds = r => r.reduce(([w,s,e,n],[x,y]) =>
  [Math.min(w,x),Math.min(s,y),Math.max(e,x),Math.max(n,y)],[Infinity,Infinity,-Infinity,-Infinity]);
const includes = ([w,s,e,n],[x,y]) => w-1e-9<=x && x<=e+1e-9 && s-1e-9<=y && y<=n+1e-9;
function ringState(r,[x,y]) {
  let inside=false;
  for(let i=1;i<r.length;i++) {
    const [a,b]=r[i-1], [c,d]=r[i];
    const len=Math.hypot(c-a,d-b);
    if (len>0 && includes([Math.min(a,c),Math.min(b,d),Math.max(a,c),Math.max(b,d)],[x,y])
       && Math.abs((x-a)*(d-b)-(y-b)*(c-a)) <= 1e-9*len) return 2;
    if ((b>y)!==(d>y) && x < (c-a)*(y-b)/(d-b)+a) inside=!inside;
  }
  return Number(inside);
}
// The plan can use an explicit full-longitude rectangle (Antarctica).
// It covers every longitude in its band. Keep all other uncut rings unknown.
function fullLongitudeBand([outer,...holes]) {
  if(holes.length || outer.length!==5)return false;
  const [w,s,e,n]=bounds(outer);
  if(w!==-180 || e!==180 || s>=n)return false;
  const corners=new Set(outer.slice(0,4).map(([x,y])=>x+','+y));
  return corners.size===4 && outer.every(([x,y],i)=>
    (x===w || x===e) && (y===s || y===n) &&
    (!i || x===outer[i-1][0] || y===outer[i-1][1]));
}
function prepared(parts) {
  if(!polygon(parts))return null;
  // The existing plan normalizes cuts at ±180 and stores planar geometry.
  // An uncut >180 degree edge is not safe to classify as the smaller side.
  if(parts.some(p=>!fullLongitudeBand(p)&&p.some(r=>r.some((v,i)=>i&&Math.abs(v[0]-r[i-1][0])>180))))return null;
  return parts.map(([outer,...holes])=>({outer,holes,box:bounds(outer)}));
}
function contains(parts,v) {
  // Both longitude representations of the same point at the cut are valid.
  const variants=Math.abs(v[0])===180?[v,[-v[0],v[1]]]:[v];
  return variants.some(point=>parts.some(({outer,holes,box})=>{
    if(!includes(box,point))return false;
    const outerState=ringState(outer,point);
    if(outerState===2)return true;
    return outerState===1 && !holes.some(h=>ringState(h,point)===1);
  }));
}
const own=(o,k)=>Object.hasOwn(o??{},k)?o[k]:undefined;
export function anchorCoverageDigest(plan) {
  if(plan?.valid!==true||typeof plan.sourceDate!=='string'||!Array.isArray(plan.regions))return null;
  if(plan.regions.some(p=>typeof p?.id!=='string'||!p.id))return null;
  const entries=plan.regions.map(({id,polygon})=>[id,polygon??null]).sort(([a],[b])=>a<b?-1:a>b?1:0);
  if(entries.some(([id],i)=>i>0&&id===entries[i-1][0]))return null;
  return createHash('sha256').update(JSON.stringify([plan.sourceDate,entries])).digest('hex');
}
export function regionCoverage(index, plan) {
  if(index?.schema!==1 || plan?.valid!==true || index.planSourceDate!==plan.sourceDate
    || !Array.isArray(plan.regions) || !Array.isArray(index.missing)) return null;
  const planned=new Map();
  for(const item of plan.regions) {
    if(typeof item.id!=='string'||!item.id||planned.has(item.id))return null;
    planned.set(item.id,item.polygon);
  }
  const stored=Object.keys(index.regions??{});
  const absent=[...planned.keys()].filter(id=>!Object.hasOwn(index.regions??{},id)).sort();
  const indexedAbsent=[...index.missing].sort();
  if(JSON.stringify(absent)!==JSON.stringify(indexedAbsent))return null;
  const entries=[...new Set([...stored,...absent])].sort();
  const geometry=entries.map(id=>({
    id,
    // A kept old extract has its own admitted polygon. Its current planned
    // area also matters when larger: unavailable sidecar cannot be assumed
    // to resolve a station there just because a newer polygon moved.
    file: prepared(own(index.polygons,id)),
    plan: prepared(planned.get(id)),
    stored: stored.includes(id),
    planned: planned.has(id),
  }));
  return points=>{
    if(!Array.isArray(points)||!points.length||!points.every(coordinate))return null;
    return geometry.filter(g=>{
      if((g.stored&&!g.file)||(g.planned&&!g.plan))return true;
      return points.some(point=>[g.file,g.plan].some(p=>p&&contains(p,point)));
    }).map(g=>g.id);
  };
}
