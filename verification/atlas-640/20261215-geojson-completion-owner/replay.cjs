const assert=require('node:assert/strict');
const {readFileSync,writeFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {createServer}=require('node:http');
const {join}=require('node:path');
const {chromium,firefox}=require(join(process.env.ATLAS_PROJECT,'node_modules/playwright'));
const vtpbf=require(join(process.env.ATLAS_PROJECT,'node_modules/vt-pbf'));
const stock=readFileSync(process.env.ATLAS_VENDOR);
const variant=process.env.ATLAS_VARIANT||'stock'; const patchEnabled=variant!=='stock';
let bin=stock;
const pbf=readFileSync(join(process.env.ATLAS_PROJECT,'tests/fixtures/browser-glyphs/0-255.pbf'));
const hash=x=>createHash('sha256').update(x).digest('hex');
assert.equal(hash(stock),'0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d');
assert.equal(hash(pbf),'8cacfee41fb15f2973bcab503f519e9ae8159ef77381d6331690d48a4355eb3f');
const needle='e.abortController=new AbortController;const o=yield this.actor.sendAsync({type:t,data:i},e.abortController);delete e.abortController,e.unloadVectorData(),e.aborted||e.loadVectorData(o,this.map.painter,"RT"===t);';
const guard='const atlasGeoOwner=new AbortController;e.abortController=atlasGeoOwner;let o;try{o=yield this.actor.sendAsync({type:t,data:i},atlasGeoOwner)}catch(atlasErr){if(e.abortController!==atlasGeoOwner||e.aborted||this._removed)return{atlasObsolete:true};delete e.abortController;throw atlasErr}if(e.abortController!==atlasGeoOwner||e.aborted||this._removed)return{atlasObsolete:true};delete e.abortController,e.unloadVectorData(),e.loadVectorData(o,this.map.painter,"RT"===t);';
if(patchEnabled){const text=stock.toString('utf8');assert.equal(text.split(needle).length,2);bin=Buffer.from(text.replace(needle,variant==='simple'?guard.replaceAll('return{atlasObsolete:true};','return;'):guard));}
const W=960,H=680,Z=6,N=2**Z,S=N*512;
function design(layout){
 const lon=layout==='split-tile'?11.25:8.4375,lat=10;
 const cy=(.5-Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))/(2*Math.PI))*S;
 const cx=(lon/360+.5)*S;
 function xy(x,y){
   const u=cx+(x-W/2), v=cy+(y-H/2);
   return {u,v,lon:u*360/S-180,lat:Math.atan(Math.sinh(Math.PI*(1-2*v/S)))*180/Math.PI};
 }
 const rows=[
  {id:1,k:'ordinary',text:'AAAAA',rgb:[255,0,0],x:324,y:260},
  {id:2,k:'optional',text:'MMMMM',rgb:[0,255,0],x:638,y:260},
  {id:3,k:'rail',rgb:[0,0,255],x:324,y:416},
  {id:4,k:'independent',rgb:[255,255,0],x:638,y:416},
 ];
 const records=rows.map(o=>({...o,source:o.k==='independent'?'independent':o.k==='optional'&&layout==='split-source'?'isolated':'common',g:o.text?[xy(o.x,o.y)]:[xy(o.x-36,o.y),xy(o.x+36,o.y)]}));
 if(layout==='no-optional')records.splice(1,1);
 const sources={};
 for(const row of records)(sources[row.source]??=[]).push(row);
 return {sources,rows:records,center:[lon,lat]};
}
const layouts=['shared','split-source','split-tile','no-optional'];
const configs=Object.fromEntries(layouts.map(l=>[l,design(l)]));
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://127.0.0.1').pathname;
 const emit=(body,type)=>{res.writeHead(200,{'Content-Type':type,'Content-Length':Buffer.byteLength(body),'Cache-Control':'no-store'});res.end(body);};
 if(path==='/')return emit('<!doctype html><meta charset=utf-8><style>html,body,#map{margin:0;width:100%;height:100%}</style><div id="map"></div>','text/html');
 if(path==='/vendor.js')return emit(bin,'application/javascript');
 if(/^\/glyphs\/(Fast|Slow|New)\/0-255.pbf$/.test(path))return emit(pbf,'application/x-protobuf');
 const hit=/^\/tiles\/([\w-]+)\/([\w-]+)\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(path);
 if(hit){
  const [_,layout,source,z,x,y]=hit;
  const features=(configs[layout]?.sources[source]??[]).filter(row=>Math.floor(row.g[0].u/512)===+x&&Math.floor(row.g[0].v/512)===+y).map(row=>{
    const coords=row.g.map(pt=>[Math.round((pt.u-x*512)*8),Math.round((pt.v-y*512)*8)]);
    return {id:row.id,type:row.text?1:2,geometry:row.text?coords:[coords],tags:{kind:row.k,name:row.text??''}};
  });
  return emit(Buffer.from(vtpbf.fromGeojsonVt({fixture:{features:+z===Z?features:[]}},{version:2})),'application/x-protobuf');
 }
 res.writeHead(404);res.end();
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=process.env.ATLAS_FIREFOX?await firefox.launch({headless:true,executablePath:process.env.ATLAS_FIREFOX,firefoxUserPrefs:{'webgl.force-enabled':true,'webgl.disabled':false,'gfx.x11-egl.force-enabled':true}}):await chromium.launch({headless:true,executablePath:process.env.ATLAS_CHROMIUM,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
 const gen=process.env.ATLAS_GENERATION==='1';
 const modes=gen||process.env.ATLAS_QUICK?['geojson']:['vector','geojson'];
 try{
 for(const type of modes)for(const layout of (gen?['shared']:layouts))for(const arm of (gen?(process.env.ATLAS_READD_ONLY?['readd','readd-failure']:['old-first','old-first-failure','replace','replace-failure','replace-twice']):['plain','held','failure'])){
  if(layout==='no-optional'&&arm!=='held')continue;
  const page=await browser.newPage({viewport:{width:W,height:H},serviceWorkers:'block'});
  const blocked=[], consoleWarn=[], requests=[];
  try{
   page.on('console',m=>{if(m.type()==='warning'&&m.text().includes('Unable to load glyph range'))consoleWarn.push(m.text().split(' instead.')[0]);});
   await page.route('**/*',async rt=>{
    const url=rt.request().url();
    if(!url.startsWith(origin+'/')){blocked.push(url);return rt.abort();}
    const p=new URL(url).pathname;
    if(p.endsWith('.pbf'))requests.push(p);
    if(p.startsWith('/glyphs/New/'))await new Promise(r=>setTimeout(r,1250));
    if(p==='/glyphs/Slow/0-255.pbf'&&arm!=='plain'){
      await new Promise(r=>setTimeout(r,620));
      if(arm.endsWith('failure'))return rt.fulfill({status:503,body:'fixture'});
    }
    return rt.continue();
   });
   await page.goto(origin);
   await page.addScriptTag({url:origin+'/vendor.js'});
   const result=await page.evaluate(async({config,type,layout,Z,W,H,gen,arm})=>{
     const colors={ordinary:'#ff0000',optional:'#00ff00',rail:'#0000ff',independent:'#ffff00'};
     const {center,rows}=config,stat={requests:[],warnings:[],errors:[],first:{},before:{},frames:0,tileEvents:[]};
     const init=performance.now();
     let onSlowStart;
     const slowStart=new Promise(r=>{onSlowStart=r;});
     window.maplibregl.addProtocol('atlasprobe',async({url},controller)=>{
       const path=new URL(url).pathname;
       const t0=performance.now()-init;
       if(path.includes('/Slow/'))onSlowStart();
       const response=await fetch(location.origin+path,{signal:controller.signal});
       const data=await response.arrayBuffer();
       stat.requests.push({path,t0,end:performance.now()-init,bytes:data.byteLength,status:response.status});
       if(!response.ok)throw new Error('Fixture glyph range HTTP '+response.status);
       return {data};
     });
     function construct(records){return {type:'FeatureCollection',features:records.map(row=>({
      type:'Feature',id:row.id,properties:{kind:row.k,name:row.text??''},
      geometry:row.text?{type:'Point',coordinates:[row.g[0].lon,row.g[0].lat]}
      :{type:'LineString',coordinates:row.g.map(g=>[g.lon,g.lat])}
     }))};}
     const sources=Object.fromEntries(Object.entries(config.sources).map(([key,records])=>[
      key,type==='geojson'?{type:'geojson',data:construct(records),buffer:0,maxzoom:Z}
       :{type:'vector',tiles:[location.origin+'/tiles/'+layout+'/'+key+'/{z}/{x}/{y}.pbf'],minzoom:Z,maxzoom:Z}
     ]));
     const layers=[...rows].sort((a,b)=>Number(!!a.text)-Number(!!b.text)).map(row=>({
      id:row.k,type:row.text?'symbol':'line',source:row.source,...(type==='vector'?{'source-layer':'fixture'}:{}),
      filter:['==',['get','kind'],row.k],
      ...(row.text?{layout:{'text-field':['get','name'],'text-font':row.k==='ordinary'&&arm.startsWith('old-first')?['case',['==',['get','name'],'BBBBB'],['literal',['New']],['literal',['Fast']]]:[row.k==='optional'?'Slow':'Fast'],'text-size':35,'text-allow-overlap':true,'text-ignore-placement':true},paint:{'text-color':colors[row.k]}}
       :{paint:{'line-color':colors[row.k],'line-width':6}})
     }));
     const map=new maplibregl.Map({container:'map',center,zoom:Z,fadeDuration:0,
      attributionControl:false,renderWorldCopies:false,canvasContextAttributes:{preserveDrawingBuffer:true},
      style:{version:8,glyphs:'atlasprobe://fonts/glyphs/{fontstack}/{range}.pbf',sources,layers}});
     map.on('error',e=>stat.errors.push(String(e.error)));
     const last={}, oldAfter=[];
     let replacedAt, visibleRows=rows;
     const issued=[];
     function measure(){
      const now=performance.now()-init;
      const gl=map.getCanvas().getContext('webgl2');
      const ids=[...new Set(map.queryRenderedFeatures().map(f=>f.id))].sort();
      stat.frames++;
      if(replacedAt!==undefined){
       const old=ids.filter(id=>[1,2,3,101,103].includes(id)&&!issued.at(-1).includes(id));
       if(old.length){
         const stale=rows.find(o=>o.k==='optional'),w=140,h=70,raw=new Uint8Array(w*h*4);
         gl.readPixels(stale.x-w/2,gl.drawingBufferHeight-stale.y-h/2,w,h,gl.RGBA,gl.UNSIGNED_BYTE,raw);
         let green=0;for(let i=0;i<raw.length;i+=4)if(raw[i+3]>20&&raw[i]<12&&raw[i+1]>18&&raw[i+2]<12)green++;
         oldAfter.push([now,old,green]);
       }
      }
      for(const o of visibleRows){
       const w=140,h=70,rgba=new Uint8Array(w*h*4);
       gl.readPixels(o.x-w/2,gl.drawingBufferHeight-o.y-h/2,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
       let n=0,hsh=2166136261;
       for(let i=0;i<rgba.length;i+=4){
        if(rgba[i+3]>20&&o.rgb.every((v,k)=>v?rgba[i+k]>18:rgba[i+k]<12))n++;
        hsh=Math.imul(hsh^rgba[i+3],16777619);
       }
       const earlier=stat.requests.find(q=>q.path.includes('/Slow/'));
       const later=!!earlier&&earlier.end<=now;
       if(n>=50&&!stat.first[o.k])stat.first[o.k]={at:now,n,query:ids.includes(o.id)};
       if(!later&&stat.before[o.k]===undefined&&n>=50)stat.before[o.k]={at:now,n,query:ids.includes(o.id)};
       last[o.k]={n,h:hsh>>>0,query:ids.includes(o.id)};
      }
     }
     map.on('render',measure);
     map.on('sourcedata',e=>{
        if(e.sourceId==='common'&&e.tile)stat.tileEvents.push({at:performance.now()-init,uid:e.tile.uid,
                 canonical:[e.coord.canonical.z,e.coord.canonical.x,e.coord.canonical.y],state:e.tile.state,isSourceLoaded:e.isSourceLoaded,
                 ids:map.querySourceFeatures('common').map(f=>f.id)});
     });
     if(gen){
       await Promise.race([slowStart,new Promise((_,reject)=>setTimeout(()=>reject(Error('No held glyph request')),5000))]);
       const replace=(offset)=>{
         const next=rows.filter(o=>o.k!=='optional').map(o=>o.source==='common'?{...o,id:o.id+offset,text:o.k==='ordinary'?(offset===100?'BBBBB':'ZZZZZ'):undefined}:o);
         issued.push(next.map(o=>o.id));
         visibleRows=next;
         replacedAt=performance.now()-init;
         const nextData=construct(next.filter(o=>o.source==='common'));
         if(arm.startsWith('readd')){
           for(const l of layers.filter(l=>l.source==='common'))map.removeLayer(l.id);
           map.removeSource('common');
           map.addSource('common',{...sources.common,data:nextData});
           for(const l of layers.filter(l=>l.source==='common'))map.addLayer(l);
         }else map.getSource('common').setData(nextData);
       };
       replace(100);
       // Two replacements while the same old glyph remains held.
       if(arm==='replace-twice')replace(200);
     }
     await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('No idle: '+JSON.stringify(stat))),8500);map.once('idle',()=>{clearTimeout(t);resolve();});});
     measure();stat.last=last;
     if(gen){
       // An idle report can precede retirement of the original network request.
       // Let that exact request resolve before measuring for stale-paint regression.
       const until=performance.now()+2700;
       if(arm.startsWith('old-first'))while(!stat.requests.some(o=>o.path.includes('/New/'))&&performance.now()<until)await new Promise(r=>setTimeout(r,15));
       while(!stat.requests.some(o=>o.path.includes('/Slow/'))&&performance.now()<until)await new Promise(r=>setTimeout(r,20));
       map.triggerRepaint();
       await new Promise(resolve=>map.once('render',resolve));
       measure();
       stat.replacedAt=replacedAt;stat.oldAfter=oldAfter;stat.issued=issued;
       stat.rendered=[...new Set(map.queryRenderedFeatures().map(f=>f.id))].sort();
       const z=map.getZoom();map.jumpTo({zoom:z+.125});
       await new Promise(resolve=>map.once('idle',resolve));
       map.jumpTo({zoom:z,center});
       await new Promise(resolve=>map.once('idle',resolve));
       measure();stat.afterReturn=[...new Set(map.queryRenderedFeatures().map(f=>f.id))].sort();
       map.jumpTo({center:[center[0]+45,center[1]]});
       await new Promise(resolve=>map.once('idle',resolve));
       stat.far=[...new Set(map.queryRenderedFeatures().map(f=>f.id))].sort();
       map.jumpTo({center});
       await new Promise(resolve=>map.once('idle',resolve));
       measure();stat.afterFarReturn=[...new Set(map.queryRenderedFeatures().map(f=>f.id))].sort();
     }
     stat.source=Object.keys(sources).flatMap(id=>map.querySourceFeatures(id,type==='vector'?{sourceLayer:'fixture'}:{}).map(f=>[f.id,f.properties.kind,f.properties.name]));
     map.remove();
     return stat;
   },{config:configs[layout],type,layout,Z,W,H,gen,arm});
   assert.deepEqual(blocked,[]);assert.deepEqual(result.errors,[]);
   assert.equal(requests.filter(p=>p.includes('/Slow/')).length,layout==='no-optional'?0:1);
   assert.equal(requests.filter(p=>p.includes('/Fast/')).length,1);
   if(gen){
    const expect=arm==='replace-twice'?[201,203,4]:[101,103,4];
    const slow=result.requests.find(o=>o.path.includes('/Slow/'));
    const newer=result.requests.find(o=>o.path.includes('/New/'));
    const canon=[6,33,30];
    if(arm.startsWith('old-first')){assert.ok(newer&&slow.end<newer.end,JSON.stringify(result));}
    result.earlyTileEvents=(!newer?[]:result.tileEvents.filter(e=>JSON.stringify(e.canonical)===JSON.stringify(canon)&&e.at>=slow.end&&e.at<newer.end));
    if(!arm.startsWith('readd'))assert.ok(slow&&result.replacedAt<slow.end);
    const phaseChecks={noOldAfterReplacement:!result.oldAfter.length,staleInkFrames:result.oldAfter.filter(x=>x[2]>=50).length,
       currentBeforeOldReply:!!(result.first.ordinary?.query&&result.first.ordinary.at<(slow?.end??Infinity)),
       finalClean:JSON.stringify(result.afterReturn)===JSON.stringify(expect)};
    console.log(JSON.stringify({browser:browser.version(),type,layout,arm,variant,patchEnabled,vendorSha256:hash(bin),blocked,consoleWarn,tileRequests:0,...result,phaseChecks}));
    if(variant==='guard'){assert.equal(result.earlyTileEvents.length,0,JSON.stringify(result));assert.equal(phaseChecks.noOldAfterReplacement,true);assert.equal(phaseChecks.finalClean,true);assert.deepEqual(result.far,[]);assert.deepEqual(result.afterFarReturn,expect);}

    continue;
   }
   for(const row of configs[layout].rows){
    assert.ok(result.last[row.k].n>=50,JSON.stringify([type,layout,arm,row.k,result]));
    assert.equal(result.last[row.k].query,true);
    assert.ok(result.source.some(x=>x[0]===row.id&&x[1]===row.k&&x[2]===(row.text??'')));
   }
   if(arm==='failure')assert.equal(result.requests.find(p=>p.path.includes('/Slow/')).status,503);
   if(arm!=='plain'&&layout!=='no-optional'){
    const slow=result.requests.find(x=>x.path.includes('/Slow/'));
    assert.ok(slow.end-slow.t0>=610);
    assert.equal(!!result.before.independent,true);
    assert.equal(!!result.before.rail,layout!=='shared');
    assert.equal(!!result.before.ordinary,layout!=='shared');
   }
   console.log(JSON.stringify({browser:browser.version(),type,layout,arm,variant,patchEnabled,vendorSha256:hash(bin),blocked,consoleWarn,tileRequests:requests.filter(x=>x.startsWith('/tiles/')).length,...result}));
  }finally{await page.close();}
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
