const {firefox}=require(process.argv[3]);
const assert=require('node:assert/strict'), http=require('node:http'), fs=require('node:fs');
const delay=(ms)=>new Promise(r=>setTimeout(r,ms));
const stock=fs.readFileSync(process.argv[2],'utf8');
const marker='_shouldBePrevented(e){return e<(this._map.cooperativeGestures.isEnabled()?2:1)}';
assert.equal(stock.split(marker).length,2);
const pos=stock.indexOf(marker), start=stock.lastIndexOf('class ',pos), end=stock.indexOf('class ',pos);
const handler=stock.slice(start,end);
const orig='this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}',reset='this._active=!1,this._touches={}';
assert.equal(handler.split(orig).length,2);assert.equal(handler.split(reset).length,2);
const probe=stock.slice(0,start)+handler.replace(reset,'this._atlasAcceptedSingle=!1,'+reset).replace(orig,'this._sum._add(l),this._sum.mag()<this._clickTolerance&&!(o.length===1&&n===1&&this._atlasAcceptedSingle)?void 0:(o.length===1&&n===1&&(this._atlasAcceptedSingle=!0),{around:r.div(n),panDelta:l})')+stock.slice(end);
const pureStart='_calculateTransform(e,i,o){o.length>0&&(this._active=!0);';
assert.equal(handler.split(pureStart).length,2);
const carry=handler.replace(reset,'this._atlasAcceptedSingle=!1,this._atlasOnlySingle=!0,'+reset)
 .replace(pureStart,pureStart+'o.length>1&&(this._atlasOnlySingle=!1);')
 .replace(orig,'this._sum._add(l),this._sum.mag()<this._clickTolerance&&!(o.length===1&&n===1&&this._atlasAcceptedSingle)?void 0:(()=>{const f=o.length===1&&n===1;const d=f&&this._atlasOnlySingle&&!this._atlasAcceptedSingle?new t.P(this._sum.x,this._sum.y):l;f&&(this._atlasAcceptedSingle=!0);return {around:r.div(n),panDelta:d}})()');
