import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const {INLAND,CJKV,CHINESE,AREAS}=await import(pathToFileURL(resolve(process.argv[2])).href);
const CELL=4,PAD=.21,STRIDE=2**20;
function index([polygons,others=[],scale=1000]){
 const seg=[],bands=new Map(),cells=new Map();
 const add=(map,key,v)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(v);};
 const ring=line=>{const result=[];let x=0,y=0;for(let i=0;i<line.length;i+=2){x+=line[i];y+=line[i+1];result.push([x,y]);}return result;};
 function edge(a,b,kind,outline){
  const id=seg.length/5;seg.push(...a,...b,kind);
  const sx=a[0]/scale,sy=a[1]/scale,ex=b[0]/scale,ey=b[1]/scale;
  const south=Math.min(sy,ey),north=Math.max(sy,ey);
  if(outline) for(let y=Math.floor(south*CELL);y<=Math.floor(north*CELL);y++) add(bands,y,id);
  const padX=PAD/Math.cos(Math.min(85,Math.max(Math.abs(south),Math.abs(north))+PAD)*Math.PI/180);
  for(let x=Math.floor((Math.min(sx,ex)-padX)*CELL);x<=Math.floor((Math.max(sx,ex)+padX)*CELL);x++)
   for(let y=Math.floor((south-PAD)*CELL);y<=Math.floor((north+PAD)*CELL);y++) {
    if(Math.abs(y)>STRIDE/2)throw new Error('Row exceeds numeric key domain');
    add(cells,x*STRIDE+y,id);
   }
 }
 for(const [line,spans] of polygons){const pts=ring(line), borders=new Uint8Array(pts.length);
  for(let i=0;i<spans.length;i+=2)borders.fill(1,spans[i]+1,spans[i+1]+1);
  for(let i=1;i<pts.length;i++)edge(pts[i-1],pts[i],borders[i],true);}
 for(const line of others){const pts=ring(line);for(let i=1;i<pts.length;i++)edge(pts[i-1],pts[i],2,false);}
 const csr=m=>{const keys=[],offset=[0],ids=[];for(const [k,v] of [...m].sort((a,b)=>a[0]-b[0])){keys.push(k);for(const id of v)ids.push(id);offset.push(ids.length);}return [keys,offset,ids];};
 console.error(JSON.stringify({scale,segments:seg.length/5,rows:bands.size,cells:cells.size,refs:[bands,cells].map(m=>[...m.values()].reduce((a,b)=>a+b.length,0))}));
 // Use explicit little-endian words: do not assume the generating system's ABI.
 function pack(a){const b=Buffer.alloc(a.length*4);a.forEach((v,i)=>b.writeInt32LE(v,i*4));return b.toString('base64');}
 return [scale,pack(seg),...csr(bands).map(pack),...csr(cells).map(pack)];
}
const items=Object.fromEntries([['inland',INLAND],['cjkv',CJKV],['zh',CHINESE],...Object.entries(AREAS).map(([k,p])=>[k,[p,[],10000]])].map(([k,a])=>[k,index(a)]));
writeFileSync(process.argv[3],`// Diagnostic precomputed index; regenerated from the pinned source geometry.\nexport default ${JSON.stringify(items)};\n`);
