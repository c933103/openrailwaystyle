import {validPoint,bounds} from './osm-geometry.mjs';
import {mappedSiding,networkPolygons} from './energy-network-data.mjs';

// Keep coordinates as pairs of doubles. Among millions of railway ways,
// allocate JS point arrays only for candidates at the selected site.
const PAGE=1024*1024;
const bin=(x,y)=>(((x+1800)%3600+3600)%3600)*2048+y;
function bins(w,s,e,n,visit) {
  const x0=Math.floor(w*10),y0=Math.floor(s*10);
  const x1=Math.floor(e*10),y1=Math.floor(n*10);
  if((x1-x0+1)*(y1-y0+1)>1000)return false;
  for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)visit(bin(x,y));
  return true;
}

export class PackedTracks {
  constructor() {
    this.pages=[];
    this.bins=new Map();
    this.wide=[];
    this.cursor=0;
  }
  add(e) {
    const line=e.geometry;
    if(!line||line.length<2||!line.every(validPoint))throw new Error('Incomplete track '+e.id);
    const size=6+2*line.length;
    if(size>PAGE)throw new Error('Invalid OSM way length '+e.id);
    if(this.cursor%PAGE+size>PAGE)this.cursor+=PAGE-this.cursor%PAGE;
    const address=this.cursor,offset=address%PAGE;
    const page=this.pages[Math.floor(address/PAGE)]??=new Float64Array(PAGE);
    let w=Infinity,s=Infinity,east=-Infinity,n=-Infinity,i=offset+6;
    for(const {lon,lat} of line) {
      page[i++]=lon;page[i++]=lat;
      w=Math.min(w,lon);s=Math.min(s,lat);east=Math.max(east,lon);n=Math.max(n,lat);
    }
    page.set([w,s,east,n,e.id,mappedSiding(e.tags)?line.length:-line.length],offset);
    this.cursor+=size;
    if(!bins(w,s,east,n,key=>{
      let entries=this.bins.get(key);
      if(!entries)this.bins.set(key,entries=[]);
      entries.push(address);
    }))this.wide.push(address);
  }
  nearby(element,polygons=networkPolygons(element)) {
    if(!polygons.length||polygons.some(p=>p.box[2]-p.box[0]>180))return [];
    const [w,s,e,n]=bounds(polygons.flatMap(p=>p.outer));
    // Use a conservative envelope for the same projection as railRelationship.
    const dy=35/111195+1e-10;
    const dx=Math.min(180,dy/Math.max(Number.EPSILON,Math.cos(Math.max(Math.abs(s),Math.abs(n))*Math.PI/180)));
    const found=new Set(),tracks=[];
    const include=address=>{
      const page=this.pages[Math.floor(address/PAGE)],i=address%PAGE;
      if(page[i+3]<s-dy||page[i+1]>n+dy)return;
      const left=page[i],right=page[i+2];
      // A crossing of the dateline is itself evidence of ambiguity. Do
      // not discard it just because neither endpoint enters the envelope.
      if(right-left<=180&&(left>e+dx||right<w-dx)&&left+360>e+dx&&right-360<w-dx)return;
      if(found.has(address))return;
      found.add(address);
      const count=page[i+5],line=[];
      for(let j=i+6,end=j+2*Math.abs(count);j<end;j+=2)line.push([page[j],page[j+1]]);
      tracks.push({id:'way-'+page[i+4],line,mappedSiding:count>0});
    };
    for(const address of this.wide)include(address);
    if(!bins(w-dx,s-dy,e+dx,n+dy,key=>{
      const entries=this.bins.get(key);
      if(entries)for(const address of entries)include(address);
    }))for(const entries of this.bins.values())for(const address of entries)include(address);
    return tracks;
  }
  clear() {
    this.pages=[];
    this.bins.clear();
    this.wide=[];
    this.cursor=0;
  }
}