const carrySrc=stock.slice(0,start)+carry+stock.slice(end);
const markup=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0} #map{width:100vw;height:100vh;position:relative}canvas{position:absolute;left:0;top:0}#map,.maplibregl-canvas{touch-action:none}</style><div id="map"></div><script src="/map.js"></script><script>
window.events=[]; for(const t of ['touchstart','touchmove','touchend','touchcancel'])document.addEventListener(t,e=>events.push([e.type,e.isTrusted,Array.from(e.touches,t=>[t.identifier,t.clientX,t.clientY])]),true);
window.map=new maplibregl.Map({container:'map',clickTolerance:3, cooperativeGestures:COOPERATIVE, zoom:16,center:[139.77,35.68],renderWorldCopies:false,attributionControl:false,style:{version:8,sources:{r:{type:'geojson',data:{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[[139.765,35.68],[139.775,35.68]]}}}},layers:[{id:'bg',type:'background',paint:{'background-color':'#171717'}},{id:'rail',type:'line',source:'r',paint:{'line-color':'#ff2020','line-width':5}}]}});
window.ready=false;map.once('idle',()=>{window.ready=true;});</script>`;
let co=false;
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://127.0.0.1');res.setHeader('Content-Security-Policy',"default-src 'self' blob: data: 'unsafe-inline'; connect-src 'self' blob:; worker-src 'self' blob:");
 const arm=url.searchParams.get('arm');
 if(url.pathname==='/map.js'){res.setHeader('Content-Type','application/javascript');res.end(arm==='carry'?carrySrc:arm==='probe'?probe:stock);}
 else if(['/stock','/probe','/carry'].includes(url.pathname)){const kind=url.pathname.slice(1);res.setHeader('Content-Type','text/html');res.end(markup.replace('COOPERATIVE',String(co)).replace('/map.js','/map.js?arm='+kind));}
 else{res.statusCode=404;res.end();}
});
(async()=>{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const origin='http://127.0.0.1:'+server.address().port; console.error("launch");
const browser=await firefox.launch({executablePath:process.env.FIREFOX_EXECUTABLE,headless:process.env.HEADLESS==='1',timeout:11000,firefoxUserPrefs:{'webgl.force-enabled':true,'webgl.disabled':false}});
console.error("launched",browser.version()); const rows=[];
try{for(const arm of ['stock','probe','carry']) for(const trace of ['pinch','twist','joined-pinch','cancel-tap','cooperative']){
 const cx=await browser.newContext({viewport:null,hasTouch:true});
 try {
 const pg=await cx.newPage(); const errors=[]; pg.on('pageerror',x=>errors.push(x.message));co=trace==='cooperative';
 await pg.goto(origin+'/'+arm,{waitUntil:'domcontentloaded',timeout:10000});console.error('navigated',arm,trace); console.error('webgl2',await pg.evaluate(()=>!!document.createElement('canvas').getContext('webgl2')));await pg.waitForFunction(()=>window.ready,undefined,{timeout:12000});const learn=()=>pg.evaluate(()=>({x:map.project([139.77,35.68]).x,y:map.project([139.77,35.68]).y,bearing:map.getBearing(),pitch:map.getPitch(),rail:map.queryRenderedFeatures(undefined,{layers:['rail']}).length,events:events.slice(),zoom:map.getZoom()}));
 const first=await learn();assert.ok(first.rail>0); const a=x=>({x,y:282,id:1}), b=x=>({x,y:333,id:2}); const send=async(type,...touchPoints)=>{await pg.evaluate(({type,touchPoints})=>{const target=map.getCanvas();const prev=window.testTouches||[], mk=p=>new Touch({identifier:p.id,target,clientX:p.x,clientY:p.y}); const x=touchPoints.map(mk), changed=(type==='touchStart'?touchPoints.filter(p=>!prev.some(q=>q.id===p.id)):type==='touchMove'?touchPoints.filter(p=>!prev.some(q=>q.id===p.id&&q.x===p.x&&q.y===p.y)):prev.filter(p=>!touchPoints.some(q=>q.id===p.id))).map(mk); window.testTouches=touchPoints; target.dispatchEvent(new TouchEvent(type.toLowerCase(),{touches:x,targetTouches:x,changedTouches:changed,bubbles:true,cancelable:true}));},{type,touchPoints});await delay(105)};
 const p=(x,y,id)=>({x,y,id});
 const center=()=>[p(140,300,1),p(240,300,2)];
 const phases=[];
 if(trace==='pinch'||trace==='twist'){
  await send('touchStart',...center());
  for (const k of [1,2,3,4]){
   if(trace==='pinch') await send('touchMove',p(140-9*k,300,1),p(240+9*k,300,2));
   else {const angle=k*0.30,dx=50*Math.cos(angle),dy=50*Math.sin(angle);
    await send('touchMove',p(190-dx,300-dy,1),p(190+dx,300+dy,2));}
  }
  phases.push(await learn()); await send('touchEnd');
 }else if(trace==='joined-pinch'){
  await send('touchStart',p(150,300,1)); await send('touchMove',p(120,300,1)); phases.push(await learn());
  await send('touchStart',p(120,300,1),p(220,300,2));
  await send('touchMove',p(100,300,1),p(240,300,2)); await send('touchMove',p(85,300,1),p(255,300,2));
  await delay(300); phases.push(await learn()); await send('touchEnd',p(85,300,1));
  await send('touchMove',p(79,300,1)); await send('touchMove',p(86,300,1)); await delay(360);
  phases.push(await learn()); await send('touchEnd');
 }else if(trace==='cancel-tap'){
  await send('touchStart',a(190));await send('touchMove',a(165));phases.push(await learn());
  await delay(300); await send('touchCancel');phases.push(await learn());
  await send('touchStart',a(190));await send('touchMove',a(191));await send('touchMove',a(190));phases.push(await learn());await send('touchEnd');
 }else{
  await send('touchStart',a(190));await send('touchMove',a(151));phases.push(await learn());await send('touchMove',a(190));await send('touchEnd');
 }
 await delay(700);const final=await learn();
 assert.ok(final.rail>0&&phases.every(x=>x.rail>0));
 assert.deepEqual(errors,[]);
 if(trace==='pinch')assert.ok(final.zoom-first.zoom>0.5);
 if(trace==='twist')assert.ok(Math.abs(final.bearing-first.bearing)>10,JSON.stringify({first,phases,final}));
 if(trace==='joined-pinch')assert.ok(phases[1].zoom-first.zoom>0.5 && final.events.some(x=>x[2].length===2));
 if(trace==='cancel-tap')assert.ok(Math.abs(phases[0].x-first.x)>20 && Math.abs(phases[2].x-phases[1].x)<0.01 && final.events.some(x=>x[0]==='touchcancel'));
 if(trace==='cooperative')assert.ok(Math.abs(phases[0].x-first.x)<0.01&&Math.abs(final.x-first.x)<0.01);
 const trim=o=>Object.fromEntries(['x','y','zoom','bearing','pitch','rail'].map(k=>[k,Number(o[k].toFixed(5))]));
 const summarize=o=>Object.fromEntries(Object.entries(trim(o)).map(([k,v])=>[k,k==='rail'?v:Number((v-trim(first)[k]).toFixed(5))]));
 console.error("pass",arm,trace,final.zoom-first.zoom,final.bearing-first.bearing); rows.push({arm,trace,phases:phases.map(summarize),final:summarize(final),events:final.events});
 }finally{await cx.close()}
 }
 for(const s of rows.filter(r=>r.arm==='stock'))for(const v of rows.filter(r=>r.arm!=='stock'&&r.trace===s.trace)){assert.deepEqual(v.phases,s.phases,v.arm+' '+v.trace+' phases');assert.deepEqual(v.final,s.final,v.arm+' '+v.trace+' final');assert.deepEqual(v.events,s.events,v.arm+' '+v.trace+' events');}
 console.log(JSON.stringify({browser:browser.version(),rows}));
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
