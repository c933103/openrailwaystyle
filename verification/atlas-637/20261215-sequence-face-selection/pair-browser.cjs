const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {createServer}=require('node:http');
const assert=require('node:assert/strict');
const {join}=require('node:path');
const {chromium}=require(join(process.env.ATLAS_PROJECT,'node_modules/playwright'));
const clip=process.env.ATLAS_IVS_INPUTS;
const lookup={
 '/v6/maplibre-gl.mjs':['package/dist/maplibre-gl.mjs','text/javascript'],
 '/v6/maplibre-gl-shared.mjs':['package/dist/maplibre-gl-shared.mjs','text/javascript'],
 '/v6/maplibre-gl-worker.mjs':['package/dist/maplibre-gl-worker.mjs','text/javascript'],
 '/v6/maplibre-gl.css':['package/dist/maplibre-gl.css','text/css'],
 '/preview-SC.otf':[join(clip,'preview-SC.otf'),'font/otf'],
 '/preview-TC.otf':[join(clip,'preview-TC.otf'),'font/otf'],
 '/jigmo.woff2':[join(clip,'rare-10671435.xyz.woff2'),'font/woff2'],
 '/atlas-SC.woff2':[join(process.env.ATLAS_PROJECT,'styles/fonts/atlas-cjk-sc-v1.woff2'),'font/woff2'],
 '/atlas-TC.woff2':[join(process.env.ATLAS_PROJECT,'styles/fonts/atlas-cjk-tc-v1.woff2'),'font/woff2'],
};
const hashes=Object.fromEntries(Object.entries(lookup).map(([key,[p]])=>[key,createHash('sha256').update(readFileSync(p)).digest('hex')]));
assert.equal(hashes['/v6/maplibre-gl.mjs'],'69aabd76b8f12c0ea23ad7baa1aa2450bf03779260c27cec184c17db25468dbc');
const manifest=JSON.parse(readFileSync('pairs.json'));
for(const [name,row] of Object.entries(manifest))assert.equal(hashes['/'+name],row.sha256);
const stock=readFileSync('package/dist/maplibre-gl.mjs','utf8');
function one(source,needle,value){assert.equal(source.split(needle).length,2,needle);return source.replace(needle,value);}
let patched=one(stock,'getFontFamily(e,o,`normal`)','getFontFamily(e,o,`normal`,t)');
patched=one(patched,'getFontFamily(t,n.codePointAt(0),r)','getFontFamily(t,n.codePointAt(0),r,n)');
patched=one(patched,'async getFontFamily(e,t,n){',`async getFontFamily(e,t,n,cluster){
 if(cluster&&cluster.length>String.fromCodePoint(t).length){
   const manifest=${JSON.stringify(manifest)};
   for(const name of e.split(','))for(const face of this._faces[name.trim()]??[]){
     if(!face.ranges.some(r=>t>=r.start&&t<=r.end))continue;
     const match=manifest[new URL(face.url).pathname.slice(1)];
     if(!match||!Object.hasOwn(match.pairs,cluster))continue;
     face.loads.normal??=this._loadFontFace(face,'normal');
     const data=face.data;
     const family=await face.loads.normal;
     if(!family)continue;
     if(n==='normal')return family;
     face.loads[n]??=this._loadFontFace(face,n,data);
     return face.loads[n];
   }
 }`);
