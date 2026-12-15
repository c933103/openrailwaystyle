const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,firefox}=require(path.resolve(process.env.ATLAS_PROJECT||'.','node_modules/playwright'));
const visual=fs.readFileSync(path.join(__dirname,'control.ttf')).toString('base64');
const browserCode=path.join(__dirname,'glyph-manager.js');
const configs={chromium:[chromium,process.env.ATLAS_CHROMIUM],firefox:[firefox,process.env.ATLAS_FIREFOX]};
(async()=>{
for(const [name,[engine,executablePath]] of Object.entries(configs)){
  const b=await engine.launch({headless:true,executablePath,args:name==='chromium'?['--no-sandbox']:[]});
  try{
    const page=await b.newPage();await page.setContent('<!doctype html><meta charset=utf-8><body></body>');
    await page.addScriptTag({path:browserCode});
    const data=await page.evaluate(async raw=>{
      const bytes=Uint8Array.from(atob(raw),v=>v.charCodeAt(0));
      for(const [name,range] of [['AtlasIVS','U+0-10FFFF'],['AtlasSlice','U+31300-313FF']]){
        const face=new FontFace(name,bytes,{unicodeRange:range});
        await face.load();document.fonts.add(face);
      }
      const base=String.fromCodePoint(0x31350), vs=String.fromCodePoint(0xe0100);
      function sample(family,lang,text){
        const canvas=document.createElement('canvas');canvas.width=120;canvas.height=100;canvas.lang=lang;document.body.append(canvas);
        const x=canvas.getContext('2d');if('lang' in x)x.lang=lang;x.font='64px '+family;
        x.fillText(text,5,80);
        const a=x.getImageData(0,0,120,100).data;let ink=0,sum=0;for(let i=3;i<a.length;i+=4){if(a[i]) ink++;sum=(Math.imul(sum,31)+a[i])>>>0}
        const span=document.createElement('span');span.lang=lang;span.style.font='64px '+family;span.textContent=text;document.body.append(span);
        return {w:x.measureText(text).width,dom:span.getBoundingClientRect().width,ink,sum,hasContextLanguage:'lang' in x};
      }
      const rows=Object.fromEntries(['AtlasIVS','AtlasSlice'].map(f=>[f,Object.fromEntries(['zh-Hans','zh-Hant'].map(lang=>[lang,[sample(f,lang,base),sample(f,lang,base+vs)]]))]));
      const input=[];
      for(const ctx of [window.CanvasRenderingContext2D,window.OffscreenCanvasRenderingContext2D].filter(Boolean)){
        for (const method of ['measureText','fillText']) { const fn=ctx.prototype[method];ctx.prototype[method]=function(text,...args){input.push([method,[...text].map(c=>c.codePointAt(0).toString(16))]);return fn.call(this,text,...args);}; }
      }
      const gm=new ProbeGlyph.GlyphManager({},false,'zh-Hans');
      const a=(await gm.getGlyphs({AtlasIVS:[0x31350]})).AtlasIVS;
      const pair=(await gm.getGlyphs({AtlasIVS:[0x31350,0xe0100]})).AtlasIVS;
      return {rows,input,cache:Object.keys(pair).map(Number),sameBitmap:a[0x31350].bitmap.data.every((x,i)=>x===pair[0x31350].bitmap.data[i]),baseAdvance:a[0x31350].metrics.advance,selectorAdvance:pair[0xe0100].metrics.advance};
    },visual);
    assert.deepEqual(data.input.filter(e=>e[0]==='measureText').map(e=>e[1]),[['31350'],['e0100']]);assert.ok(data.sameBitmap);
    for(const matrix of Object.values(data.rows)){const [sc,scIVS]=matrix['zh-Hans'];const [tc,tcIVS]=matrix['zh-Hant'];assert.notEqual(sc.sum,tc.sum);assert.equal(scIVS.sum,tc.sum);assert.equal(tcIVS.sum,tc.sum);assert.ok(sc.w>tc.w);assert.equal(scIVS.w,tc.w);assert.equal(tcIVS.w,tc.w);}
    console.log(JSON.stringify({name,version:b.version(),...data}));
  }finally{await b.close()}
}
})().catch(e=>{console.error(e);process.exit(1)});
