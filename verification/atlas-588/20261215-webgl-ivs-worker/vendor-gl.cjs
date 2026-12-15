const path=require('node:path');
const fs=require('node:fs'), assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium}=require(path.resolve(process.env.ATLAS_PROJECT||'.','node_modules/playwright'));
const stock=path.resolve(process.env.ATLAS_PROJECT||'.','styles/vendor/maplibre-gl-5.24.0-atlas.10.js');
const mode=process.argv[2]??'stock';
const vendor=mode==='stock'?stock:path.join(__dirname,'glyph-candidate.js');
const visual=fs.readFileSync(path.join(__dirname,'control.ttf')).toString('base64');
(async()=>{
 const b=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try {
   const p=await b.newPage({viewport:{width:800,height:500}});
   const network=[];await p.route('**/*',r=>{network.push(r.request().url());return r.abort();});
   await p.setContent('<!doctype html><style>html,body,#map{width:100%;height:100%;margin:0}canvas{position:absolute}</style><div id=map></div>');
   await p.addScriptTag({path:vendor});
   const data=await p.evaluate(async raw=>{
     const face=new FontFace('AtlasIVS',Uint8Array.from(atob(raw),x=>x.charCodeAt(0)));
     await face.load();document.fonts.add(face);
     const calls=[];const base=String.fromCodePoint(0x31350), seq=base+String.fromCodePoint(0xe0100);
     for(const ctx of [window.CanvasRenderingContext2D,window.OffscreenCanvasRenderingContext2D].filter(Boolean)){
       for(const method of ['measureText','fillText']){
         const prev=ctx.prototype[method];
         ctx.prototype[method]=function(t,...args){
            if ([...String(t)].some(c=>c===base||c===String.fromCodePoint(0xe0100))) calls.push([method,[...String(t)].map(c=>c.codePointAt(0).toString(16)),this.font]);
            return prev.call(this,t,...args);
         };
       }
     }
     const features=[base,seq,String.fromCodePoint(0x2eda5,0xe0101),'普通',String.fromCodePoint(0x32430)].map((name,i)=>({type:'Feature',id:i+1,properties:{name},geometry:{type:'Point',coordinates:[i%2?2:-2,3-i*1.3]}}));
     const map=new maplibregl.Map({container:'map',attributionControl:false,center:[0,0],zoom:5,lang:'zh-Hans',localIdeographFontFamily:'AtlasIVS',style:{version:8,sources:{stations:{type:'geojson',data:{type:'FeatureCollection',features}}},layers:[{id:'labels',type:'symbol',source:'stations',layout:{'text-field':['get','name'],'text-font':['AtlasIVS'],'text-size':48,'text-allow-overlap':true},paint:{'text-color':'#191919'}}]}});
     const errors=[];map.on('error',e=>errors.push(String(e.error)));
     await Promise.race([new Promise(resolve=>map.once('idle',resolve)),new Promise((_,reject)=>setTimeout(()=>reject(Error(JSON.stringify({errors,calls}))),18000))]);
     const dataOf=features=>Array.from(new Map(features.map(f=>[f.id,[...f.properties.name].map(c=>c.codePointAt(0).toString(16))])).entries()).sort((a,b)=>a[0]-b[0]);
     const results=dataOf(map.queryRenderedFeatures({layers:['labels']}));
     const source=dataOf(map.querySourceFeatures('stations'));
     const limits=Object.entries(map.style.glyphManager.entries).map(([name,e])=>[name,Object.keys(e.glyphs)]);
     return {results,source,calls,errors,limits};
   },visual);
   const wanted=[[1,['31350']],[2,['31350',mode==='stock'?'d0100':'e0100']],[3,mode==='stock'?['1eda5','d0101']:['2eda5','e0101']],[4,['666e','901a']],[5,['32430']]];
   assert.deepEqual(data.source,wanted);
   if(data.results.some(x=>x[0]===2))assert.deepEqual(data.results.find(x=>x[0]===2),wanted[1]);
   assert.ok(data.calls.some(x=>x[0]==='fillText'&&x[1].join()==='31350'));
   assert.ok(data.calls.every(x=>x[1].length===1));
   assert.deepEqual(network,[]);
   console.log(JSON.stringify({version:b.version(),vendorSha256:crypto.createHash('sha256').update(fs.readFileSync(vendor)).digest('hex'),...data,network},null,2));
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exit(1)});
