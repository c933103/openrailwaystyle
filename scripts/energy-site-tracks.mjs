// Spatial evidence for an industrial area. A siding can enter between two
// vertices outside it, including across a narrow neck of a concave site.
import {insidePolygon} from './osm-geometry.mjs';

const delta=([x,y],[u,v])=>[x-u,y-v];
const cross=([x,y],[u,v])=>x*v-y*u;

function strictInterior(point,polygon) {
  if(!insidePolygon(point,polygon))return false;
  // Interpolating a point on a sloping edge can round either way. Allow for
  // coordinate arithmetic at ±180°, far below OSM's 1e-7 degree precision.
  const epsilon=8*Number.EPSILON*180;
  for(const ring of [polygon.outer,...polygon.inners])for(let i=1;i<ring.length;i++){
    const a=ring[i-1],b=ring[i];
    if(point.some((v,j)=>v<Math.min(a[j],b[j])-epsilon||v>Math.max(a[j],b[j])+epsilon))continue;
    const edge=delta(b,a);
    if(Math.abs(cross(edge,delta(point,a)))<=epsilon*Math.hypot(...edge))return false;
  }
  return true;
}

// Partition each nonzero segment at boundary crossings. Midpoints of the
// resulting intervals distinguish interior length from boundary contact.
// A collinear edge can end in mid-segment, so include its endpoints too.
export function entersSite(line,polygon) {
  for(let i=1;i<line.length;i++){
    const a=line[i-1],step=delta(line[i],a);
    const axis=Math.abs(step[0])>Math.abs(step[1])?0:1;
    if(!step[axis])continue;
    const cuts=[0,1];
    for(const ring of [polygon.outer,...polygon.inners])for(let j=1;j<ring.length;j++){
      const start=delta(ring[j-1],a),edge=delta(ring[j],ring[j-1]);
      const divisor=cross(step,edge);
      if(divisor){
        const t=cross(start,edge)/divisor,u=cross(start,step)/divisor;
        if(u>=0&&u<=1&&t>0&&t<1)cuts.push(t);
      }else if(cross(start,step)===0){
        for(const t of [start[axis]/step[axis],(ring[j][axis]-a[axis])/step[axis]])if(t>0&&t<1)cuts.push(t);
      }
    }
    cuts.sort((x,y)=>x-y);
    for(let j=1;j<cuts.length;j++){
      if(cuts[j-1]===cuts[j])continue;
      const t=(cuts[j-1]+cuts[j])/2;
      if(strictInterior([a[0]+step[0]*t,a[1]+step[1]*t],polygon))return true;
    }
  }
  return false;
}
