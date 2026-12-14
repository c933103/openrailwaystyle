import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import geojsonvt from 'geojson-vt';
import Pbf from 'pbf';
import {VectorTile} from '@mapbox/vector-tile';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {createPreviewServer} from './serve.mjs';

const [lon,lat]=[12.5683,55.6761];
const edge=12.65625,y=55.6811;
const loc=[[edge-.014,y],[edge+.014,y],[lon+.19,lat-.1]];
const key='standard_railway_text_stations';
const coords=([x,y])=>[11,Math.floor((x+180)/360*2048),Math.floor((1-Math.asinh(Math.tan(y*Math.PI/180))/Math.PI)*1024)].join('/');
const [left,right,peer]=loc.map(coords);
assert.deepEqual([left,right,peer],['11/1095/640','11/1096/640','11/1096/642']);
const f=(osm_id,name,coordinates)=>({type:'Feature',geometry:{type:'Point',coordinates},properties:{osm_id,name,osm_type:'node',feature:'station',railway:'station',state:'present',station:'train',station_size:'large'}});
const control=f(543,'PeerMarker',loc[2]);
const index=(features)=>geojsonvt({type:'FeatureCollection',features},{maxZoom:18,extent:4096,buffer:64});
const coarse=index([f(542,'AlphaMarker',loc[0]),control]), fine=index([f(542,'BetaMarker',loc[1]),control]), deletion=index([control]);
const raw=await readFile('styles/vendor/flat-browser.js');
const server=createPreviewServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
const engine=process.env.ATLAS_FIXTURE_ENGINE||'chromium';
const browser=await launchBrowser(engine==='firefox'?{engine,firefoxUserPrefs:{'webgl.disabled':true}}:{executablePath:process.env.CHROMIUM_EXECUTABLE});
const models=[
  {name:'empty-first',first:left,second:right,mid:['PeerMarker'],after:['BetaMarker','PeerMarker']},
  {name:'replacement-first',first:right,second:left,mid:['BetaMarker','PeerMarker'],after:['BetaMarker','PeerMarker']},
  {name:'real-deletion',first:left,second:right,deleted:true,mid:['PeerMarker'],after:['PeerMarker']},
];
const results=[];
const expectsCarry=process.env.ATLAS_EXPECT_NO_CARRY!=='1';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
try {
  for(const m of models){
    const ctx=await browser.newContext({viewport:{width:1024,height:720},deviceScaleFactor:1,reducedMotion:'reduce'});
    const gates=new Map([left,right].map(tile=>{
      let release;const wait=new Promise(r=>release=r);
      return [tile,{wait,release,requested:0,sent:0,descriptor:null}];
    }));
    try {
      await installEmptyMapProviders(ctx,base);
      let served=0;
      await ctx.route(u=>u.href.startsWith(base)&&u.pathname.endsWith('/vendor/flat-browser.js'),route=>{served++;return route.fulfill({contentType:'text/javascript',body:raw});});
      await ctx.route('https://openrailwaymap.app/**',async route=>{
        const url=new URL(route.request().url()),path=url.pathname;
        const match=path.match(/\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/);
        const station=match&&path.split('/')[1].split(',').includes(key);
        const z11=station&&Number(match[1])===11;
        const tile=match?.slice(1).join('/');
        const gate=z11?gates.get(tile):null;
        if(gate){
          gate.requested++;
          await gate.wait;
        }
        const answer=ormVectorFixture(path,{[key]:z11?(m.deleted?deletion:fine):coarse},undefined,{emptyLayers:true});
        if(gate){
          assert.ok(answer?.body?.length,'Controlled tile must return a valid PBF, not 404 or empty bytes');
          const layer=new VectorTile(new Pbf(answer.body)).layers[key];
          const ids=Array.from({length:layer?.length??0},(_,i)=>layer.feature(i).properties.osm_id);
          assert.deepEqual(ids,tile===right&&!m.deleted?[542]:[],'Crossing coordinate must be outside the neighboring tile buffer');
          gate.descriptor={status:answer.status??200,stationIds:ids,
            bodySha256:createHash('sha256').update(answer.body).digest('hex'),bytes:answer.body.length};
        }
        await route.fulfill(answer??{status:404,body:''});
        if(gate)gate.sent++;
      });
      await ctx.addInitScript(()=>{
        const w=window.witness={frame:0,marks:[],names:[],history:[]};
        const p=CanvasRenderingContext2D.prototype,owns=c=>c.canvas.matches('canvas.atlas-flat-preview');
        const {clearRect,fillText,stroke,arc,beginPath}=p;
        const arcs=new WeakMap();
        p.beginPath=function(...a){if(owns(this))arcs.set(this,[]);return beginPath.apply(this,a);};
        p.arc=function(x,y,r,...a){if(owns(this))arcs.get(this)?.push([Math.round(x),Math.round(y),r]);return arc.call(this,x,y,r,...a);};
        p.stroke=function(...a){
          if(owns(this)&&String(this.strokeStyle).toLowerCase()==='#657571')
            for(const [x,y,r] of arcs.get(this)??[])
              if(x>=0&&y>=175&&x<this.canvas.width&&y<this.canvas.height&&!w.marks.some(([a,b])=>Math.hypot(x-a,y-b)<=2))w.marks.push([x,y,r]);
          return stroke.apply(this,a);
        };
        p.clearRect=function(...a){
          if(owns(this)){
            w.history.push({frame:w.frame,marks:w.marks,names:w.names});
            if(w.history.length>200)w.history.shift();
            w.frame++;w.marks=[];w.names=[];
          }
          return clearRect.apply(this,a);
        };
        p.fillText=function(label,x,y,...a){
          const v=fillText.call(this,label,x,y,...a);
          if(owns(this)&&/^(Alpha|Beta|Peer)Marker$/.test(label))w.names.push([label,Math.round(x),Math.round(y)]);
          return v;
        };
        localStorage.setItem('atlas_disable_webgl','1');
      });
      const page=await ctx.newPage();
      const snapshot=(anchors=[])=>page.evaluate(anchors=>{
        const c=document.querySelector('canvas.atlas-flat-preview'),ctx=c.getContext('2d');
        const ink=([x,y])=>{
          const a=ctx.getImageData(x-4,y-4,9,9).data;let n=0;
          for(let i=0;i<a.length;i+=4){
            const [r,g,b,opacity]=a.subarray(i,i+4);
            if(opacity>=120&&r<213&&g<218&&b<216&&g>=r+2&&Math.abs(b-g)<=12)n++;
          }
          return n;
        };
        return {frame:witness.frame,names:witness.names,marks:witness.marks,ink:witness.marks.map(ink),anchorInk:anchors.map(ink),
          coverage:document.querySelector('.map-readout')?.textContent};
      },anchors);
      const recorded=async(expected,after=-1)=>page.waitForFunction(({expected,after})=>{
        const got=[...new Set(witness.names.map(x=>x[0]))].sort();
        return witness.frame>after&&witness.marks.length===expected.length&&JSON.stringify(got)===JSON.stringify(expected);
      },{expected,after},{timeout:12000});
      await page.goto(base+'?mode=infrastructure&language=en&relief=0&trackCounts=0&detail=0#10.3/'+lat+'/'+lon,{waitUntil:'domcontentloaded',timeout:20000});
      await recorded(['AlphaMarker','PeerMarker']);
      const before=await snapshot();
      const anchors=before.marks.slice().sort((a,b)=>a[0]-b[0]);
      const detail=page.getByRole('button',{name:/^More detail:/});
      await detail.click();
      for(let i=0;i<180&&[...gates.values()].some(g=>g.requested===0);i++)await sleep(20);
      assert.ok([...gates.values()].every(g=>g.requested>0),'Both canonical z11 neighbor requests must have arrived');
      await recorded(expectsCarry?['AlphaMarker','PeerMarker']:['PeerMarker'],before.frame);
      const pending=await snapshot(anchors);
      assert.match(pending.coverage,/zoom 10\.3 · tile detail: high$/);
      assert.ok([...gates.values()].every(g=>g.sent===0));
      gates.get(m.first).release();
      await recorded(m.mid,pending.frame);
      // A known observable mounted frame was captured while the second request cannot complete.
      const partial=await snapshot(anchors);
      assert.equal(gates.get(m.second).sent,0);
      gates.get(m.second).release();
      await recorded(m.after,partial.frame);
      const after=await snapshot(anchors);
      assert.ok([...gates.values()].every(g=>g.sent>0));
      assert.ok(served>0,'The pinned first-party bundle must have been served');
      for(const v of [before,pending,partial,after])assert.ok(v.ink.every(i=>i>0),'Every captured rim must have visible pixels');
      assert.deepEqual(pending.anchorInk.map(i=>i>0),[expectsCarry,true],'Old station presence while both destinations are pending');
      assert.equal(partial.anchorInk[0],0,'After the first accepted response the old anchor must not have a rim');
      assert.ok(partial.anchorInk[1]>0,'The unrelated peer must stay painted while responses settle');
      assert.equal(after.anchorInk[0],0);
      const frames=await page.evaluate(()=>witness.history);
      results.push({scenario:m.name,first:m.first,second:m.second,before,pending,partial,after,frames:frames.filter(x=>x.frame>=before.frame),
        servedBundle:served,requests:[...gates].map(([tile,g])=>({tile,requested:g.requested,sent:g.sent,...g.descriptor}))});
    } finally{for(const g of gates.values())g.release();await ctx.close();}
  }
  console.log(JSON.stringify({engine,expectsCarry,version:browser.version(),bundleSha256:createHash('sha256').update(raw).digest('hex'),loc,results},null,2));
} finally{
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
}
