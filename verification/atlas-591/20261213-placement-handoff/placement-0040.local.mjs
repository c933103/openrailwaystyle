import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {chromium} from 'playwright';

const [root]=process.argv.slice(2);
const original=await readFile(join(root,'styles/vendor/maplibre-gl-5.24.0-atlas.10.js'));
const candidate=process.env.ATLAS_CANDIDATE==='1';
const atomic=process.env.ATLAS_ATOMIC==='1';
function instrument(body){
 const expected='bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86';
 assert.equal(createHash('sha256').update(body).digest('hex'),expected);
 const start=body.indexOf('placeLayerBucketPart(e,i,o){');
 const end=body.indexOf('storeCollisionData(e,t,i,o,a,r){',start);
 assert(start>0&&end>start);
 let part=body.slice(start,end);
 function insert(from,to){
   assert.equal(part.split(from).length,2,from);part=part.replace(from,to);
 }
 // Keep the experiment confined to tagged native text-only station symbols.
 // Use placement's retained feature index to resolve candidate property data.
 insert('z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;',
   `z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;
   let atlasKeys=[];
   if(a.layers[0].metadata?.['atlas:station-placement']===true&&e.numIconVertices===0&&!u){
     const q=this.retainedQueryData[a.bucketInstanceId],fi=q.featureIndex, ls=fi.loadVTLayers();
     const f=ls[fi.sourceLayerCoder.decode(q.sourceLayerIndex)]?.feature(e.featureIndex)?.properties;
     if(f){
       atlasKeys=[...new Set([f.id,...String(f.osm_ids??'').split(';')].filter(x=>typeof x==='string'&&/^(node|way|relation)-[1-9]\\d*(?:$|-[a-zA-Z][a-zA-Z0-9_-]*$)/.test(x)).map(x=>q.tileID.wrap+'/'+/^(node|way|relation)-[1-9]\\d*/.exec(x)[0]))];
       this.__atlasStationOwners??=new Map;
       if(atlasKeys.some(k=>this.__atlasStationOwners.has(k))){
         this.placements[e.crossTileID]=new dt(!1,!1,!0);
         i[e.crossTileID]=!0;return;
       }
     }
   }`);
 insert('const q=D&&j.placeable;', `if(atlasKeys.length&&R&&B?.placeable&&!A&&!B.occluded)
    for(const k of atlasKeys)this.__atlasStationOwners.set(k,e.crossTileID);
    const q=D&&j.placeable;`);
 let out=body.slice(0,start)+part+body.slice(end);
 if(atomic){
   const point='for(const e in r)this.variableOffsets[e]||!this.opacities[e]||this.opacities[e].isHidden()||(this.variableOffsets[e]=r[e]);';
   assert.equal(out.split(point).length,2,point);
   // The placement selected an on-screen owner; transfer only that exact
   // logical identity/copy between distinct native symbols without crossfading.
   const splice=`const atlasShow=new Set,atlasHide=new Set;
   if(this.__atlasStationOwners&&t?.__atlasStationOwners)for(const [k,owner] of this.__atlasStationOwners){
     const old=t.__atlasStationOwners.get(k);
     if(old!==undefined&&old!==owner){atlasShow.add(owner);atlasHide.add(old);}
   }
   for(const id of atlasHide)if(!atlasShow.has(id))this.opacities[id]=new ut(null,0,!1,!1,!0);
   for(const id of atlasShow)if(this.placements[id]?.text)this.opacities[id]=new ut(null,0,!0,!1,!0);
   `;
   out=out.replace(point,splice+point);
 }
 return out;
}
const lib=candidate?Buffer.from(instrument(original.toString())):original;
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
let lifetime, worlds;
try{
 if(process.env.ATLAS_DYNAMIC_ONLY!=='1')for(const mode of ['two-sources-two-layers','one-source-two-layers','one-source-one-layer','separate-identities','separate-object-types','offscreen-curated','empty-curated','near-edge-curated','alias-curated','unrelated-collision','forced-overlap','actual-collision-control','unmarked-symbols']){
   const page=await ctx.newPage();
   const error=[];page.on('pageerror',e=>error.push(e.message));
   await page.goto(origin);
   const got=await page.evaluate(async mode=>{
     const feature=(role,id,coords,name='Central')=>({type:'Feature',geometry:{type:'Point',coordinates:coords},properties:{role,id,name}});
     const providerPoint=mode==='forced-overlap'||mode==='actual-collision-control'?[0,0.1]:[0,-0.8];
     const curatedPoint=['offscreen-curated','preclaim-offscreen'].includes(mode)?[0,38]:mode==='near-edge-curated'?[0,1.70]:[0,0.1];
     const curated=feature('curated','node-1',curatedPoint,['empty-curated','preclaim-empty'].includes(mode)?'':'Central');
     const provider=feature('provider',mode==='separate-identities'?'node-2':mode==='separate-object-types'?'way-1':'node-1',providerPoint);
     if(mode==='alias-curated')curated.properties.osm_ids='node-2;way-2;node-1';
     if(mode==='alias-curated')provider.properties.id='way-2';
     const label=(id,source,filter)=>({id,type:'symbol',source,metadata:{'atlas:station-placement':id!=='blocker'&&mode!=='unmarked-symbols'},...(filter?{filter}:{}),layout:{'text-field':['get','name'],'text-font':['DejaVu Sans Book'],'text-size':26,'text-variable-anchor':['center'],'text-allow-overlap':mode==='forced-overlap','text-ignore-placement':false},paint:{'text-color':'#16284b'}});
     const collection=(...features)=>({type:'geojson',data:{type:'FeatureCollection',features}});
     let sources,layers;
     if(mode==='one-source-one-layer'||mode==='one-source-two-layers'){
       sources={both:collection(curated,provider)};
       layers=mode==='one-source-one-layer'?[label('mixed','both')]:
        [label('provider','both',['==',['get','role'],'provider']),label('curated','both',['==',['get','role'],'curated'])];
     }else{
       sources={curated:collection(curated),provider:mode.startsWith('preclaim-')?collection():collection(provider)};layers=[label('provider','provider'),label('curated','curated')];
     }
     if(['unrelated-collision','preclaim-collision'].includes(mode)){
       sources.blocker=collection(feature('other','node-3',curatedPoint,'Other label'));
       const blocker=label('blocker','blocker');blocker.paint['text-color']='#dd0000';layers.push(blocker);
     }
     layers.unshift({id:'mark',type:'circle',source:mode.startsWith('one-source')?'both':'provider',paint:{'circle-color':'#22b044','circle-radius':4}});
     const map=new maplibregl.Map({container:'map',style:{version:8,glyphs:location.origin+'/font/{fontstack}/{range}.pbf',sources,layers:[{id:'back',type:'background',paint:{'background-color':'white'}},...layers]},center:[0,0],zoom:7,fadeDuration:0});
     await new Promise((yes,no)=>{map.once('idle',yes);map.on('error',e=>no(e.error));setTimeout(()=>no(Error('idle timeout')),10000)});
     const rendered=[...map.queryRenderedFeatures({layers:layers.filter(x=>x.type==='symbol').map(x=>x.id)})].map(f=>({role:f.properties.role,id:f.properties.id,name:f.properties.name,layer:f.layer.id}));
     const feats=rendered.filter(x=>x.role!=='other'),blockers=rendered.filter(x=>x.role==='other');
     const gl=map.getCanvas().getContext('webgl2');
     const ppm=(x,y)=>{
       const p=map.project([x,y]);if(p.x<50||p.x>gl.drawingBufferWidth-51||p.y<25||p.y>gl.drawingBufferHeight-26)throw Error('Sample box clipped');const a=new Uint8Array(101*51*4);
       gl.readPixels(Math.floor(p.x)-50,gl.drawingBufferHeight-Math.floor(p.y)-25,101,51,gl.RGBA,gl.UNSIGNED_BYTE,a);
       let n=0;for(let i=0;i<a.length;i+=4)if(a[i]<100&&a[i+1]<100&&a[i+2]<130&&a[i+3]>120)n++;return n;
     };
     // Native visible glyph pixels, not just returned feature identity.
     await new Promise(y=>{map.once('render',y);map.triggerRepaint()});
     const ink=[Math.abs(curatedPoint[1])<=1.25?ppm(...curatedPoint):null,ppm(...providerPoint)];
     const mark=map.queryRenderedFeatures({layers:['mark']}).map(f=>f.properties.id);map.remove();return {feats,ink,blockers,mark};
   },mode);
   assert.equal(error.length,0,mode);
   const dup=['two-sources-two-layers','one-source-two-layers','one-source-one-layer','alias-curated','forced-overlap'].includes(mode);
   const fallback=['offscreen-curated','near-edge-curated','empty-curated','unrelated-collision'].includes(mode);
   const expected=(candidate&&dup)||fallback||mode==='actual-collision-control'?1:2;
   assert.equal(got.feats.length,expected,JSON.stringify({mode,...got}));
   assert(got.mark.length>0,JSON.stringify({mode,...got}));
   if(fallback){assert.equal(got.feats[0].role,'provider');assert(got.ink[1]>0);}
   if(candidate&&dup&&mode!=='forced-overlap')assert.equal(got.ink.filter(n=>n>0).length,1,JSON.stringify({mode,...got}));
   if(!candidate&&dup&&mode!=='forced-overlap')assert(got.ink.every(n=>n>0),JSON.stringify({mode,...got}));
   if(candidate&&['two-sources-two-layers','one-source-two-layers','alias-curated'].includes(mode))assert.equal(got.feats[0].role,'curated');
   if(['separate-identities','separate-object-types','unmarked-symbols'].includes(mode))assert(got.ink.every(n=>n>0));
   if(mode==='unrelated-collision'){assert.equal(got.blockers.length,1);assert.equal(got.ink[0],0);}
   output.push({mode,...got});await page.close();
 }

 if(process.env.ATLAS_DYNAMIC==='1'){
   const page=await ctx.newPage();
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin);
   lifetime=await page.evaluate(async ()=>{
     const point=(role,y,name)=>({type:'Feature',geometry:{type:'Point',coordinates:[0,y]},properties:{role,id:'node-1',name}});
     const coll=(...features)=>({type:'FeatureCollection',features});
     const provider=point('provider',-.8,'Central'),curated=point('curated',.1,'Central');
     const label=id=>({id,type:'symbol',source:id,metadata:{'atlas:station-placement':true},
       layout:{'text-field':['get','name'],'text-font':['DejaVu Sans Book'],'text-size':26,
        'text-variable-anchor':['center'],'text-allow-overlap':false},paint:{'text-color':'#16284b'}});
     const map=new maplibregl.Map({container:'map',style:{version:8,glyphs:location.origin+'/font/{fontstack}/{range}.pbf',
        sources:{provider:{type:'geojson',data:coll(provider)},curated:{type:'geojson',data:coll()}},
        layers:[{id:'back',type:'background',paint:{'background-color':'white'}},label('provider'),label('curated')]},
        center:[0,0],zoom:7,fadeDuration:300});
     function untilIdle(){return new Promise((ok,no)=>{const fail=(e)=>no(e.error);map.once('error',fail);map.once('idle',()=>{map.off('error',fail);ok();});setTimeout(()=>no(Error('idle timeout')),10000);});}
     await untilIdle();
     const gl=map.getCanvas().getContext('webgl2');
     const ink=f=>{
       const p=map.project(f.geometry.coordinates),buf=new Uint8Array(101*51*4);
       gl.readPixels(Math.floor(p.x)-50,gl.drawingBufferHeight-Math.floor(p.y)-25,101,51,gl.RGBA,gl.UNSIGNED_BYTE,buf);
       let n=0;for(let i=0;i<buf.length;i+=4)if(buf[i]<195&&buf[i+1]<200&&buf[i+2]<223&&buf[i+3]>120)n++;return n;
     };
     const frames=[];let phase='initial',origin=performance.now();
     const frame=()=>{
       const p=map.style.placement;
       frames.push([phase,+(performance.now()-origin).toFixed(2),ink(curated),ink(provider),
         p?.commitTime??null,[...(p?.__atlasStationOwners??[])],
         map.querySourceFeatures('curated').filter(f=>f.properties.name).length,
         map.querySourceFeatures('provider').filter(f=>f.properties.name).length]);
     };
     map.on('render',frame);
     async function track(newPhase, update){
       phase=newPhase;const start=performance.now();update();
       return new Promise(resolve=>{const step=()=>{if(performance.now()-start>=700){resolve();return;}map.triggerRepaint();requestAnimationFrame(step);};step();});
     }
     await track('initial',()=>{});
     await track('preferred-ready',()=>map.getSource('curated').setData(coll(curated)));
     await track('preferred-empty',()=>map.getSource('curated').setData(coll({...curated,properties:{...curated.properties,name:''}})));
     await track('preferred-ready-again',()=>map.getSource('curated').setData(coll(curated)));
     await track('hide-preferred',()=>map.setLayoutProperty('curated','visibility','none'));
     await track('show-preferred',()=>map.setLayoutProperty('curated','visibility','visible'));
     const projected=[map.project(curated.geometry.coordinates),map.project(provider.geometry.coordinates)];
     map.remove();return {frames,projected};
   });
   assert.deepEqual(errors,[]);
   await page.close();
   const wp=await ctx.newPage();
   const errors2=[];wp.on('pageerror',e=>errors2.push(e.message));await wp.goto(origin);
   worlds=await wp.evaluate(async ()=>{
    const coll=(role,lat)=>({type:'FeatureCollection',features:[{type:'Feature',geometry:{type:'Point',coordinates:[179,lat]},properties:{role,id:'node-78',name:'Central'}}]});
    const label=id=>({id,source:id,type:'symbol',metadata:{'atlas:station-placement':true},layout:{'text-field':['get','name'],'text-font':['DejaVu Sans Book'],'text-size':26,'text-variable-anchor':['center']},paint:{'text-color':'#16284b'}});
    const map=new maplibregl.Map({container:'map',style:{version:8,glyphs:location.origin+'/font/{fontstack}/{range}.pbf',sources:{provider:{type:'geojson',data:coll('provider',-18)},curated:{type:'geojson',data:coll('curated',18)}},layers:[{id:'back',type:'background',paint:{'background-color':'white'}},label('provider'),label('curated')]},zoom:.2,center:[0,0],fadeDuration:0,renderWorldCopies:true});
    await new Promise((ok,no)=>{map.once('error',e=>no(e.error));map.once('idle',ok);setTimeout(()=>no(Error('idle timeout')),10000);});
    const gl=map.getCanvas().getContext('webgl2');
    function sample(lon,lat){
      const p=map.project([lon,lat]);if(p.x<45||p.x>815||p.y<25||p.y>495)return null;
      const buf=new Uint8Array(91*51*4);
      gl.readPixels(Math.floor(p.x)-45,gl.drawingBufferHeight-Math.floor(p.y)-25,91,51,gl.RGBA,gl.UNSIGNED_BYTE,buf);
      let n=0;for(let i=0;i<buf.length;i+=4)if(buf[i]<100&&buf[i+1]<100&&buf[i+2]<130&&buf[i+3]>120)n++;
      return {lon,lat,x:p.x,y:p.y,ink:n};
    }
    await new Promise(y=>{map.once('render',y);map.triggerRepaint()});
    const pixels=[179,-181].flatMap(lon=>[18,-18].map(lat=>sample(lon,lat)));
    map.remove();return pixels;
   });
   assert.deepEqual(errors2,[]);
   assert(worlds.every(x=>x!==null));
   await wp.close();
 }
 const data={librarySHA256:sha(lib), baseSHA256:sha(original),candidate,atomic,fixtureGlyphSHA256:sha(font),browser:browser.version(),checks:output,lifetime,worlds};await writeFile(process.env.ATLAS_OUTPUT??'results.json',JSON.stringify(data,null,2)+'\n');console.log(JSON.stringify(data));
}finally{await browser.close();server.close();}

