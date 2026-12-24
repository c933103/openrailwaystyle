const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {webkit,chromium,firefox}=require('../atlas-0140-reference/main/node_modules/playwright');
const app=path.resolve('../atlas-0240-662/candidate/styles');
const maplib=path.join(app,'vendor/maplibre-gl-5.24.0-atlas.14.js');
const generation='b0bbe9ea2e5243c366465d72',sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const input=JSON.parse(fs.readFileSync('fixtures/index.json')),world=zlib.gzipSync(Buffer.from([26,0]));
const tiles=input.tiles.filter(x=>['6/32/21','6/32/22'].includes(x.key));
const index=Buffer.from(JSON.stringify({...input,tiles:[{key:'0/0/0',bytes:world.length,sha256:sha(world)},...tiles]}));
const manifest=JSON.stringify({...JSON.parse(fs.readFileSync('fixtures/manifest.json')),indexSha256:sha(index),fixtureNotice:'Only two verified Paris tiles plus synthetic world entry; not global data'});
const routes={'/data/manifest.json':Buffer.from(manifest),[`/data/generations/${generation}/index.json`]:index,
[`/data/generations/${generation}/0/0/0.pbf.gz`]:world,
[`/data/generations/${generation}/6/32/21.pbf.gz`]:fs.readFileSync('fixtures/6-32-21.pbf.gz'),
[`/data/generations/${generation}/6/32/22.pbf.gz`]:fs.readFileSync('fixtures/6-32-22.pbf.gz')};
for(const f of ['stock.mjs','asset-request.mjs','bounded-reader.mjs','isolated.mjs','decode-worker.mjs','pool.mjs'])routes['/'+f]=fs.readFileSync(f);
routes['/flat-browser.js']=fs.readFileSync(path.join(app,'vendor/flat-browser.js'));routes['/shared-tile-protocols.mjs']=fs.readFileSync(path.join(app,'shared-tile-protocols.mjs'));
routes['/']=Buffer.from('<html><body style="margin:0"><div id="map" style="position:relative;width:390px;height:450px"></div></body></html>');
const requestLog=[];const server=http.createServer((r,s)=>{const p=new URL(r.url,'http://127.0.0.1').pathname;requestLog.push(p);if(!routes[p])return s.writeHead(404).end();s.writeHead(200,{'content-type':p==='/'?'text/html':p.endsWith('mjs')||p.endsWith('.js')?'text/javascript':p.endsWith('json')?'application/json':'application/octet-stream','cache-control':'no-store'}).end(routes[p])});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const deadline=(promise,ms)=>new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('outer deadline')),ms);promise.then(v=>{clearTimeout(t);resolve(v)},e=>{clearTimeout(t);reject(e)})});
(async()=>{let b;
 const engineName=process.argv[2],engine={webkit,chromium,firefox}[engineName],opts={headless:true};
 if(engineName==='chromium'){opts.executablePath=path.resolve('../font-0135-cbdt/chrome159/chrome-headless-shell-linux64/chrome-headless-shell');opts.args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'];}
 if(engineName==='firefox'){opts.executablePath=path.resolve('../atlas-2040-owner/browsers/firefox-1555/firefox/firefox');opts.firefoxUserPrefs={'webgl.disabled':true};}
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const layers=JSON.parse(fs.readFileSync(path.join(app,'world.style.json'))).layers.filter(l=>l.source==='railReference');
 const results=[];const blocked=[];try{
 b=await engine.launch(opts);
 for(const projection of ['canvas'])for(const mode of ['stock','pool','stock-hang','pool-hang']){
  let startReq=requestLog.length;const p=await b.newPage({viewport:{width:390,height:450}});
  await p.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():(blocked.push(r.request().url()),r.abort()));
  await p.goto(base);
  let setup;
  try{setup=await deadline(p.evaluate(async({layers,projection,mode})=>{
   const isPool=mode.startsWith('pool'),inject=mode.endsWith('hang'),mod=await import(isPool?'/bounded-reader.mjs':'/stock.mjs');
   const {createDecodePool}=await import('/pool.mjs');const pool=createDecodePool(),calls=[];
   let injected=false;
   const reader=mod.createReferenceReader({root:new URL('/data/',location.href),timeout:700,
      decompress:async(bytes,max,signal)=>{
       const hang=inject&&!injected&&bytes.byteLength===850532;if(hang)injected=true;
       calls.push({len:bytes.byteLength,hang});
       return isPool?pool.decode(bytes,max,signal,hang):hang?new Promise(()=>{}):mod.decompressReference(bytes,max);
      }});
   const {mountFlatMap}=await import('/flat-browser.js'),{createSharedTileProtocols}=await import('/shared-tile-protocols.mjs');
   const protocols=createSharedTileProtocols();
   protocols.addProtocol('failrail',()=>{throw Error('explicit thematic provider outage')});
   protocols.addProtocol('mainlinetiles',async(p,c)=>({data:await reader.tile(p.url.slice('mainlinetiles://'.length),c.signal)}));
   window.errors=[];window.calls=calls;window.refReader=reader;window.pool=pool;window.legend=[];window.fixtureState={status:null,frames:0};
   window.map=mountFlatMap({mount:document.querySelector('#map'),style:{version:8,sources:{primary:{type:'vector',url:'failrail://manifest'},railReference:{type:'vector',tiles:['mainlinetiles://{z}/{x}/{y}'],tileSize:512,minzoom:0,maxzoom:6}},layers:[{id:'background',type:'background',paint:{'background-color':'#fafafa'}},{id:'primary-rail',type:'line',source:'primary','source-layer':'rail',paint:{'line-color':'#000000','line-width':2}},{id:'rail-reference-main',type:'line',source:'railReference','source-layer':'atlas_mainline_overview',maxzoom:8,filter:['==',['get','classification'],'main'],paint:{'line-color':'#70777b','line-width':1.3}}]},styleURL:location.href,protocols,requestedView:{center:[2.35,48.85],zoom:6.4,bearing:0},initialDetail:1,onNavigate(){},onStatus(s){fixtureState.status=s;fixtureState.frames++},onCredits(){},onInspect(){},railTrackLayer:()=> 'primary-rail',legendLayers:()=>new Set(['rail-reference-main']),onLegendFrame(features){window.legend=[...new Set(features.map(f=>f.properties.id))].sort()},interactiveLayer:()=>true,curatedStationData:{type:'FeatureCollection',features:[]}});
   return true;
  },{layers,projection,mode}),8000);}catch(e){results.push({projection,mode,unavailable:String(e)});await p.close();continue}
  const snapshot=async(name)=>{
   // fixed camera settle observation, separately record load status and actual ink.
   await delay(1000);
   return await deadline(p.evaluate(async name=>{
    const canvas=document.querySelector('canvas.atlas-flat-preview');let buffer=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    let ink=0;for(let i=0;i<buffer.length;i+=4)if(buffer[i]<220||buffer[i+1]<220||buffer[i+2]<220)ink++;
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),x=>x.toString(16).padStart(2,'0')).join('');
    return {name,loaded:map.readSourcePoints('railReference',[]).state,sourceLoaded:fixtureState.status?.railFallback,frames:fixtureState.frames,ink,hash,ids:legend.slice(),errors:fixtureState.status?.errors||[],calls:calls.slice(),statistics:refReader.statistics(),pool:pool.statistics()};
   },name),5000)
  };
  try{
   const first=await snapshot('opening');
   await p.evaluate(()=>map.moveTo({center:[2.35,45.1],zoom:6.4}));const south=await snapshot('adjacent');
   await p.evaluate(()=>map.moveTo({center:[139.7,35.7],zoom:6.4}));const away=await snapshot('away');
   await p.evaluate(()=>map.moveTo({center:[2.35,48.85],zoom:6.4}));const back=await snapshot('return');
   results.push({projection,mode,first,south,away,back,requests:requestLog.slice(startReq).filter(x=>x.endsWith('pbf.gz'))});
   if(mode==='stock'||mode==='pool'){await p.screenshot({path:'canvas-'+engineName+'-'+projection+'-'+mode+'.png'});}
  }catch(e){results.push({projection,mode,error:String(e)});}finally{await p.close()}
 }
 fs.writeFileSync('canvas-result-'+engineName+'.json',JSON.stringify({engineName,version:b.version(),flatBrowserSha256:sha(routes['/flat-browser.js']),results,blocked},null,2)+'\n');
 for(const r of results)console.log(JSON.stringify({projection:r.projection,mode:r.mode,unavailable:r.unavailable,error:r.error,opening:r.first&&[r.first.ink,r.first.loaded,r.first.ids.length],return:r.back&&[r.back.ink,r.back.loaded,r.back.ids.length],calls:r.back?.calls,errors:r.back?.errors,hash:r.back?.hash}));
 }finally{if(b)await b.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