const server=createServer((req,res)=>{
 if(req.url?.startsWith('/pair/maplibre-gl.mjs')){res.setHeader('Content-Type','text/javascript');res.end(patched);return;}
 if(req.url?.startsWith('/pair/'))req.url=req.url.replace('/pair/','/v6/');
 if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset=utf-8><link rel="stylesheet" href="/v6/maplibre-gl.css"><style>html,body,#map{margin:0;width:100%;height:100%}</style><div id="map"></div>');return;}
 if(req.url.startsWith('/glyphs/')){res.writeHead(404);res.end();return;}
 const [path,type]=lookup[new URL(req.url,"http://localhost").pathname]||[];if(!path){res.writeHead(404);res.end();return;}
 const b=readFileSync(path);res.writeHead(200,{'Content-Type':type,'Content-Length':b.length});res.end(b);
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.ATLAS_CHROMIUM,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
 try {
 for(const lang of ['SC','TC']) for(const order of ['baseline','preview','bare-first','pair-first','reject','delay','collision-off','collision-on']) {
  const p=await browser.newPage({viewport:{width:960,height:680}});
  const requests=[],external=[];
  await p.route('**/*',r=>{const u=r.request().url();if(u.startsWith(origin+'/')){requests.push(u.slice(origin.length));if(u.endsWith('.otf')){if(order==='reject')return r.fulfill({status:503,body:'fixture refused'});if(order==='delay')return new Promise(resolve=>setTimeout(resolve,350)).then(()=>r.continue());}return r.continue();}external.push(u);return r.abort();});
  await p.goto(origin);
  const result=await p.evaluate(async({lang,order})=>{
   const M=await import(order==='baseline'||order==='preview'||order==='collision-off'?'/v6/maplibre-gl.mjs':'/pair/maplibre-gl.mjs');
   const preview={url:location.origin+'/preview-'+lang+'.otf','unicode-range':['U+31350','U+6CE8','U+666E','U+901A']};
   const fallback=[{url:location.origin+'/jigmo.woff2','unicode-range':['U+31350']},{url:location.origin+'/atlas-'+lang+'.woff2','unicode-range':['U+6CE8','U+666E','U+901A']}];
   const faces=order==='preview'?[preview]:[...fallback,preview];
   const ranges=[0x31350,0x6ce8,0xe0100,0xe0102,0xe01ef];
   const trace=[], original=[];
   for(const ctor of [window.CanvasRenderingContext2D,window.OffscreenCanvasRenderingContext2D].filter(Boolean))for(const method of ['measureText','fillText']){
    const old=ctor.prototype[method];original.push([ctor,method,old]);ctor.prototype[method]=function(s,...args){const cp=[...s].map(c=>c.codePointAt(0));if(cp.some(x=>ranges.includes(x)))trace.push([method,cp,this.font]);return old.call(this,s,...args);};
   }
   const texts=[[0x31350],[0x31350,0xe0100],[0x31350,0xe01ef],[0x6ce8],[0x6ce8,0xe0102],[0x6ce8,0xe01ef],[0x666e,0x901a]];
   const point=(x,y)=>{const scale=512*2**6;return [(x-480)*360/scale,Math.atan(Math.sinh(-2*Math.PI*(y-340)/scale))*180/Math.PI];};
   if(order.startsWith('collision'))texts[6]=[0x666e,0x901a,0x20,0x666e,0x901a];
   const features=texts.map((n,i)=>({type:'Feature',id:i+1,properties:{name:String.fromCodePoint(...n)},geometry:{type:'Point',coordinates:point(order.startsWith('collision')&&i===6?710:i%2?660:260,order.startsWith('collision')&&i===6?85:85+Math.floor(i/2)*155)}}));
   document.getElementById('map').lang=lang==='SC'?'zh-Hans':'zh-Hant';
   const phase=order==='bare-first'?[0,3,6]:order==='pair-first'?[1,4,6]:null;
   const collection=features=>({type:'FeatureCollection',features});
   const opts={container:'map',center:[0,0],zoom:6,attributionControl:false,canvasContextAttributes:{preserveDrawingBuffer:true},style:{version:8,glyphs:location.origin+'/glyphs/{fontstack}/{range}.pbf','font-faces':{Probe:faces},sources:{f:{type:'geojson',data:collection(phase?phase.map(i=>features[i]):features)}},layers:[{id:'probe',type:'symbol',source:'f',layout:{'text-field':['get','name'],'text-font':['Probe'],'text-size':48,'text-max-width':order.startsWith('collision')?2:10,'text-allow-overlap':!order.startsWith('collision'),'text-ignore-placement':!order.startsWith('collision')},paint:{'text-color':'#ffffff','text-halo-width':0}}]}};
   const map=new M.Map(opts), errors=[];
   map.on('error',e=>errors.push(String(e.error)));
   const idle=()=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error(JSON.stringify({errors,trace}))),15000); map.once('idle',()=>{clearTimeout(timer);resolve();});});
   await idle();
   const first=Array.from(new Set(map.queryRenderedFeatures({layers:['probe']}).map(f=>f.id))).sort();
   const frozen=()=>Object.fromEntries(Object.entries(map.style.glyphManager.entries.Probe?.glyphs?.default||{}).map(([key,g])=>[key,g?.bitmap?.data?Array.from(g.bitmap.data).reduce((h,x)=>Math.imul(h^x,16777619),2166136261):null]));
   const warmed=frozen();
   if(phase){const next=idle();map.getSource('f').setData(collection(features));await next;}
   const finalGlyphs=frozen();
   const stable=Object.entries(warmed).every(([key,value])=>finalGlyphs[key]===value);

   const stats=(pixels,stride=1,start=0)=>{let ink=0,h=2166136261;for(let i=start;i<pixels.length;i+=stride){ink+=pixels[i]!==0;h=Math.imul(h^pixels[i],16777619);}return {ink,hash:h>>>0};};
   const source=Array.from(new Map(map.querySourceFeatures('f').map(f=>[f.id,[...f.properties.name].map(c=>c.codePointAt(0))])).entries()).sort((a,b)=>a[0]-b[0]);
   const rendered=Array.from(new Map(map.queryRenderedFeatures({layers:['probe']}).map(f=>[f.id,[...f.properties.name].map(c=>c.codePointAt(0))])).entries()).sort((a,b)=>a[0]-b[0]);
   const mgr=map.style.glyphManager, entries=mgr.entries.Probe?.glyphs?.default||{};
   const glyphs=texts.slice(0,6).map(x=>{const g=entries[String.fromCodePoint(...x)]||null;return {cp:x,metrics:g?.metrics??null,...(g?.bitmap?.data?stats(g.bitmap.data):{})};});
   const faceMap=(mgr.fontFaceManager._faces.Probe||[]).map(f=>[f.family,new URL(f.url).pathname]);
   const gl=map.getCanvas().getContext('webgl2'),pixels=[];
   if(gl){
     const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight,ratio=w/map.getCanvas().clientWidth;
     for(const f of features){const pt=map.project(f.geometry.coordinates),rw=80,rh=74,out=new Uint8Array(rw*rh*4);gl.readPixels(Math.round(pt.x*ratio)-40,Math.round(h-pt.y*ratio)-37,rw,rh,gl.RGBA,gl.UNSIGNED_BYTE,out);pixels.push(stats(out,4,3));}
   }
   map.remove();for(const [t,m,o] of original)t.prototype[m]=o;
   return {source,rendered,glyphs,faceMap,trace,pixels,errors,first,stable};
  },{lang,order});
  assert.deepEqual(external,[]);
  assert.deepEqual(result.errors,[]);
  assert.equal(result.source.length,7);
  if(!order.startsWith('collision')){
   assert.deepEqual(result.source,result.rendered);
   assert.ok(result.pixels.every(p=>p.ink>100));
  }
  assert.equal(result.pixels.length,7);
  assert.ok(result.glyphs.every(g=>g.metrics?.advance===24));
  if(order==='bare-first')assert.deepEqual(result.first,[1,4,7]);
  if(order==='pair-first')assert.deepEqual(result.first,[2,5,7]);
  assert.ok(result.stable);
  for(const [bare,variant,unsupported] of [[0,1,2],[3,4,5]]){
   const gs=result.glyphs;
   assert.equal(gs[bare].hash,gs[unsupported].hash);
   if(['baseline','reject','collision-off'].includes(order))assert.equal(gs[bare].hash,gs[variant].hash);
  }
  assert.equal(requests.filter(x=>x.includes('/preview-')).length,['baseline','collision-off'].includes(order)?0:1);
  console.log(JSON.stringify({lang,order,requests,external,...result}));
  await p.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
