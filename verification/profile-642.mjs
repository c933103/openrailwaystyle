import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {MAPLIBRE_BACKPORT} from '../styles/map-controls.mjs';
const base='http://127.0.0.1:4173/', url=base+'profile-642.html';
const out=[],browser=await launchBrowser({engine:'chromium'});
try{
 for(const width of [960,412]) for(const mode of ['direct','ack','ack','direct']){
  const ctx=await browser.newContext({viewport:{width,height:540}});
  try{
   await ctx.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html><style>html,body,#map{width:100%;height:100%;margin:0}</style><script src="'+new URL(MAPLIBRE_BACKPORT.target,base).href+'"></script><div id="map"></div>'}));
   const page=await ctx.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));await page.goto(url);
   const cdp=await ctx.newCDPSession(page);
   await cdp.send('Performance.enable',{timeDomain:'threadTicks'});
   const cpu=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
   await page.evaluate(async mode=>{
    const {createCuratedStationPublisher}=await import('./station-fallback.mjs');
    const map=new maplibregl.Map({container:'map',center:[0,0],zoom:5,attributionControl:false,
     style:{version:8,sources:{stationMajor:{type:'geojson',data:{type:'FeatureCollection',features:[]}}},
      layers:[{id:'dots',type:'circle',source:'stationMajor',paint:{'circle-radius':3}}]}});
    await new Promise((ok,no)=>{map.once('idle',ok);setTimeout(()=>no(Error('map idle timeout')),15000)});
    const source=map.getSource('stationMajor'),actor=source.actor.sendAsync.bind(source.actor);
    const data=Array.from({length:1000},(_,i)=>({id:i+1,type:'Feature',properties:{name:'Station '+i},
     geometry:{type:'Point',coordinates:[(i%40-20)*.15,(Math.floor(i/40)-12)*.16]}}));
    let loads=0;
    source.actor.sendAsync=(msg,...a)=>{if(msg.type==='LD')loads++;return actor(msg,...a)};
    const publish=mode==='ack'?createCuratedStationPublisher(s=>s===map.getSource('stationMajor')):
       (s,features)=>s.setData({type:'FeatureCollection',features});
    const settle=async()=>{for(let i=0;i<600;i++){
     if(source.loaded()&&map.loaded()&&map.queryRenderedFeatures({layers:['dots']}).length)return;
     await new Promise(ok=>setTimeout(ok,25));
    }throw Error('station source settle timeout')};
    publish(source,data);await settle();await new Promise(ok=>setTimeout(ok,120));
    window.measure=async()=>{
     const before=loads,dt=[];let prior;
     for(let i=0;i<61;i++){
      const now=await new Promise(requestAnimationFrame);
      if(prior!=null)dt.push(now-prior);prior=now;
      if(i!==60){map.jumpTo({center:[(i%10)*.01,0]});publish(source,data)}
     }
     await settle();
     const ids=[...new Set(map.queryRenderedFeatures({layers:['dots']}).map(f=>f.id))].sort((a,b)=>a-b);
     return {loads:loads-before,dt,ids};
    };
   },mode);
   const start=await cpu(),row=await page.evaluate(()=>window.measure()),end=await cpu();
   const frames=[...row.dt].sort((a,b)=>a-b);
   assert.deepEqual(errors,[]);assert.equal(frames.length,60);
   assert.ok(row.ids.length>0);assert.ok(mode==='ack'?row.loads===0:row.loads>0);
   const taskMs=(end.TaskDuration-start.TaskDuration)*1000;
   assert.ok(Number.isFinite(taskMs)&&taskMs>0);
   const summary={width,mode,loads:row.loads,taskMs,p50:frames[29],p95:frames[56],stations:row.ids.length};
   console.log(JSON.stringify(summary));out.push({...summary,...row});
  }finally{await ctx.close()}
 }
 for(const width of [960,412]){
  const a=out.filter(i=>i.width===width);for(const row of a)assert.deepEqual(row.ids,a[0].ids);
 }
 await writeFile('profile.json',JSON.stringify({version:browser.version(),out}));
}finally{await browser.close()}
