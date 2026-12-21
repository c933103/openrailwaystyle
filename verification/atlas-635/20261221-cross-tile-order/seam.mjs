import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {createPreviewServer} from './serve.mjs';

const center=[12.65625,55.6761];
const point=(dx,dy)=>[center[0]+dx,center[1]+dy];
const feature=(type,coordinates,properties)=>({type:'Feature',geometry:{type,coordinates},properties});
const tiles=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:18,extent:4096,buffer:64});
const station=(id,name,where)=>feature('Point',where,{
  osm_id:id,osm_type:'node',feature:'station',railway:'station',state:'present',station:'train',station_size:'large',name
});
const alpha=[12.63625,55.6811], beta=[12.67625,55.6811], peer=point(.07,-.045);
const oldTiles=tiles([station(542,'AlphaMarker',alpha),station(543,'PeerMarker',peer)]);
const newTiles=tiles([station(542,'BetaMarker',beta),station(543,'PeerMarker',peer)]);
const deletedTiles=tiles([station(543,'PeerMarker',peer)]);
const key='standard_railway_text_stations';
const fineKey=([lon,lat])=>{
  const n=2**11, x=Math.floor((lon+180)/360*n);
  const y=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
  return '11/'+x+'/'+y;
};
const alphaKey=fineKey(alpha), betaKey=fineKey(beta), peerKey=fineKey(peer);
assert.deepEqual([alphaKey,betaKey],['11/1095/640','11/1096/640']);
assert.ok(![alphaKey,betaKey].includes(peerKey));
const rawBundle=await readFile('styles/vendor/flat-browser.js');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const server=createPreviewServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
let browser;
try {
  browser=process.env.ATLAS_FIXTURE_ENGINE==='firefox'
    ? await launchBrowser({engine:'firefox',executablePath:process.env.FIREFOX_EXECUTABLE,firefoxUserPrefs:{'webgl.disabled':true}})
    : await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
  const results=[];
  const firstResponses={};
  for(const scenario of ['origin-first','destination-first','delete']){
    const firstKey=scenario==='destination-first'?betaKey:alphaKey;
    const ctx=await browser.newContext({viewport:{width:1024,height:720},deviceScaleFactor:1,reducedMotion:'reduce'});
    let held=0,release,releaseFirst;
    const gate=new Promise(resolve=>{release=resolve;});
    const firstGate=new Promise(resolve=>{releaseFirst=resolve;});
    const pendingTiles=[], delivered=[];
    try {
      await installEmptyMapProviders(ctx,base);
      let bundleServed=0;
      await ctx.route(u=>u.href.startsWith(base)&&u.pathname.endsWith('/vendor/flat-browser.js'),
        route=>{bundleServed++;return route.fulfill({contentType:'text/javascript',body:rawBundle});});
      await ctx.route('https://openrailwaymap.app/**',async route=>{
        const path=new URL(route.request().url()).pathname;
        const m=path.match(/\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/);
        const stationRequest=m&&path.split('/')[1].split(',').includes(key);
        const higher=stationRequest&&Number(m[1])===11;
        const tileKey=m?[m[1],m[2],m[3]].join('/'):'none';
        if(higher&&(tileKey===alphaKey||tileKey===betaKey)){
          held++;pendingTiles.push(tileKey);
          await (tileKey===firstKey ? firstGate : gate);
          delivered.push(m[1]+'/'+m[2]+'/'+m[3]);
        }
        const index=higher?(scenario==='delete'?deletedTiles:newTiles):oldTiles;
        const answer=ormVectorFixture(path,{[key]:index},undefined,{emptyLayers:true});
        if(higher && tileKey===firstKey) {
          assert.ok(answer?.body); assert.equal(answer.status??200,200);
          firstResponses[scenario]=hash(answer.body);
        }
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
      const names=v=>v.names.map(row=>row[0]).sort();
      const firstNames=scenario==='destination-first'?['BetaMarker','PeerMarker']:['PeerMarker'];
      const finalNames=scenario==='delete'?['PeerMarker']:['BetaMarker','PeerMarker'];
      const check=(v,n)=>{
        assert.deepEqual(names(v),n);
        assert.equal(v.markers,n.length);
        assert.ok(v.markerInk.every(ink=>ink>0));
      };
      const waitNames=(n,previousDraw)=>page.waitForFunction(({n,previousDraw})=>
        witness.draws>previousDraw&&JSON.stringify(witness.names.map(r=>r[0]).sort())===JSON.stringify(n),
        {n,previousDraw},{timeout:12000});
      check(before,['AlphaMarker','PeerMarker']);
      check(pending,['AlphaMarker','PeerMarker']);
      const alphaOld=before.markerCentres.findIndex(([x])=>x===Math.min(...before.markerCentres.map(z=>z[0])));
      releaseFirst();
      await waitNames(firstNames,pending.draws);
      const partial=await read(before.markerCentres);
      assert.deepEqual(delivered,[firstKey]);
      check(partial,firstNames);
      assert.equal(partial.fixedInk[alphaOld],0);
      release();
      await waitNames(finalNames,partial.draws);
      const after=await read(before.markerCentres);
      check(after,finalNames);
      assert.equal(after.fixedInk[alphaOld],0);
      assert.deepEqual([...delivered].sort(),[alphaKey,betaKey]);
      if(scenario!=='delete'){
        assert.ok(Math.min(...after.markerCentres.map(c=>c[0]))-before.markerCentres[alphaOld][0]>20);
      }
      assert.ok(bundleServed>0);
      results.push({scenario,alphaKey,betaKey,peerKey,before,pending,partial,after,delivered});
    } finally {releaseFirst();release();await ctx.close();}
  }
  assert.equal(firstResponses["origin-first"],firstResponses.delete);
  console.log(JSON.stringify({firstResponses,version:browser.version(),engine:browser.browserType().name(),bundleSha256:hash(rawBundle),results},null,2));
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
}

