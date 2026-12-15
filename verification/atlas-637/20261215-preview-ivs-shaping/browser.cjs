const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {createServer}=require('node:http');
const assert=require('node:assert/strict');
const {join}=require('node:path');
const root=process.env.ATLAS_PROJECT;
const {chromium,firefox}=require(join(root,'node_modules/playwright'));
const {buildSync}=require(join(root,'node_modules/esbuild'));
const flatBundle=buildSync({entryPoints:[join(root,'styles/flat-labels.mjs')],bundle:true,write:false,format:'iife',globalName:'AtlasFlatReference'}).outputFiles[0].contents;

const assets={
 '/preview-SC.otf':[join(__dirname,'preview-SC.otf'),'font/otf'],
 '/preview-TC.otf':[join(__dirname,'preview-TC.otf'),'font/otf'],
 '/atlas-SC.woff2':[join(root,'styles/fonts/atlas-cjk-sc-v1.woff2'),'font/woff2'],
 '/atlas-TC.woff2':[join(root,'styles/fonts/atlas-cjk-tc-v1.woff2'),'font/woff2'],
 '/rare.woff2':[join(__dirname,'rare-10671435.xyz.woff2'),'font/woff2'],
 '/map.js':[join(root,'styles/vendor/maplibre-gl-5.24.0-atlas.11.js'),'text/javascript'],
};
const sha=b=>createHash('sha256').update(b).digest('hex');
const byte=new Map(Object.entries(assets).map(([k,[p,t]])=>[k,[readFileSync(p),t]]));
byte.set('/flat.js',[flatBundle,'text/javascript']);
assert.equal(sha(byte.get('/rare.woff2')[0]),'04793ac7ac5986acddfeb5050b5a4c312af46f75991ef7eb5a088300531076fc');
assert.equal(sha(byte.get('/map.js')[0]),'0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d');
const server=createServer((req,res)=>{
 if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset=utf-8><style>html,body,#map{width:100%;height:100%;margin:0}</style><div id=map></div>');return;}
 const f=byte.get(req.url);
 if(!f){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'Content-Type':f[1],'Content-Length':f[0].length});res.end(f[0]);
});
async function main(){
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 for(const [name,engine,executablePath] of [['chromium',chromium,process.env.ATLAS_CHROMIUM],['firefox',firefox,process.env.ATLAS_FIREFOX]]){
  const browser=await engine.launch({headless:true,executablePath,args:name==='chromium'?['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist']:[]});
  const p=await browser.newPage({viewport:{width:800,height:500}}), foreign=[];
  await p.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():(foreign.push(r.request().url()),r.abort()));
  await p.goto(origin);await p.addScriptTag({url:origin+'/map.js'});await p.addScriptTag({url:origin+'/flat.js'});
  try {
   const data=await p.evaluate(async doGl=>{
    const specs=[['PreviewSC','/preview-SC.otf'],['PreviewTC','/preview-TC.otf'],['AtlasSC','/atlas-SC.woff2'],['AtlasTC','/atlas-TC.woff2']];
    await Promise.all(specs.map(async([n,url])=>{const f=await new FontFace(n,'url('+url+')').load();document.fonts.add(f);}));
    const rare=await new FontFace('AtlasRare','url(/rare.woff2)',{unicodeRange:'U+31300-313FF'}).load();document.fonts.add(rare);
    const pairs=[['han',0x31350,0xe0100],['annotated',0x6ce8,0xe0102]];
    const chars=String.fromCodePoint;
    const sample=(font,text,lang,wrap=false)=>{
     const c=document.createElement('canvas');c.width=256;c.height=104;c.lang=lang;document.body.append(c);
     const x=c.getContext('2d');if('lang' in x)x.lang=lang;x.font='64px '+font;
     const payload=wrap?'A'+text+'Z':text;x.fillText(payload,4,82);
     const raw=x.getImageData(0,0,256,104).data;
     let ink=0, n=2166136261;for(let i=3;i<raw.length;i+=4){if(raw[i])ink++; n=Math.imul(n^raw[i],16777619);}
     const node=document.createElement('span');node.lang=lang;node.style.font='64px '+font;node.textContent=payload;document.body.append(node);
     const row={ink,hash:n>>>0,advance:x.measureText(payload).width,dom:node.getBoundingClientRect().width,ctxLanguage:'lang' in x};c.remove();node.remove();return row;
    };
    const rows={};
    for(const font of [...specs.map(([family])=>family),'AtlasSC, AtlasRare','AtlasTC, AtlasRare']){
     rows[font]={};
     for(const lang of ['zh-Hans','zh-Hant']){
      rows[font][lang]={};
      for(const [id,base,vs] of pairs){
       rows[font][lang][id]=Object.fromEntries([['bare',chars(base)],['ivs',chars(base,vs)],['unregistered',chars(base,0xe01ef)]].map(([k,v])=>[k,[sample(font,v,lang),sample(font,v,lang,true)]]));
      }
     }
    }
    const flat={};
    function paint(font,text){
     const c=document.createElement('canvas');c.width=256;c.height=104;c.lang='zh-Hans';document.body.append(c);
     const ctx=c.getContext('2d');if('lang' in ctx)ctx.lang='zh-Hans';
     const calls=[];const orig=ctx.fillText.bind(ctx);ctx.fillText=(s,...args)=>{calls.push([...s].map(x=>x.codePointAt(0)));return orig(s,...args);};
     const candidate={label:text,px:128,py:52,color:'black',halo:'white',haloWidth:0,size:64,opacity:1,padding:0,anchor:'center',maxWidth:10,font:[font]};
     const count=AtlasFlatReference.drawFlatTextLabels(ctx,{width:256,height:104},[{id:'station-stations-zh-hans-names',candidates:[candidate]}],{getCjkFont:()=>font}).get('station-stations-zh-hans-names');
     const raw=ctx.getImageData(0,0,256,104).data;let ink=0,hash=2166136261;
     for(let i=3;i<raw.length;i+=4){if(raw[i])ink++;hash=Math.imul(hash^raw[i],16777619);}
     c.remove();
     return {count,calls,ink,hash:hash>>>0};
    }
    for(const [id,base,vs] of pairs){
     flat[id]={bare:paint('PreviewSC',chars(base)),ivs:paint('PreviewSC',chars(base,vs)),unregistered:paint('PreviewSC',chars(base,0xe01ef)),
       fallbackBare:paint('AtlasSC, AtlasRare',chars(base)),fallbackIvs:paint('AtlasSC, AtlasRare',chars(base,vs))};
    }
    flat.ordinary=paint('PreviewSC','普通 A');
    if(!doGl)return {rows,flat};
    const call=[],targets=new Set(pairs.flatMap(([,a,b])=>[a,b]));
    for(const type of [window.CanvasRenderingContext2D,window.OffscreenCanvasRenderingContext2D].filter(Boolean))for(const method of ['measureText','fillText']){
     const orig=type.prototype[method];type.prototype[method]=function(t,...args){const cps=[...t].map(c=>c.codePointAt(0));if(cps.some(cp=>targets.has(cp)))call.push({method,cps,font:this.font});return orig.call(this,t,...args);};
    }
    const labels=[chars(0x31350),chars(0x31350,0xe0100),chars(0x6ce8),chars(0x6ce8,0xe0102),'普通'];
    const features=labels.map((text,i)=>({type:'Feature',id:i+1,properties:{text},geometry:{type:'Point',coordinates:[0,3-i*1.5]}}));
    const map=new maplibregl.Map({container:'map',attributionControl:false,center:[0,0],zoom:5,lang:'zh-Hans',localIdeographFontFamily:'PreviewSC',style:{version:8,sources:{f:{type:'geojson',data:{type:'FeatureCollection',features}}},layers:[{id:'s',type:'symbol',source:'f',layout:{'text-field':['get','text'],'text-font':['PreviewSC'],'text-size':48,'text-allow-overlap':true}}]}});
    const errors=[];map.on('error',e=>errors.push(String(e.error)));
    await Promise.race([new Promise(resolve=>map.once('idle',resolve)),new Promise((_,reject)=>setTimeout(()=>reject(Error(JSON.stringify({errors,call}))),20000))]);
    const read=features=>Array.from(new Map(features.map(f=>[f.id,[...f.properties.text].map(c=>c.codePointAt(0))])).entries()).sort((a,b)=>a[0]-b[0]);
    const keys=Object.entries(map.style.glyphManager.entries).map(([n,o])=>[n,Object.keys(o.glyphs).map(Number)]);
    const source=read(map.querySourceFeatures('f'));const rendered=read(map.queryRenderedFeatures({layers:['s']}));
    map.remove();
    return {rows,flat,webgl:{call,keys,source,rendered,errors}};
   },name==='chromium');
   assert.deepEqual(foreign,[]);
   for(const lang of ['zh-Hans','zh-Hant']){
    for(const form of Object.keys(data.rows.PreviewSC[lang])){
     const s=data.rows.PreviewSC[lang][form],t=data.rows.PreviewTC[lang][form];
     for(let i=0;i<2;i++){
      assert.equal(s.ivs[i].hash,t.ivs[i].hash,'the registered outline remains the same across the named regional builds');
      assert.deepEqual(s.unregistered[i],s.bare[i]);
     }
    }
    for(const family of ['AtlasSC, AtlasRare','AtlasTC, AtlasRare']){
     const obs=data.rows[family][lang];
     assert.ok(obs.han.bare[0].ink>0);assert.deepEqual(obs.han.bare,obs.han.ivs);
     assert.deepEqual(obs.annotated.bare,obs.annotated.ivs);
    }
    assert.notEqual(data.rows.PreviewSC[lang].annotated.bare[0].hash,data.rows.PreviewSC[lang].annotated.ivs[0].hash);
   }
   assert.notEqual(data.rows.PreviewSC['zh-Hans'].han.bare[0].hash,data.rows.PreviewSC['zh-Hans'].han.ivs[0].hash);
   for(const [id,base,vs] of [['han',0x31350,0xe0100],['annotated',0x6ce8,0xe0102]]){
    const {bare,ivs,unregistered,fallbackBare,fallbackIvs}=data.flat[id];
    assert.equal(bare.count,1);assert.equal(ivs.count,1);
    assert.deepEqual(ivs.calls,[[base,vs]]);
    assert.notEqual(ivs.hash,bare.hash);
    assert.equal(unregistered.hash,bare.hash);
    assert.equal(fallbackBare.count,1);assert.equal(fallbackIvs.count,1);
    assert.ok(fallbackBare.ink>0);assert.equal(fallbackBare.hash,fallbackIvs.hash);
   }
   assert.equal(data.flat.ordinary.count,1);
   if(data.webgl){
    const {call,source,rendered,errors}=data.webgl;
    const expected=[[1,[0x31350]],[2,[0x31350,0xe0100]],[3,[0x6ce8]],[4,[0x6ce8,0xe0102]],[5,[0x666e,0x901a]]];
    assert.deepEqual(source,expected);assert.deepEqual(rendered,expected);
    assert.deepEqual(errors,[]);
    assert.ok(call.some(o=>o.method==='fillText'&&o.cps[0]===0x31350));
    assert.ok(call.some(o=>o.method==='fillText'&&o.cps[0]===0x6ce8));
    assert.ok(call.every(o=>o.cps.length===1));
   }
   console.log(JSON.stringify({name,version:browser.version(),assets:Object.fromEntries([...byte].map(([k,[b]])=>[k,sha(b)])),...data,foreign}));
  }finally{await browser.close();}
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
