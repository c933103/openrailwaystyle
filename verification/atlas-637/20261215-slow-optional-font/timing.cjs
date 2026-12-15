const {server,hashes,chromium}=require('./fixture-head.cjs');
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const pick=(xs,q)=>xs[Math.floor(q*(xs.length-1))];
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.ATLAS_CHROMIUM,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
 let rows=[];
 try {
 for(let round=0;round<4;round++)for(const layout of ['shared','split-source','split-tile','no-pair'])for(const hold of (round%2?[650,0]:[0,650])){
  const page=await browser.newPage({viewport:{width:960,height:680}});
  const started=performance.now(), reqs=[], external=[];
  try{
   await page.route('**/*',async route=>{
    const url=route.request().url();
    if(!url.startsWith(origin+'/')){external.push(url);return route.abort();}
    const path=url.slice(origin.length), begin=performance.now()-started;
    if(path==='/preview-SC.otf' && hold) await new Promise(r=>setTimeout(r,hold));
    reqs.push({path,begin,continued:performance.now()-started});
    return route.continue();
   });
   await page.goto(origin);
   const row=await page.evaluate(async({layout})=>{
    const M=await import('/pair/maplibre-gl.mjs');
    const center=[layout==='split-tile'?11.25:8.4375,10], zoom=6, scale=512*2**zoom;
    const ymerc=Math.log(Math.tan(Math.PI/4+center[1]*Math.PI/360));
    const point=(x,y)=>[center[0]+(x-480)*360/scale,Math.atan(Math.sinh(ymerc-(y-340)*2*Math.PI/scale))*180/Math.PI];
    const samples=[
     {id:1,k:'ordinary',name:'普通',x:340,y:285,color:[255,0,0]},
     {id:2,k:'other',name:layout==='no-pair'?'注':'注\u{E0102}',x:620,y:285,color:[0,255,0]},
     {id:3,k:'rail',x:340,y:430,color:[0,0,255]},
     {id:4,k:'independent',x:620,y:430,color:[255,255,0]},
    ];
    const pointF=f=>({type:'Feature',id:f.id,properties:{name:f.name??'',k:f.k},geometry:{type:'Point',coordinates:point(f.x,f.y)}});
    const railF=f=>({type:'Feature',id:f.id,properties:{k:f.k},geometry:{type:'LineString',coordinates:[point(f.x-32,f.y),point(f.x+32,f.y)]}});
    const geo=data=>({type:'geojson',buffer:0,data:{type:'FeatureCollection',features:data}});
    const color={ordinary:'#ff0000',other:'#00ff00',rail:'#0000ff',independent:'#ffff00'};
    const layer=(id,type,source)=>({id,type,source,filter:['==',['get','k'],id],...(type==='line'?{paint:{'line-color':color[id],'line-width':6}}:{layout:{'text-field':['get','name'],'text-font':['Probe'],'text-size':45,'text-allow-overlap':true,'text-ignore-placement':true},paint:{'text-color':color[id],'text-halo-width':0}})});
    const fonts=[{url:location.origin+'/atlas-SC.woff2','unicode-range':['U+6CE8','U+666E','U+901A']},{url:location.origin+'/preview-SC.otf','unicode-range':['U+6CE8','U+666E','U+901A']}];
    const common=[pointF(samples[0]),railF(samples[2])];
    const other=pointF(samples[1]);
    if(layout!=='split-source')common.push(other);
    const sources={common:geo(common),independent:geo([railF(samples[3])])};
    if(layout==='split-source')sources.other=geo([other]);
    document.getElementById('map').lang='zh-Hans';
    const init=performance.now();
    const map=new M.Map({container:'map',center,zoom,fadeDuration:0,attributionControl:false,canvasContextAttributes:{preserveDrawingBuffer:true},style:{version:8,'font-faces':{Probe:fonts},sources,layers:[layer('rail','line','common'),layer('independent','line','independent'),layer('ordinary','symbol','common'),layer('other','symbol',layout==='split-source'?'other':'common')]}});
    const found={},prev={},errors=[],taps=[];
    map.on('error',e=>errors.push(String(e.error)));
    const rgba=new Uint8Array(94*54*4);
    function measure(){
     const gl=map.getCanvas().getContext('webgl2');
     const now=performance.now()-init;
     if(!gl)return;
     const ids=map.queryRenderedFeatures().map(f=>f.id);
     const foundNow={};
     for(const f of samples){
      gl.readPixels(f.x-47,gl.drawingBufferHeight-f.y-27,94,54,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      let n=0,hash=2166136261;
      for(let i=0;i<rgba.length;i+=4){
       if(rgba[i+3]>20&&f.color.every((v,j)=>v?rgba[i+j]>18:rgba[i+j]<12))n++;
       hash=Math.imul(hash^rgba[i+3],16777619);
      }
      foundNow[f.k]={n,hash:hash>>>0};
      if(n>=55 && !found[f.k])found[f.k]={previous:prev[f.k]??0,first:now,featureQuery:ids.includes(f.id),n};
      if(n<55)prev[f.k]=now;
     }
     if(taps.length<300)taps.push([now,foundNow]);
    }
    map.on('render',measure);
    await new Promise((ok,reject)=>{const timer=setTimeout(()=>reject(Error(JSON.stringify({errors,found}))),12000);map.once('idle',()=>{clearTimeout(timer);ok();});});
    measure();const view=taps.at(-1)[1];
    const fontResource=performance.getEntriesByType('resource').filter(r=>r.name.endsWith('/preview-SC.otf')).map(r=>({start:r.startTime-init,end:r.responseEnd-init,bytes:r.decodedBodySize}));
    const source=Object.keys(sources).flatMap(id=>map.querySourceFeatures(id).map(f=>[f.id,f.properties.name??''])).filter(p=>Number.isInteger(p[0])).sort((a,b)=>a[0]-b[0]);
    map.remove();return {found,taps,view,fontResource,errors,source};
   },{layout});
   assert.deepEqual(external,[]);
   assert.deepEqual(row.errors,[]);
   assert.deepEqual(Object.keys(row.found).sort(),['independent','ordinary','other','rail']);
   assert.ok(Object.values(row.found).every(v=>v.featureQuery));
   assert.equal(reqs.filter(x=>x.path==='/preview-SC.otf').length,layout==='no-pair'?0:1);
   assert.equal(row.fontResource.length,layout==='no-pair'?0:1);
   if(hold&&layout!=='no-pair')assert.ok(row.fontResource[0].end-row.fontResource[0].start>=hold-10);
   const item={round,layout,hold,requests:reqs,external,...row,frames:row.taps.length};
   delete item.taps;
   rows.push(item);console.log(JSON.stringify(item));
  }finally{await page.close();}
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
