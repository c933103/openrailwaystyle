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
const server=createServer((req,res)=>{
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
 for(const lang of ['SC','TC']) for(const order of ['preview','fallback-first','preview-first','fallback']) {
  const p=await browser.newPage({viewport:{width:960,height:680}});
  const requests=[],external=[];
  await p.route('**/*',r=>{const u=r.request().url();if(u.startsWith(origin+'/')){requests.push(u.slice(origin.length));return r.continue();}external.push(u);return r.abort();});
  await p.goto(origin);
  const result=await p.evaluate(async({lang,order})=>{
   const M=await import('/v6/maplibre-gl.mjs');
   const preview={url:location.origin+'/preview-'+lang+'.otf','unicode-range':['U+31350','U+6CE8','U+666E','U+901A']};
   const fallback=[{url:location.origin+'/jigmo.woff2','unicode-range':['U+31350']},{url:location.origin+'/atlas-'+lang+'.woff2','unicode-range':['U+6CE8','U+666E','U+901A']}];
   const faces=order==='preview'?[preview]:order==='fallback'?fallback:order==='fallback-first'?[...fallback,preview]:[preview,...fallback];
   const ranges=[0x31350,0x6ce8,0xe0100,0xe0102,0xe01ef];
   const trace=[], original=[];
   for(const ctor of [window.CanvasRenderingContext2D,window.OffscreenCanvasRenderingContext2D].filter(Boolean))for(const method of ['measureText','fillText']){
    const old=ctor.prototype[method];original.push([ctor,method,old]);ctor.prototype[method]=function(s,...args){const cp=[...s].map(c=>c.codePointAt(0));if(cp.some(x=>ranges.includes(x)))trace.push([method,cp,this.font]);return old.call(this,s,...args);};
   }
   const texts=[[0x31350],[0x31350,0xe0100],[0x31350,0xe01ef],[0x6ce8],[0x6ce8,0xe0102],[0x6ce8,0xe01ef],[0x666e,0x901a]];
   const point=(x,y)=>{const scale=512*2**6;return [(x-480)*360/scale,Math.atan(Math.sinh(-2*Math.PI*(y-340)/scale))*180/Math.PI];};
   const features=texts.map((n,i)=>({type:'Feature',id:i+1,properties:{name:String.fromCodePoint(...n)},geometry:{type:'Point',coordinates:point(i%2?660:260,85+Math.floor(i/2)*155)}}));
   document.getElementById('map').lang=lang==='SC'?'zh-Hans':'zh-Hant';
   const opts={container:'map',center:[0,0],zoom:6,attributionControl:false,canvasContextAttributes:{preserveDrawingBuffer:true},style:{version:8,glyphs:location.origin+'/glyphs/{fontstack}/{range}.pbf','font-faces':{Probe:faces},sources:{f:{type:'geojson',data:{type:'FeatureCollection',features}}},layers:[{id:'probe',type:'symbol',source:'f',layout:{'text-field':['get','name'],'text-font':['Probe'],'text-size':48,'text-allow-overlap':true,'text-ignore-placement':true},paint:{'text-color':'#ffffff','text-halo-width':0}}]}};
   const map=new M.Map(opts), errors=[];
   map.on('error',e=>errors.push(String(e.error)));
   await Promise.race([new Promise(resolve=>map.once('idle',resolve)),new Promise((_,reject)=>setTimeout(()=>reject(Error(JSON.stringify({errors,trace}))),18000))]);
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
   return {source,rendered,glyphs,faceMap,trace,pixels,errors};
  },{lang,order});
  assert.deepEqual(external,[]);
  assert.deepEqual(result.errors,[]);
  assert.equal(result.source.length,7);
  assert.deepEqual(result.source,result.rendered);
  assert.equal(result.pixels.length,7);
  assert.ok(result.pixels.every(p=>p.ink>100),'each fixture point must be visible, not clipped');
  assert.ok(result.glyphs.every(g=>g.metrics?.advance===24),'no extra selector advance');
  for(const [bare,variant,unsupported] of [[0,1,2],[3,4,5]]){
   const gs=result.glyphs;
   assert.equal(gs[bare].hash,gs[unsupported].hash);
   assert.ok(result.trace.some(([m,a])=>m==='fillText'&&JSON.stringify(a)===JSON.stringify(gs[variant].cp)));
   const distinct=(order==='preview'||order==='preview-first')&&(lang==='SC'||bare===3);
   assert.equal(gs[bare].hash!==gs[variant].hash,distinct);
   assert.equal(result.pixels[bare].hash!==result.pixels[variant].hash,distinct);
   assert.equal(result.pixels[bare].hash,result.pixels[unsupported].hash);
  }
  if(order==='fallback-first'||order==='fallback')assert.ok(!requests.some(x=>x.includes('/preview-')));
  else assert.ok(requests.includes('/preview-'+lang+'.otf'));
  console.log(JSON.stringify({lang,order,requests,external,...result}));
  await p.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
