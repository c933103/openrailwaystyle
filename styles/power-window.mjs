// Longitudes are unwrapped around the view. A dateline-spanning geometry
// stays a candidate in either hemisphere. Never clip a selected shape.
function viewport(map) {
  const projection=map.platformProjection;
  if(projection) {
    const box=projection.getContainer();
    const w=box?.clientWidth,h=box?.clientHeight;
    const center=map.getCenter()?.[0];
    if(!w||!h||!Number.isFinite(center))return;
    const corners=[[0,0],[0,h],[w,0],[w,h]].map(p=>projection.unproject(p));
    const x=corners.map(p=>p.lng+360*Math.round((center-p.lng)/360));
    const y=corners.map(p=>p.lat);
    return [Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)];
  }
  const b=map.getBounds?.();
  if(!b)return;
  const west=b.getWest(),east=b.getEast();
  return [west,b.getSouth(),east<west?east+360:east,b.getNorth()];
}
export function powerView(map) {
  try {
    const b=viewport(map);
    if(b?.every(Number.isFinite)&&b[0]<b[2]&&b[1]<b[3])return b;
  } catch {}
  // A camera may be absent during style replacement. The unbounded
  // fallback also supports readers without a projection.
  return null;
}
export function padView(view) {
  if(!view)return null;
  const [w,s,e,n]=view,dx=(e-w)/2,dy=(n-s)/2;
  return [w-dx,Math.max(-90,s-dy),e+dx,Math.min(90,n+dy)];
}
export function coversView(area,view) {
  if(!area)return true;
  if(!view||area[1]>view[1]||area[3]<view[3])return false;
  const shift=360*Math.round((area[0]+area[2]-view[0]-view[2])/720);
  return area[2]-area[0]>=360||(area[0]<=view[0]+shift&&area[2]>=view[2]+shift);
}

function extend(box,points) {
  if(!Array.isArray(points))return;
  if(typeof points[0]==='number'){
    box[0]=Math.min(box[0],points[0]);box[1]=Math.min(box[1],points[1]);
    box[2]=Math.max(box[2],points[0]);box[3]=Math.max(box[3],points[1]);
  } else for(const part of points)extend(box,part);
}
function bounds(box,geometry) {
  if(geometry?.type==='GeometryCollection'){
    for(const g of geometry.geometries)bounds(box,g);
  } else extend(box,geometry?.coordinates);
}
export function powerIndex(data) {
  if(data?.type!=='FeatureCollection'||!Array.isArray(data.features))throw new Error('Invalid railway energy supply snapshot');
  const boxes=new Float64Array(data.features.length*4);
  for(let i=0;i<data.features.length;i++) {
    const box=[Infinity,Infinity,-Infinity,-Infinity];
    bounds(box,data.features[i].geometry);
    boxes.set(box.every(Number.isFinite)?box:[-180,-90,180,90],4*i);
  }
  return area=>{
    if(!area)return data;
    const [w,s,e,n]=area,features=[];
    for(let j=0;j<boxes.length;j+=4){
      if(boxes[j+1]>n||boxes[j+3]<s)continue;
      const left=boxes[j],right=boxes[j+2];
      // Include lines crossing the window even if both endpoints are outside.
      if(right-left<=180&&left+360*Math.ceil((w-right)/360)>e)continue;
      features.push(data.features[j/4]);
    }
    return {...data,features};
  };
}

export async function decodePowerBytes(buffer) {
  const bytes=new Uint8Array(buffer);
  const text=bytes[0]===0x1f&&bytes[1]===0x8b
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : new TextDecoder().decode(bytes);
  return JSON.parse(text);
}
