const {webkit}=require(process.argv[3]);
const assert=require('node:assert/strict'), http=require('node:http'), fs=require('node:fs');
const delay=(ms)=>new Promise(r=>setTimeout(r,ms));
const stock=fs.readFileSync(process.argv[2],'utf8');
const carrySrc=fs.readFileSync(process.argv[4],'utf8'); const probe=carrySrc;
const modeConf={
 'flat-fractional':{type:'mercator',zoom:16.35,pitch:0,bearing:0,tolerance:.005},
 'pitch-bearing':{type:'mercator',zoom:16.35,pitch:55,bearing:35,tolerance:.005},
 'globe-close':{type:'globe',zoom:16.35,pitch:45,bearing:-33,tolerance:.005},
 'globe-visible':{type:'globe',zoom:2.1,pitch:0,bearing:0,tolerance:.005}
};
const html=`<!doctype html><style>body{margin:0} #map{width:390px;height:480px;touch-action:none} canvas{touch-action:none}</style><div id="map"></div><script src="/bundle/ARM"></script><script>
const c=CONFIG;window.anchor=[0,35.68];window.map=new maplibregl.Map({container:'map',center:anchor,zoom:c.zoom,pitch:c.pitch,bearing:c.bearing,canvasContextAttributes:{preserveDrawingBuffer:true},renderWorldCopies:false,attributionControl:false,
 style:{version:8,projection:{type:c.type},sources:{r:{type:'geojson',data:{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[[-10,35.68],[-5,35.68],[0,35.68],[5,35.68],[10,35.68]]}}}},layers:[{id:'rail',type:'line',source:'r',paint:{'line-color':'red','line-width':5}}]}});
window.ready=false;map.once('idle',()=>window.ready=true);
</script>`;
const server=http.createServer((q,s)=>{const u=new URL(q.url,'http://127.0.0.1');const arm=u.pathname.split('/').at(-1);
 if(u.pathname.startsWith('/bundle/')){s.setHeader('content-type','text/javascript');return s.end(({stock,probe,carry:carrySrc,plain:probe})[arm]);}
 const cfg=modeConf[u.searchParams.get('mode')];if(!cfg||!['stock','probe','carry','plain'].includes(arm)){s.statusCode=404;return s.end();}
 s.setHeader('content-type','text/html');s.end(html.replace('ARM',arm).replace('CONFIG',JSON.stringify(cfg)));
});
const crypto=require('node:crypto');assert.equal(crypto.createHash('sha256').update(carrySrc).digest('hex'),'3b84f89a64435154945a11d90ec4b227fd86f4aeec6be5fa49749e41b32ec186');assert.equal(crypto.createHash('sha256').update(stock).digest('hex'),'eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8');
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await webkit.launch({executablePath:process.env.WEBKIT,headless:true,timeout:15000});
 const rows=[];
 try{
 for(const mode of Object.keys(modeConf).filter(mode=>!process.env.MODE||mode===process.env.MODE))for(const arm of ['stock','carry','plain'].filter(arm=>!process.env.ARM||arm===process.env.ARM)){
  const cx=await browser.newContext({viewport:{width:390,height:480},hasTouch:true}); const p=await cx.newPage(); const errors=[];p.on('pageerror',e=>errors.push(e.message));
  try {
   await p.goto(origin+'/'+arm+'?mode='+mode);
   await p.waitForFunction(()=>window.ready,undefined,{timeout:17000});
   const snap=()=>p.evaluate(()=>{const a=map.project(anchor),cc=map.getCenter(),can=map.getCanvas(),gl=can.getContext('webgl2'),sx=can.width/can.clientWidth,sy=can.height/can.clientHeight; let paint=0; const pix=new Uint8Array(4); for(let j=-3;j<=3;j++)for(let i=-3;i<=3;i++){gl.readPixels(Math.round(a.x*sx)+i,can.height-1-Math.round(a.y*sy)+j,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pix);if(pix[0]>120&&pix[0]>2*pix[1]&&pix[0]>2*pix[2]&&pix[3]>80)paint++;}return {paint,x:a.x,y:a.y,lng:cc.lng,lat:cc.lat,zoom:map.getZoom(),pitch:map.getPitch(),bearing:map.getBearing(),projection:map.getProjection()?.type,rail:map.queryRenderedFeatures({layers:['rail']}).length};});
   const send=async(type,x,y)=>{await p.evaluate(({type,x,y})=>{const target=map.getCanvas(),init={identifier:1,target,clientX:x,clientY:y,pageX:x,pageY:y,screenX:x,screenY:y}; let touch=init;
   try{touch=new Touch(init)}catch{if(typeof document.createTouch==='function')try{touch=document.createTouch(window,target,1,x,y,x,y,x,y)}catch{}}
   const live=type==='touchend'?[]:[touch];
   const props={touches:live,targetTouches:live,changedTouches:[touch]};
   const e = new Event(type,{bubbles:true,cancelable:true});for(const [key,value] of Object.entries(props))Object.defineProperty(e,key,{value});
   target.dispatchEvent(e);},{type,x,y});await delay(120)};
   const before=await snap();
   assert.equal(before.projection,modeConf[mode].type);
   if(mode!=="globe-visible")assert.ok(before.rail>0);
   await send('touchstart',190,240);
   if(arm!=='plain'){await send('touchmove',191,241);await send('touchmove',192,242);}
   const below=await snap();
   await send('touchmove',215,265);const outward=await snap();
   await send('touchmove',190,240);await delay(350);
   const returned=await snap();await send('touchend',190,240);await delay(350);
   const after=await snap();const δ=(u,v)=>[+(u.x-v.x).toFixed(6),+(u.y-v.y).toFixed(6)];
   const row={mode,arm,before,below:δ(below,before),outward:δ(outward,before),returned:δ(returned,before),after:δ(after,before),afterRail:after.rail,settledZoom:after.zoom,settledBearing:after.bearing,settledPitch:after.pitch,paintedPixels:[before.paint,outward.paint,returned.paint,after.paint]};
   assert.deepEqual(errors,[]);if(mode!=="globe-visible")assert.ok(after.rail>0); assert.ok(before.paint>0&&outward.paint>0&&after.paint>0,JSON.stringify(row));assert.ok(Math.hypot(...row.outward)>10);for(const a of (mode==='globe-visible'?[below]:[below,after])){assert.ok(Math.abs(a.zoom-before.zoom)<.002);assert.equal(a.bearing,before.bearing);assert.equal(a.pitch,before.pitch);}
   rows.push(row);console.error(JSON.stringify(row));
  }finally{await cx.close();}
 }
 for(const mode of Object.keys(modeConf)){
   const [old,fixed,clean]=rows.filter(x=>x.mode===mode);
   const norm=v=>Math.hypot(...v);
   assert.ok(norm(old.returned)>=1,mode+' must reproduce');
   if(mode==='globe-visible'){
     // Wide-globe projection has a baseline residual even with one direct
     // forward delta and one reverse delta: compare against that control.
     assert.ok(norm(clean.after)<2 && norm(clean.after)>1,mode+' expected wide-globe projection residual');
     for(const phase of ['returned','after']) assert.ok(norm([fixed[phase][0]-clean[phase][0],fixed[phase][1]-clean[phase][1]])<.005,mode+' must match no-prefix return');
     assert.equal(fixed.settledZoom,clean.settledZoom);
   }else{
     assert.ok(norm(fixed.returned)<.005,mode+' must return after reverse input');
     assert.ok(norm(fixed.after)<.005,mode+' must remain returned after touchend');
   }
   assert.ok(norm([fixed.outward[0]-clean.outward[0],fixed.outward[1]-clean.outward[1]])<1,mode+' prefixed/no-prefix outward parity');
 }
 console.log(JSON.stringify({browser:browser.version(),rows},null,2));
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
