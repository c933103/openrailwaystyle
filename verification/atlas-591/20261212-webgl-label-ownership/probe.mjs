import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {chromium} from 'playwright';

const [root]=process.argv.slice(2);
const lib=await readFile(join(root,'styles/vendor/maplibre-gl-5.24.0-atlas.10.js'));
const font=await readFile(join(root,'tests/fixtures/browser-glyphs/0-255.pbf'));
const sha=x=>createHash('sha256').update(x).digest('hex');
const server=createServer((req,res)=>{
 const p=new URL(req.url,'http://127.0.0.1').pathname;
 const [body,type]=p==='/library.js'?[lib,'text/javascript']:p.startsWith('/font/')?[font,'application/x-protobuf']:
 ['<!doctype html><meta charset=utf-8><style>body{margin:0} #map{width:100vw;height:100vh}</style><div id="map"></div><script src="/library.js"></script>','text/html'];
 res.writeHead(200,{'Content-Type':type});res.end(body);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-background-networking','--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const ctx=await browser.newContext({viewport:{width:860,height:520}});
await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
const output=[];
try{
 for(const mode of ['two-sources-two-layers','one-source-two-layers','one-source-one-layer','separate-identities','separate-object-types','offscreen-curated','empty-curated','preclaim-offscreen','preclaim-empty','unrelated-collision','preclaim-collision','forced-overlap','actual-collision-control']){
   const page=await ctx.newPage();
   const error=[];page.on('pageerror',e=>error.push(e.message));
   await page.goto(origin);
   const got=await page.evaluate(async mode=>{
     const feature=(role,id,coords,name='Central')=>({type:'Feature',geometry:{type:'Point',coordinates:coords},properties:{role,id,name}});
     const providerPoint=mode==='forced-overlap'||mode==='actual-collision-control'?[0,0.1]:[0,-0.8];
     const curatedPoint=['offscreen-curated','preclaim-offscreen'].includes(mode)?[0,38]:[0,0.1];
     const curated=feature('curated','node-1',curatedPoint,['empty-curated','preclaim-empty'].includes(mode)?'':'Central');
     const provider=feature('provider',mode==='separate-identities'?'node-2':mode==='separate-object-types'?'way-1':'node-1',providerPoint);
     const label=(id,source,filter)=>({id,type:'symbol',source,...(filter?{filter}:{}),layout:{'text-field':['get','name'],'text-font':['DejaVu Sans Book'],'text-size':26,'text-variable-anchor':['center'],'text-allow-overlap':mode==='forced-overlap','text-ignore-placement':false},paint:{'text-color':'#16284b'}});
     const collection=(...features)=>({type:'geojson',data:{type:'FeatureCollection',features}});
     let sources,layers;
     if(mode==='one-source-one-layer'||mode==='one-source-two-layers'){
       sources={both:collection(curated,provider)};
       layers=mode==='one-source-one-layer'?[label('mixed','both')]:
        [label('curated','both',['==',['get','role'],'curated']),label('provider','both',['==',['get','role'],'provider'])];
     }else{
       sources={curated:collection(curated),provider:mode.startsWith('preclaim-')?collection():collection(provider)};layers=[label('curated','curated'),label('provider','provider')];
     }
     if(['unrelated-collision','preclaim-collision'].includes(mode)){
       sources.blocker=collection(feature('other','node-3',curatedPoint,'Other label'));
       const blocker=label('blocker','blocker');blocker.paint['text-color']='#dd0000';layers.push(blocker);
     }
     const map=new maplibregl.Map({container:'map',style:{version:8,glyphs:location.origin+'/font/{fontstack}/{range}.pbf',sources,layers:[{id:'back',type:'background',paint:{'background-color':'white'}},...layers]},center:[0,0],zoom:7,fadeDuration:0});
     await new Promise((yes,no)=>{map.once('idle',yes);map.on('error',e=>no(e.error));setTimeout(()=>no(Error('idle timeout')),10000)});
     const rendered=[...map.queryRenderedFeatures({layers:layers.map(x=>x.id)})].map(f=>({role:f.properties.role,id:f.properties.id,name:f.properties.name,layer:f.layer.id}));
     const feats=rendered.filter(x=>x.role!=='other'),blockers=rendered.filter(x=>x.role==='other');
     const gl=map.getCanvas().getContext('webgl2');
     const ppm=(x,y)=>{
       const p=map.project([x,y]);if(p.x<50||p.x>gl.drawingBufferWidth-51||p.y<25||p.y>gl.drawingBufferHeight-26)throw Error('Sample box clipped');const a=new Uint8Array(101*51*4);
       gl.readPixels(Math.floor(p.x)-50,gl.drawingBufferHeight-Math.floor(p.y)-25,101,51,gl.RGBA,gl.UNSIGNED_BYTE,a);
       let n=0;for(let i=0;i<a.length;i+=4)if(a[i]<100&&a[i+1]<100&&a[i+2]<130&&a[i+3]>120)n++;return n;
     };
     // Native visible glyph pixels, not just returned feature identity.
     await new Promise(y=>{map.once('render',y);map.triggerRepaint()});
     const ink=[Math.abs(curatedPoint[1])<=2?ppm(...curatedPoint):null,ppm(...providerPoint)];
     map.remove();return {feats,ink,blockers};
   },mode);
   assert.equal(error.length,0,mode);
   const expected= mode.startsWith('preclaim-')?0:['offscreen-curated','empty-curated','unrelated-collision','actual-collision-control'].includes(mode)?1:2;
   assert.equal(got.feats.length,expected,JSON.stringify({mode,...got}));
   if(['two-sources-two-layers','one-source-two-layers','one-source-one-layer','separate-identities','separate-object-types'].includes(mode))assert(got.ink.every(x=>x>0),JSON.stringify({mode,...got}));
   if(mode.startsWith('preclaim-'))assert.equal(got.ink[1],0,JSON.stringify({mode,...got}));
   if(['offscreen-curated','empty-curated'].includes(mode)){assert.equal(got.feats[0].role,'provider');assert(got.ink[1]>0);}
   if(mode.endsWith('collision')&&mode!=='actual-collision-control'){
    assert.equal(got.blockers.length,1);assert.equal(got.ink[0],0);
    if(mode==='unrelated-collision'){assert.equal(got.feats[0].role,'provider');assert(got.ink[1]>0);}
   }
   output.push({mode,...got});await page.close();
 }
 const data={librarySHA256:sha(lib),fixtureGlyphSHA256:sha(font),browser:browser.version(),checks:output};await writeFile('results.json',JSON.stringify(data,null,2)+'\n');console.log(JSON.stringify(data));
}finally{await browser.close();server.close();}
