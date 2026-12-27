import {firefox} from '/opt/codex/cua_node/lib/node_modules/playwright/index.mjs';
import {build} from '/tmp/atlas0940/node_modules/esbuild/lib/main.js';
import {readFile,writeFile} from 'node:fs/promises'; import {gunzipSync} from 'node:zlib';import {createHash} from 'node:crypto';
const dir='/tmp/atlas0740/integrated/styles', sha=x=>createHash('sha256').update(x).digest('hex');
const names=['flat-vector.mjs','flat-style.mjs','flat-frame.mjs','flat-camera.mjs','world.style.json'];
const identity=Object.fromEntries(await Promise.all(names.map(async n=>[n,sha(await readFile(dir+'/'+n))])));
const style=JSON.parse(await readFile(dir+'/world.style.json')).layers.filter(x=>x['source-layer']==='atlas_mainline_overview' && x.metadata['atlas:views'].includes('infrastructure'));
const manifest=JSON.parse(await readFile('/tmp/atlas0440/live-manifest.json')),index=JSON.parse(await readFile('/tmp/atlas0440/index.json'));
const payloads=[];for(const key of ['2/1/1','2/2/1','2/1/2','2/2/2']){const gz=await readFile('/tmp/atlas0840/data/'+key.replaceAll('/','-')+'.pbf.gz');const e=index.tiles.find(x=>x.key===key);if(e.sha256!==sha(gz)||e.bytes!==gz.length)throw Error(key);const b=gunzipSync(gz);payloads.push({key,b64:b.toString('base64'),sha:sha(gz),rawSha:sha(b),bytes:b.length});}
const src=`
import {flatVectorTile,createFlatVectorLayerCache,drawFlatVectorTile} from '${dir}/flat-vector.mjs';
import {compileFlatFrame} from '${dir}/flat-frame.mjs';
import {compileFlatFrame as preparedFrame} from "/tmp/atlas1040/candidate/styles/flat-frame.mjs";
import {compileFlatGeometryStyle,flatGeometryOrder} from '${dir}/flat-style.mjs';
import {compileFlatGeometryStyle as prepareStyle} from '/tmp/atlas1040/candidate/styles/flat-style.mjs';
import {flatCamera} from '${dir}/flat-camera.mjs';
const camera=flatCamera({center:[15,35],zoom:2.2,width:412,height:732,bearing:0});
const canvas=document.createElement('canvas');canvas.width=824;canvas.height=1464;document.body.append(canvas);
const ctx=canvas.getContext('2d');ctx.scale(2,2);let strokes=0;const stroke=ctx.stroke.bind(ctx);ctx.stroke=(...a)=>{strokes++;return stroke(...a)};
const hash=()=>{let h=2166136261;for(const v of ctx.getImageData(0,0,824,1464).data)h=Math.imul(h^v,16777619);return h};
let fixture, style, trial;
window.setup=(p,s)=>{style=s;fixture=p.map(({key,b64})=>{const [z,x,y]=key.split('/').map(Number);return {key,tile:{z,x,y,worldX:x},bytes:Uint8Array.from(atob(b64),c=>c.charCodeAt(0))}});};
window.init=(budget,kind)=>{const cache=createFlatVectorLayerCache(budget);let metrics=[];
const tiles=fixture.map(({key,tile,bytes})=>{const v=flatVectorTile(bytes,cache);return {key,tile,vector:{layer(name,frame){const start=performance.now();const f=v.layer(name,frame);const t=performance.now()-start;
metrics.push({key,name,t,n:f.length,same:this.prev?.deref()===f});this.prev=new WeakRef(f);return f},release(){v.release()}}}});
const draw=(kind.startsWith('B')?preparedFrame:compileFlatFrame)(style);const sources=new Map([[style[0].source,tiles]]);const active=style.filter(s=>(s.minzoom??-Infinity)<=camera.zoom&&(s.maxzoom??Infinity)>camera.zoom);const c=active.map(s=>compileFlatGeometryStyle(s));
trial={kind,cache,tiles,metrics:()=>metrics,reset:()=>metrics=[],draw,sources,active,c};};
window.frame=()=>{trial.reset();strokes=0;const t=performance.now(),result=trial.draw(ctx,camera,trial.sources),elapsed=performance.now()-t;return {elapsed,decode:trial.metrics(),strokes,draws:[...result.layerDraws]};};
window.hash=hash;
window.split=()=>{const {c,tiles}=trial;const global={zoom:camera.zoom},frame=Symbol(),rows=[];for(const {tile,vector,key} of tiles){const canonical={z:tile.z,x:tile.x,y:tile.y};const t0=performance.now();const fs=vector.layer('atlas_mainline_overview',frame);const td=performance.now();let units=1;
for(const f of fs){units++;for(const p of f.paths)units+=1+p.length;for(const [k,v] of Object.entries(f.properties)){units+=1+Math.ceil(k.length/32);if(typeof v==='string')units+=Math.ceil(v.length/32)}}
for(const g of c){let a=performance.now();const ordered=flatGeometryOrder(g,fs,global,canonical);let b=performance.now();const accepted=[];for(const f of ordered){const paint=g.resolve(global,f,{},canonical);if(paint)accepted.push([f,paint])}let d=performance.now();ctx.clearRect(0,0,412,732);let n=0;strokes=0;let e=performance.now();drawFlatVectorTile(ctx,camera,tile,draw=>{for(const [f,p] of accepted)n+=draw(f,p)});const end=performance.now();rows.push({key,id:g.id,n,strokes,features:fs.length,units,decode:td-t0,sort:b-a,style:d-b,submit:end-e});}}
return rows;};

window.kernel=()=>{
 const global={zoom:camera.zoom},frame=Symbol(),active=style.filter(s=>(s.minzoom??-Infinity)<=camera.zoom&&(s.maxzoom??Infinity)>camera.zoom);
 const entries=active.flatMap(s=>{
  const a=compileFlatGeometryStyle(s),b=prepareStyle(s);
  return fixture.map(({tile,bytes,key})=>{const f=flatVectorTile(bytes).layer(a.sourceLayer),canonical={z:tile.z,x:tile.x,y:tile.y};return {a,b,key,tile,canonical,ordered:flatGeometryOrder(a,f,global,canonical)}});
 });
 let sum=0;
 function run(label){let t=performance.now(),n=0,sig=0;const paints=[];for(const {a,b,canonical,ordered,tile} of entries){
 const resolve=label==='A'?(f)=>a.resolve(global,f,{},canonical):b.prepare(global);
 const result=[];for(const f of ordered){const paint=resolve(f,{},canonical);if(paint){n++;sig+=paint.width+paint.opacity+paint.color.length;result.push([f,paint])}}
 paints.push({tile,result});
 }
 const styleTime=performance.now()-t;ctx.clearRect(0,0,412,732);strokes=0;t=performance.now();for(const {tile,result} of paints)drawFlatVectorTile(ctx,camera,tile,draw=>{for(const [f,paint] of result)draw(f,paint)});
 const submit=performance.now()-t;return {label,n,sig,strokes,styleTime,submit};}
 const rows=[];for(let i=0;i<4;i++)run(i%2?'A':'B');
 for(const label of ['A','B','B','A','B','A','A','B','A','B','B','A','B','A','A','B'])rows.push(run(label));
 return rows;
};

window.dispose=()=>{trial.tiles.forEach(x=>x.vector.release());trial=null;ctx.clearRect(0,0,412,732);};
`;
const js=(await build({stdin:{contents:src,resolveDir:'/tmp/atlas0940'},bundle:true,write:false,format:'iife',platform:'browser'})).outputFiles[0].text;
const browser=await firefox.launch({executablePath:'/workspace/scratch/bbca2890f602/atlas-firefox-test/browsers/firefox-1497/firefox/firefox',headless:true,timeout:25000,firefoxUserPrefs:{'network.proxy.type':1,'network.proxy.http':'127.0.0.1','network.proxy.http_port':9,'network.proxy.ssl':'127.0.0.1','network.proxy.ssl_port':9,'network.proxy.no_proxies_on':'localhost, 127.0.0.1','network.dns.disablePrefetch':true,'network.trr.mode':5,'network.http.speculative-parallel-limit':0,'network.captive-portal-service.enabled':false}});
const out={browser:browser.version(),identity,generation:manifest.generation,payloads:payloads.map(({b64,...x})=>x),style:style.map(x=>x.id),trials:[]};
try{const p=await browser.newPage();await p.addScriptTag({content:js});await p.evaluate(([p,s])=>setup(p,s),[payloads,style]);out.rows=await p.evaluate(()=>kernel());await writeFile('/tmp/atlas1040/style-kernel-firefox.json',JSON.stringify(out,null,2));console.log(JSON.stringify(out.rows));}finally{await browser.close()}
