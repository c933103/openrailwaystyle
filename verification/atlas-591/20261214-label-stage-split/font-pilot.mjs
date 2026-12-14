import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {createPreviewServer} from './serve.mjs';

const font=await readFile(process.env.ATLAS_METRICS_FONT??'/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf');
const engine=process.env.ATLAS_METRICS_ENGINE??'chromium';
const server=createPreviewServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await launchBrowser({engine,executablePath:process.env.CHROMIUM_EXECUTABLE});
let proceed;
const gate=new Promise(r=>proceed=r);
try{
 const context=await browser.newContext();
 await context.route(base+'/fixture.html',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="en"><body></body></html>'}));
 await context.route(base+'/probe.ttf',async route=>{await gate;await route.fulfill({contentType:'font/ttf',body:font});});
 const page=await context.newPage();await page.goto(base+'/fixture.html');
 await page.evaluate(async ()=>{
  const removeFont=()=>document.fonts.delete(window.activeFace);
  const arms=await Promise.all(['predecessor','width','grid'].map(s=>import('/probe-label-'+s+'.mjs')));
  const canvas=()=>{const el=document.createElement('canvas');el.width=375;el.height=250;document.body.append(el);return el.getContext('2d');};
  const c=arms.map(canvas), state={angle:0,dx:0};
  window.startFont=()=>{
   const face=new FontFace('Other Metrics','url(/probe.ttf)');
   window.activeFace=face;document.fonts.add(face);
   window.fontDone=face.load().then(()=>document.fonts.ready);
  };
  window.removeFixtureFont=removeFont;
  window.probe=({dx=0,size=16,language='en',fontReady=true}={})=>{
   const mong='ᠮᠣᠩᠭᠣᠯ';
   const font='"Other Metrics",sans-serif';
   const groups=()=>{
    const scale={padding:2,anchor:'center',variable:['left','right','top','bottom'],radial:1,opacity:1,color:'black',halo:'white',haloWidth:1,size,maxWidth:6};
    return [{id:'station-test-names',candidates:[
      {...scale,px:12+dx,py:50,label:'iiiiiiiiiii',sort:0,feature:{properties:{id:'node/123'}}},
      {...scale,px:43+dx,py:50,label:'Widths',sort:1,feature:{properties:{id:'node/456'}}},
      {...scale,px:72+dx,py:64,label:'界隈界隈界隈学校',sort:2,feature:{properties:{id:'node/789'}}},
      {...scale,px:245+dx,py:101,label:'Монгол '+mong,sort:3,feature:{properties:{id:'node/555'}}},
      {...scale,px:270+dx,py:135,label:'Mixed латин',sort:4,feature:{properties:{id:'node/556'}}},
      {...scale,px:200+dx,py:200,label:'Line text',sort:5,angle:0.45,length:210,feature:{properties:{id:'node/557'}}},
      {...scale,px:374+dx,py:248,label:'World edge',sort:6,feature:{properties:{id:'node/558'}}}
    ]}];
   };
   document.documentElement.lang=language;
   return c.map((ctx,i)=>{
    ctx.clearRect(0,0,375,250);const hits=[];
    let measureCalls=0;const native=ctx.measureText;
    ctx.measureText=function(t){measureCalls++;return native.call(this,t);};
    const result=arms[i].drawFlatTextLabels(ctx,{width:375,height:250},groups(),{
      overviewLanguage:language,getCjkFont:()=>font,getMongolianFont:()=>fontReady?'16px sans-serif':null,
      onSymbol:(id,l,rects)=>hits.push([id,l.label,rects])
    });
    delete ctx.measureText;
    return {pixels:ctx.canvas.toDataURL(),hits,count:[...result],measureCalls};
   });
  };
 });
 const outputs=[];
 const verify=async (name,opts)=>{
   const r=await page.evaluate(opts=>probe(opts),opts);
   const painted=r.map(({measureCalls,...v})=>v);
   assert.deepEqual(painted[1],painted[0],name+' cached widths');
   assert.deepEqual(painted[2],painted[0],name+' grid');
   if(name==='same font repeated')assert.ok(r[1].measureCalls<r[0].measureCalls/2,'test must really exercise reused measurement');
   if(name==='async font pending')assert.equal(r[1].measureCalls,r[0].measureCalls,'pending font must bypass cache');
   outputs.push({name,hits:r[0].hits,count:r[0].count,measureCalls:r.map(x=>x.measureCalls)});return r[0];
 };
 const fallback=await verify('initial',{fontReady:false});
 await verify('same font repeated',{fontReady:false});
 await page.evaluate(()=>startFont());
 await verify('async font pending',{fontReady:false});
 proceed();await page.evaluate(()=>fontDone.then(()=>true));
 const loaded=await verify('custom font loaded',{fontReady:false});
 assert.notEqual(fallback.pixels,loaded.pixels,'test font must really change painted output');
 assert.notDeepEqual(fallback.hits,loaded.hits,'test font must really change layout metrics');
 await verify('pan and size change',{dx:20,size:19,language:'ja'});
 await verify('reversal and thinner line',{dx:-18,size:12,language:'mn'});
 await page.evaluate(()=>removeFixtureFont());
 const removed=await verify('font removed',{fontReady:false});
 assert.equal(removed.pixels,fallback.pixels,'removal must restore original pixels');
 console.log(JSON.stringify({engine,version:browser.version(),controls:outputs}));
}finally{proceed();await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
