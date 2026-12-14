import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {createPreviewServer} from './serve.mjs';

const d=process.env.ATLAS_PROFILE_FORM||'desktop', reps=Number(process.env.ATLAS_PROFILE_REPS??3);
const mobile=d==='mobile', width=mobile?480:1024, height=mobile?824:720, throttle=mobile?4:1;
const center=[12.5683,55.6761], point=(x,y)=>[center[0]+x,center[1]+y];
const bbox=(a)=>[11,Math.floor((a[0]+180)/360*2048),Math.floor((1-Math.asinh(Math.tan(a[1]*Math.PI/180))/Math.PI)*1024)].join('/');
const loc=[point(-.03,.005),point(.104,-.084)], gated=new Set(loc.map(bbox));assert.equal(gated.size,2);
const f=(osm_id,name,coordinates)=>({type:'Feature',geometry:{type:'Point',coordinates},properties:{osm_id,name,osm_type:'node',feature:'station',railway:'station',state:'present',station:'train',station_size:'large'}});
const dense=Array.from({length:768},(_,i)=>f(7000+i,'Background '+i,point(-.17+(i%48)*.0068,.035+Math.floor(i/48)*.0024)));
const layers=ps=>geojsonvt({type:'FeatureCollection',features:[...dense,...ps]},{maxZoom:18,extent:4096,buffer:64});
const old=layers([f(542,'AlphaMarker',loc[0]),f(543,'PeerMarker',loc[1])]);
const next=layers([f(542,'BetaMarker',point(-.015,.005)),f(543,'PeerMarker',loc[1])]);
const key='standard_railway_text_stations', raw=await readFile(process.env.ATLAS_PROFILE_BUNDLE??'styles/vendor/flat-browser.js');
const sha=createHash('sha256').update(raw).digest('hex');
const server=createPreviewServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
const browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
const runs=[],sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 for(let i=0;i<reps;i++){
  const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,reducedMotion:'reduce'});
  let unblock;const gate=new Promise(r=>unblock=r);
  try{
   let served=0;const held=new Set(),delivered=new Set();
   await installEmptyMapProviders(ctx,base);
   await ctx.route(u=>u.href.startsWith(base)&&u.pathname.endsWith('/vendor/flat-browser.js'),route=>{served++;return route.fulfill({contentType:'text/javascript',body:raw});});
   await ctx.route('https://openrailwaymap.app/**',async route=>{
    const path=new URL(route.request().url()).pathname,m=path.match(/\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/);
    const higher=m&&path.split('/')[1].split(',').includes(key)&&Number(m[1])===11;
    const id=m?.slice(1).join('/');
    if(higher&&gated.has(id)){held.add(id);await gate;delivered.add(id);}
    await route.fulfill(ormVectorFixture(path,{[key]:higher?next:old},undefined,{emptyLayers:true})??{status:404,body:''});
   });
   await ctx.addInitScript(()=>{
    localStorage.setItem('atlas_disable_webgl','1');
    window.atlasFrameTrace={};
    const probe=window.probe={draw:0,names:[],background:0,phase:null,start:null,entries:{}};
    const p=CanvasRenderingContext2D.prototype, clear=p.clearRect, label=p.fillText;
    const owns=c=>c.canvas.matches('canvas.atlas-flat-preview');
    p.clearRect=function(...a){if(owns(this)){probe.draw++;probe.names=[];probe.background=0;probe.position=[];}return clear.apply(this,a);};
    p.fillText=function(t,...a){if(owns(this)&&typeof t==='string'){
      if(t.startsWith('Background '))probe.background++;
      probe.position?.push([t,...a.slice(0,2).map(v=>Math.round(Number(v)*10)/10)]);
      if(/^(Alpha|Beta|Peer)Marker$/.test(t))probe.names.push(t);
    }return label.call(this,t,...a);};
    const raf=window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame=(callback)=>raf(t=>{
     const starts=performance.now(), count=probe.draw, phase=probe.phase;
     const value=callback(t);
     if(phase&&probe.draw>count)probe.entries[phase].paint.push({t,ms:performance.now()-starts,names:[...probe.names],background:probe.background,phaseTimes:window.atlasFrameTrace.last??null,positions:probe.position});
     return value;
    });
    let prev;
    const tick=t=>{const q=probe.phase;if(q&&prev!==undefined)probe.entries[q].gaps.push(t-prev);prev=t;raf(tick);};
    raf(tick);
   });
   const page=await ctx.newPage(), cdp=await ctx.newCDPSession(page);
   await cdp.send('Emulation.setCPUThrottlingRate',{rate:throttle});
   await page.goto(base+'?mode=infrastructure&language=en&relief=0&trackCounts=0&detail=0#10.3/'+center[1]+'/'+center[0],{waitUntil:'domcontentloaded',timeout:30000});
   await page.waitForFunction(()=>probe.names.includes('AlphaMarker')&&probe.background>0,{},{timeout:20000});
   assert.ok(served);
   const heap=async()=>{await cdp.send('HeapProfiler.collectGarbage');return await cdp.send('Runtime.getHeapUsage');};
   const pan=async(phase)=>{
    const previous=await page.evaluate(()=>probe.draw);
    await page.evaluate(phase=>{probe.entries[phase]={paint:[],gaps:[]};probe.phase=phase;},phase);
    const mid=[Math.round(width*.48),Math.round(height*.58)], max=[mid[0]+(mobile?24:38),mid[1]];
    for(let j=0;j<2;j++){
      await page.mouse.move(...mid);await page.mouse.down();
      await page.mouse.move(...max,{steps:9});
      await page.mouse.move(...mid,{steps:9});await page.mouse.up();
    }
    await page.waitForFunction(n=>probe.draw>n+8,previous,{timeout:10000});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    return await page.evaluate(phase=>{probe.phase=null;return probe.entries[phase];},phase);
   };
   const pre=await pan('pre'), before=await heap();
   await page.getByRole('button',{name:/^More detail:/}).click();
   for(let j=0;j<240&&held.size<2;j++)await sleep(30);
   assert.equal(held.size,2,'Both target tiles must be pending at each form factor');
   await page.waitForFunction(()=>/tile detail: high/.test(document.querySelector('.map-readout')?.textContent),{},{timeout:18000});
   await sleep(400);
   const pending=await pan('pending'), waiting=await heap();
   const settledPaint=await page.evaluate(()=>({pixel:document.querySelector('canvas.atlas-flat-preview').toDataURL(),
     names:[...probe.names],positions:probe.position,background:probe.background,hash:location.hash}));
   const visual={...settledPaint,pixel:createHash('sha256').update(settledPaint.pixel).digest('hex')};
   assert.equal(delivered.size,0,'Pending sample must not overlap either controlled reply');
   unblock();
   await page.waitForFunction(()=>probe.names.includes('BetaMarker')&&probe.background>0,{},{timeout:20000});
   assert.equal(delivered.size,2);
   const post=await pan('settled'), after=await heap();
   assert.ok([pre,pending,post].every(v=>v.paint.length>=8&&v.gaps.length>=8));
   runs.push({i,pre,pending,post,visual,heap:{before,waiting,after},held:[...held],delivered:[...delivered]});
  }finally{unblock();await ctx.close();}
 }
 console.log(JSON.stringify({sha,throttle,width,height,version:browser.version(),runs}));
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
