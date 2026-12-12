import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {serveAtlasAppFixture} from './atlas-app-browser-fixture.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const stock=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js','utf8');
const reset='this._touches={},this._sum=new t.P(0,0)';
const gate='this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}';
const edit=(s,a,b)=>{assert.equal(s.split(a).length,2,a);return s.replace(a,b);};
const any=edit(edit(stock,reset,reset+',this._atlasTouchPanMoved=false'),gate,'this._sum._add(l),!this._atlasTouchPanMoved&&this._sum.mag()<this._clickTolerance?void 0:(this._atlasTouchPanMoved=true,{around:r.div(n),panDelta:l})');
const solo=edit(edit(edit(stock,reset,reset+',this._atlasTouchPanMoved=false,this._atlasTouchPanHadMultiple=false'),'_calculateTransform(e,i,o){o.length>0&&(this._active=!0);const a=pr(o,i)','_calculateTransform(e,i,o){o.length>1&&(this._atlasTouchPanHadMultiple=true);o.length>0&&(this._active=!0);const a=pr(o,i)'),gate,'this._sum._add(l),(!this._atlasTouchPanMoved||this._atlasTouchPanHadMultiple)&&this._sum.mag()<this._clickTolerance?void 0:(this._atlasTouchPanMoved=true,{around:r.div(n),panDelta:l})');
const bundles={stock,unqualified:any,singleStream:solo};
const server=await serveAtlasAppFixture(), origin=server.origin+'/';
const browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
const configs=[
 {name:'globe-east',zoom:4.2,center:[20,20],projection:'globe',distance:80,yaw:0,shift:122},
 {name:'globe-west',zoom:4.2,center:[20,20],projection:'globe',distance:80,yaw:0,shift:-122},
 {name:'globe-diagonal-tilted',zoom:4.6,center:[26,52],projection:'globe',distance:18,yaw:78,shift:29,shiftY:-13,bearing:27,pitch:20},
 {name:'globe-low',zoom:2.2,center:[163,8],projection:'globe',distance:60,yaw:0,shift:100,shiftY:45},
 {name:'flat-pinch',zoom:16.2,center:[20,20],projection:'mercator',distance:80,yaw:0,shift:122},
 {name:'flat-one',zoom:16.2,center:[20,20],projection:'mercator',distance:0,yaw:0,shift:122,contacts:1},
 {name:'globe-one',zoom:4.2,center:[20,20],projection:'globe',distance:0,yaw:0,shift:122,contacts:1},
];
const modes=Object.keys(bundles).filter(mode=>!process.env.MODES||process.env.MODES.split(',').includes(mode));
try{
 console.log(JSON.stringify({browser:browser.version(),bundleHashes:Object.fromEntries(Object.entries(bundles).map(([k,s])=>[k,hash(s)]))}));
 for(const config of configs.filter(x=>!process.env.FILTER||x.name===process.env.FILTER||x.name.startsWith(process.env.FILTER+'-')))for(const mode of modes){
  const version='10';
  const context=await browser.newContext({viewport:{width:492,height:880},hasTouch:true,deviceScaleFactor:1,reducedMotion:'reduce'});
  try {
   await installEmptyMapProviders(context,origin);
   let vendorRequests=0;
   await context.route('**/vendor/maplibre-gl-5.24.0-atlas.10.js*',route=>{
    vendorRequests++;return route.fulfill({status:200,contentType:'text/javascript',body:bundles[mode]});
   });
   const page=await context.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(()=>{
    window.witness=[];
    for(const k of ['start','move','end','cancel'])addEventListener('touch'+k,e=>{
      if(e.isTrusted&&e.target?.closest('#map'))window.witness.push([k,e.touches.length]);
    },{capture:true,passive:true});
   });
   await page.goto(origin+'?background=plain&mode=infrastructure&relief=0&trackCounts=0&detail=0&stations=0&names=0&transport=0&destinations=0&constraints=0#'+config.zoom+'/'+config.center[1]+'/'+config.center[0]);
   await page.locator('canvas.maplibregl-canvas').waitFor();
   await page.evaluate(async cfg=>{
     const {map}=await import(document.querySelector('script[type="module"]').src);
     window.motionMap=map;
     if(map.getProjection().type!==cfg.projection)map.setProjection({type:cfg.projection});
     if(cfg.bearing||cfg.pitch)map.jumpTo({bearing:cfg.bearing||0,pitch:cfg.pitch||0});
   },config);
   await page.waitForFunction(()=>window.motionMap.isStyleLoaded()&&!window.motionMap.isMoving());
   await page.evaluate(mode=>{
     const m=window.motionMap,h=m._handlers??m.handlers;
     const orig=h._handleMapControls.bind(h);
     window.motionTrace=[];
     h._handleMapControls=o=>{
       const d=o.deltasForHelper,tr=o.tr,c=m.cameraHelper,p=d.panDelta;
       const observing=c.useGlobeControls && d.zoomDelta && p && (p.x || p.y) && !o.terrain && !d.bearingDelta && !d.pitchDelta && !d.rollDelta;
       if(!observing) return orig(o);
       const prev=d.around.sub(p),valid=tr.isPointOnMapSurface(prev)&&tr.isPointOnMapSurface(d.around);
       const anchor=valid?tr.screenPointToLocation(prev):null;
       const pre={x:d.around.x,y:d.around.y,dx:p.x,dy:p.y,dz:d.zoomDelta,zoom:tr.zoom,valid};
       if(!anchor || mode in {stock:1,unqualified:1,singleStream:1})orig(o);
       else if(mode==='pan-first'){
         c.handleMapControlsPan(d,tr,o.preZoomAroundLoc);
         c.handleMapControlsRollPitchBearingZoom(d,tr);
       }else if(mode==='previous-pivot'){
         c.handleMapControlsRollPitchBearingZoom({...d,around:prev},tr);
         c.handleMapControlsPan(d,tr,o.preZoomAroundLoc);
       }else if(mode==='split'){
         const dz=d.zoomDelta/2;
         c.handleMapControlsRollPitchBearingZoom({...d,around:prev,zoomDelta:dz},tr);
         c.handleMapControlsPan(d,tr,o.preZoomAroundLoc);
         c.handleMapControlsRollPitchBearingZoom({...d,zoomDelta:dz},tr);
       }else if(mode==='exact-anchor'){
         tr.setZoom(tr.zoom+d.zoomDelta);
         tr.setLocationAtPoint(anchor,d.around);
       }
       const proj=anchor&&tr.locationToScreenPoint(anchor);
       window.motionTrace.push({...pre,residual:proj?Math.hypot(proj.x-pre.x,proj.y-pre.y):null});
     };
   },mode);
   const cdp=await context.newCDPSession(page);
   const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const snapshot=()=>page.evaluate(()=>{const m=window.motionMap;return {center:m.getCenter().toArray(),zoom:m.getZoom(),bearing:m.getBearing(),pitch:m.getPitch(),projection:m.getProjection().type};});
   const xy=t=>{
     const angle=t*config.yaw*Math.PI/180, r=(76+t*config.distance)/2, x=232+t*config.shift;
     return (config.contacts===1?[0]:[-1,1]).map((sign,i)=>({x:Math.round(x+sign*r*Math.cos(angle)),
       y:Math.round(443+t*(config.shiftY||0)+sign*r*Math.sin(angle)),id:i+1,radiusX:6,radiusY:6,force:1}));
   };
   const hit=await page.evaluate(points=>points.every(({x,y})=>document.elementFromPoint(x,y)?.matches('canvas.maplibregl-canvas')),[...xy(0),...xy(1)]);
   assert.ok(hit,'both endpoints remain on the map');
   const emit=(type,t)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:t==null?[]:xy(t)});
   const step=async(a,b)=>{
     for(let i=1;i<=12;i++){await emit('touchMove',a+(b-a)*i/12);await frame();}
   };
   const prior=await snapshot();assert.equal(prior.projection,config.projection);assert.equal(vendorRequests,1);
   await emit('touchStart',0);await step(0,1);await frame();const away=await snapshot();
   await step(1,0);await frame();const returnedInContact=await snapshot();
   await new Promise(r=>setTimeout(r,180));await emit('touchEnd');
   await page.waitForFunction(()=>!window.motionMap.isMoving());await frame();const back=await snapshot();
   const returnedPixel=await page.evaluate(center=>{const map=window.motionMap,p=map.project(center),q=map.project(map.getCenter());return [p.x-q.x,p.y-q.y];},prior.center);
   const witness=await page.evaluate(()=>window.witness);
   assert.ok(witness.some(([k,n])=>k==='start'&&n===(config.contacts??2))&&witness.filter(([k,n])=>k==='move'&&n===(config.contacts??2)).length>=20);
   assert.ok(!witness.some(([k])=>k==='cancel'));assert.deepEqual(errors,[]);
   if(config.distance)assert.ok(away.zoom-prior.zoom>(config.yaw?0.15:0.45),JSON.stringify({config,prior,away}));
   if(config.yaw)assert.ok(Math.abs(away.bearing-prior.bearing)>4,JSON.stringify({config,prior,away}));
   console.log(JSON.stringify({config,version,mode,prior,away,returnedInContact,back,returnedPixel,trace:await page.evaluate(()=>window.motionTrace),witnessMoves:witness.filter(([k])=>k==='move').length}));
  }finally{await context.close();}
 }
}finally{await browser.close();await server.close();}
