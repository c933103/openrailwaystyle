import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {createPreviewServer} from './serve.mjs';

const center=[12.5683,55.6761];
const point=(dx,dy)=>[center[0]+dx,center[1]+dy];
const feature=(type,coordinates,properties)=>({type:'Feature',geometry:{type,coordinates},properties});
const tiles=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:18,extent:4096,buffer:64});
const station=(id,name,where)=>feature('Point',where,{
  osm_id:id,osm_type:'node',feature:'station',railway:'station',state:'present',station:'train',station_size:'large',name
});
const dense=Array.from({length:768},(_,i)=>station(7000+i,'Background '+i,
  point(-.17+(i%48)*.0068,.064+Math.floor(i/48)*.0016)));
const oldTiles=tiles([...dense,station(542,'AlphaMarker',point(-.03,.005)),station(543,'PeerMarker',point(.19,-.1))]);
const newTiles=tiles([...dense,station(542,'BetaMarker',point(-.015,.005)),station(543,'PeerMarker',point(.19,-.1))]);
const empty=tiles([]);
const key='standard_railway_text_stations';
const fineKey=([lon,lat])=>{
  const n=2**11, x=Math.floor((lon+180)/360*n);
  const y=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
  return '11/'+x+'/'+y;
};
const alphaKey=fineKey(point(-.03,.005)),peerKey=fineKey(point(.19,-.1));
assert.notEqual(alphaKey,peerKey);
assert.equal(fineKey(point(-.015,.005)),alphaKey,'the moved replacement stays in its controlled tile');
const prototype=process.env.ATLAS_USE_STATION_CARRY==='1';
const original=await readFile('styles/flat-mount.mjs','utf8');
const injection=prototype?await readFile('scripts/station-inflight-carry.prototype.mjs','utf8'):'';
function injectMountedCarry(source){
  const anchor=[
    "const loader = createFlatSourceLoader({protocols}), metadata = new Map();",
    "    for(const id of tiles.errors.keys()) errors.add(id);",
    "    const rendered=draw(context,camera,tiles.frame,{",
  ];
  for(const x of anchor)assert.equal(source.split(x).length,2);
  return "import {osmObject} from './map-model.mjs';\n"+injection+"\n"+source
    .replace(anchor[0],anchor[0]+"\n  const stationCarry=createStationInFlightCarry();")
    .replace(anchor[1],anchor[1]+`
    const carried=stationCarry({plan:plans.get('stations'),tiles:tiles.frame.get('stations')??[],
      coverage:sourceFrame.get('stations')?.state,errors:tiles.errors.get('stations')??[]});
    const paintFrame=new Map(tiles.frame);
    if(paintFrame.has('stations'))paintFrame.set('stations',carried);
    visibleFrame=paintFrame;`)
    .replace(anchor[2],"    const rendered=draw(context,camera,paintFrame,{");
}
const bundleOptions={entryPoints:['styles/flat-browser.mjs'],outfile:'styles/vendor/flat-browser.js',
  bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof',write:false};
const rawBundle=await readFile('styles/vendor/flat-browser.js');
const rebuild=(await build(bundleOptions)).outputFiles[0].contents;
assert.deepEqual(Buffer.from(rebuild),rawBundle,'baseline must be exact normal package bytes');
const candidate=prototype && Buffer.from((await build({...bundleOptions,plugins:[{
  name:'fixture-mount-only',
  setup(api){api.onLoad({filter:/[/\\]flat-mount\.mjs$/},()=>({contents:injectMountedCarry(original),loader:'js'}));},
}]})).outputFiles[0].contents);
if(prototype)assert.notDeepEqual(candidate,rawBundle,'test must actually load prototype bundle');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const server=createPreviewServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
let browser;
try {
  browser=process.env.ATLAS_FIXTURE_ENGINE==='firefox'
    ? await launchBrowser({engine:'firefox',firefoxUserPrefs:{'webgl.disabled':true}})
    : await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
  const results=[];
  for(const scenario of ['replaced']){
    const ctx=await browser.newContext({viewport:{width:1024,height:720},deviceScaleFactor:1,reducedMotion:'reduce'});
    let held=0,release,releaseFirst;
    const gate=new Promise(resolve=>{release=resolve;});
    const firstGate=new Promise(resolve=>{releaseFirst=resolve;});
    const pendingTiles=[], delivered=[];
    try {
      await installEmptyMapProviders(ctx,base);
      let bundleServed=0;
      await ctx.route(u=>u.href.startsWith(base)&&u.pathname.endsWith('/vendor/flat-browser.js'),
        route=>{bundleServed++;return route.fulfill({contentType:'text/javascript',body:candidate||rawBundle});});
      await ctx.route('https://openrailwaymap.app/**',async route=>{
        const path=new URL(route.request().url()).pathname;
        const m=path.match(/\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/);
        const stationRequest=m&&path.split('/')[1].split(',').includes(key);
        const higher=stationRequest&&Number(m[1])===11;
        const tileKey=m?[m[1],m[2],m[3]].join('/'):'none';
        if(higher&&(tileKey===alphaKey||tileKey===peerKey)){
          held++;pendingTiles.push(tileKey);
          await (scenario==='replaced'&&tileKey===alphaKey ? firstGate : gate);
          delivered.push(m[1]+'/'+m[2]+'/'+m[3]);
          if(scenario==='failed') return route.fulfill({status:503,headers:{'retry-after':'30'},body:''});
        }
        const index=higher?(scenario==='empty'?empty:newTiles):oldTiles;
        const answer=ormVectorFixture(path,{[key]:index},undefined,{emptyLayers:true});
        await route.fulfill(answer??{status:404,body:''});
      });
      await ctx.addInitScript(()=>{
        localStorage.setItem('atlas_disable_webgl','1');
        const wanted=/^(Alpha|Beta|Peer)Marker$/;
        const proto=CanvasRenderingContext2D.prototype, owns=c=>c.canvas.matches('canvas.atlas-flat-preview');
        window.witness={draws:0,names:[],markers:0,history:[],background:0};
        const {clearRect,fillText,stroke,arc,beginPath}=proto;
        const paths=new WeakMap();
        proto.beginPath=function(...args){if(owns(this))paths.set(this,[]);return beginPath.apply(this,args);};
        proto.arc=function(x,y,r,...args){if(owns(this))paths.get(this)?.push([x,y,r]);return arc.call(this,x,y,r,...args);};
        proto.stroke=function(...args){
          if(owns(this)&&String(this.strokeStyle).toLowerCase()==='#657571')
            for(const [x,y,r] of paths.get(this)??[])
              if(x>=0&&y>=175&&x<this.canvas.width&&y<this.canvas.height&&
                !witness.centres.some(([a,b])=>Math.hypot(x-a,y-b)<=2)){
                witness.centres.push([Math.round(x),Math.round(y),r]);witness.markers++;
              }
          return stroke.apply(this,args);
        };
        proto.clearRect=function(...args){
          if(owns(this)){
            witness.history.push({draw:witness.draws,names:witness.names.map(a=>[...a])});
            if(witness.history.length>100)witness.history.shift();
            ++witness.draws;witness.names=[];witness.markers=0;witness.centres=[];witness.background=0;
          }
          return clearRect.apply(this,args);
        };
        proto.fillText=function(label,x,y,...args){
          const v=fillText.call(this,label,x,y,...args);
          if(owns(this)&&String(label).startsWith('Background '))witness.background++;
          if(owns(this)&&wanted.test(label))witness.names.push([label,Math.round(x),Math.round(y)]);
          return v;
        };
      });
      const page=await ctx.newPage();
      await page.goto(base+'?mode=infrastructure&language=en&relief=0&trackCounts=0&detail=0#10.3/'+center[1]+'/'+center[0],
        {waitUntil:'domcontentloaded',timeout:20000});
      await page.waitForFunction(()=>witness.names.some(x=>x[0]==='AlphaMarker')&&witness.names.some(x=>x[0]==='PeerMarker'),{},{timeout:12000});
      const read=(fixed=[])=>page.evaluate(fixed=>{
        const c=document.querySelector('canvas.atlas-flat-preview'), ctx=c.getContext('2d');
        const countInk=([x,y])=>{
          const a=ctx.getImageData(x-4,y-4,9,9).data;
          let ink=0;
          for(let i=0;i<a.length;i+=4){
            const [r,g,b,opacity]=a.subarray(i,i+4);
            if(opacity>=120&&r<213&&g<218&&b<216&&g>=r+2&&Math.abs(b-g)<=12)ink++;
          }
          return ink;
        };
        return {draws:witness.draws,names:witness.names,markers:witness.markers,background:witness.background,
          markerInk:witness.centres.map(countInk),fixedInk:fixed.map(countInk),markerCentres:witness.centres,
          coverage:document.querySelector('.map-readout')?.textContent};
      },fixed);
      await page.waitForLoadState('networkidle',{timeout:10000});
      const before=await read();
      const detail=page.getByRole('button',{name:/^More detail:/});
      await detail.click();
      await page.waitForFunction(n=>witness.draws>n,before.draws,{timeout:12000});
      for(let i=0;held<2&&i<180;i++) await new Promise(r=>setTimeout(r,20));
      assert.ok(held>=2,'controlled z11 demand must include both station tiles');
      const pending=await read(before.markerCentres);
      assert.match(pending.coverage,/zoom 10\.3 · tile detail: high$/);
      assert.equal(delivered.length,0);
      const framePosition=()=>page.evaluate(()=>document.querySelector('.map-readout')?.textContent);
      const beforePan=await framePosition();
      const panFrom=[600,420],panTo=[657,420];
      async function drag(from,to){
        const was=await page.evaluate(()=>witness.draws);
        await page.mouse.move(...from);await page.mouse.down();
        await page.mouse.move(...to,{steps:7});await page.mouse.up();
        await page.waitForFunction(n=>witness.draws>n,was,{timeout:10000});
      }
      await drag(panFrom,panTo);
      const panned=await read();
      assert.notEqual(panned.coverage,beforePan,'native drag must change ground coordinates');
      assert.equal(delivered.length,0,'panned frame must still have both controlled tiles pending');
      assert.equal(panned.markers,prototype?2:0);
      if(prototype)assert.ok(Math.abs(panned.markerCentres[0][0]-before.markerCentres[0][0])>20,
        'retained markers must reproject with the camera, not just remain burned into a frame');
      await drag(panTo,panFrom);
      const reversal=await read();
      assert.equal(delivered.length,0);
      assert.equal(reversal.markers,prototype?2:0);
      if(prototype){
        assert.deepEqual(reversal.names.map(row=>row[0]).sort(),['AlphaMarker','PeerMarker']);
        assert.ok(Math.abs(reversal.markerCentres[0][0]-before.markerCentres[0][0])<=4);
        assert.ok(panned.background>0&&reversal.background>0,
          'a true dense mounted paint must retain visible non-target station labels too');
      }
      let partial=null;
      if(scenario==='replaced'){
        releaseFirst();
        await page.waitForFunction(()=>witness.names.some(x=>x[0]==='BetaMarker'),{},{timeout:13000});
        partial=await read(before.markerCentres);
        assert.deepEqual(delivered,[alphaKey]);
      }
      release();
      if(scenario==='replaced')
        await page.waitForFunction(()=>witness.names.some(x=>x[0]==='BetaMarker')&&witness.names.some(x=>x[0]==='PeerMarker'),{},{timeout:13000});
      else
        await page.waitForFunction(n=>witness.draws>n&&witness.names.length===0,pending.draws,{timeout:13000});
      const after=await read(before.markerCentres);
      const afterDelivered=delivered.length;
      await detail.click();
      await page.waitForFunction(()=>/highest tile detail/.test(document.querySelector('[aria-label^="More detail:"]')?.ariaLabel),{},{timeout:10000});
      await detail.click();
      await page.waitForFunction(()=>witness.names.some(x=>x[0]==='AlphaMarker')&&witness.names.some(x=>x[0]==='PeerMarker'),{},{timeout:12000});
      const reverted=await read();
      assert.match(reverted.coverage,/zoom 10\.3$/);
      const names=v=>[...new Set(v.names.map(x=>x[0]))].sort();
      assert.deepEqual(names(before),['AlphaMarker','PeerMarker']);
      assert.deepEqual(names(reverted),names(before));
      assert.ok(afterDelivered,'release arm must deliver actual z11 traffic');
      if(scenario==='replaced') assert.deepEqual(names(after),['BetaMarker','PeerMarker']);
      else assert.deepEqual(names(after),[]);
      assert.ok(bundleServed>0); assert.ok(before.background>=4,'dense paint must lay out background stations');
      assert.equal(before.markers,2);assert.equal(reverted.markers,2);
      assert.equal(after.markers,scenario==='replaced'?2:0);
      for(const view of [before,pending,partial,after,reverted].filter(Boolean)){
        assert.equal(view.markerInk.length,view.markers);
        assert.ok(view.markerInk.every(n=>n>0),'a recorded station rim must leave pixels');
      }
      assert.deepEqual(pending.fixedInk.map(x=>x>0),[prototype,prototype],
        'old rim positions must have ink only when actually retained');
      const alphaOld=before.markerCentres.findIndex(([x])=>x===Math.min(...before.markerCentres.map(z=>z[0])));
      assert.equal(after.fixedInk[alphaOld],0,'old rim must be gone after replacement');
      if(partial){
        assert.deepEqual(names(partial),prototype?['BetaMarker','PeerMarker']:['BetaMarker']);
        assert.equal(partial.markers,prototype?2:1);
        assert.ok(Math.min(...partial.markerCentres.map(c=>c[0]))-Math.min(...before.markerCentres.map(c=>c[0]))>20,
          'new anchor must move the marker rather than freezing the old pixels');
      }
      assert.equal(pending.markers,prototype?2:0);
      results.push({scenario,fixtureBackgroundStations:dense.length,before,pending,panned,reversal,partial,after,reverted,held:pendingTiles.length,afterDelivered,firstEligiblePendingNames:names(pending)});
    } finally {releaseFirst();release();await ctx.close();}
  }
  console.log(JSON.stringify({version:browser.version(),engine:browser.browserType().name(),prototype,bundleSha256:hash(candidate||rawBundle),baselineBundleSha256:hash(rawBundle),results},null,2));
  if(process.env.ATLAS_EXPECT_CONTINUITY==='1')
    for(const row of results)assert.deepEqual(row.firstEligiblePendingNames,['AlphaMarker','PeerMarker'],'same-source loaded labels should survive the pending detail handoff');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
}

