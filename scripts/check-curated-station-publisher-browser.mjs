import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {MAPLIBRE_BACKPORT} from '../styles/map-controls.mjs';

const base=(process.env.MAP_BASE_URL||'http://127.0.0.1:4173/').replace(/\/?$/,'/');
const fixture=new URL('curated-publisher-regression.html',base).href;
const vendor=new URL(MAPLIBRE_BACKPORT.target,base).href;
const results=[];
for(const engine of process.argv.includes('--chromium-only')?['chromium']:['chromium','webkit']){
 const browser=await launchBrowser({engine,...(engine==='chromium'&&process.env.ATLAS_TEST_CHROME_EXE?{executablePath:process.env.ATLAS_TEST_CHROME_EXE}:{})});
 try{
  for(const [width,height] of [[640,480],[412,740]]){
   const context=await browser.newContext({viewport:{width,height}});
   try{
    // A real MapLibre worker and rendered features, with no external source.
    await context.route(fixture,route=>route.fulfill({contentType:'text/html',body:`<!doctype html><style>html,body,#map{width:100%;height:100%;margin:0}</style><script src="${vendor}"></script><div id="map"></div>`}));
    const page=await context.newPage(),pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message));
    await page.goto(fixture);
    const rows=await page.evaluate(async()=>{
      const {createCuratedStationPublisher}=await import('./station-fallback.mjs');
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      const until=async(fn,desc)=>{for(let i=0;i<600;i++){if(fn())return;await wait(20)}throw Error(desc)};
      const marker=(id,name)=>({id,type:'Feature',properties:{name},geometry:{type:'Point',coordinates:[0,0]}});
      const rows=[];
      for(const fault of ['abandoned','rejected','overlap']){
       const map=new maplibregl.Map({container:'map',center:[0,0],zoom:4,attributionControl:false,
        style:{version:8,sources:{stationMajor:{type:'geojson',data:{type:'FeatureCollection',features:[]}}},
         layers:[{id:'dots',type:'circle',source:'stationMajor',paint:{'circle-radius':9,'circle-color':'#d00000'}}]}});
       try{
        await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('initial map idle timeout')),12000);map.once('idle',()=>{clearTimeout(timer);resolve()});});
        const source=map.getSource('stationMajor'),original=source.actor.sendAsync.bind(source.actor);
        const count={load:0,setData:0,actual:0,abort:0,error:0,content:0};
        const originalSet=source.setData.bind(source);
        source.setData=(...args)=>{count.setData++;return originalSet(...args);};
        source.on('data',e=>{if(e.sourceDataType==='content'&&!e.tile)count.content++;});
        source.on('dataabort',e=>{if(!e.tile)count.abort++;});
        source.on('error',e=>{if(!e.tile)count.error++;});
        let release;const hold=new Promise(r=>release=r);
        // Pin the actor's GeoJSON load message to this reviewed vendor;
        // inject its genuine abandon/reject completion, not a synthetic event.
        source.actor.sendAsync=(message,...args)=>{
         if(message.type!=='LD')return original(message,...args);
         count.load++;
         if(count.load===1){
          if(fault==='abandoned')return Promise.resolve({abandoned:true});
          if(fault==='rejected')return Promise.reject(Error('controlled worker load failure'));
          return hold.then(()=>{count.actual++;return original(message,...args);});
         }
         count.actual++;return original(message,...args);
        };
        const publish=createCuratedStationPublisher(s=>s===map.getSource('stationMajor'));
        const first=[marker(1,'first')],last=[marker(3,'最終')];
        const rendered=()=>map.queryRenderedFeatures({layers:['dots']}).map(f=>({id:f.id,name:f.properties.name}));
        publish(source,first);
        await until(()=>count.load===1,'first worker load must dispatch');
        if(fault==='overlap'){
         publish(source,[marker(2,'obsolete')],()=>false);
         publish(source,last,()=>true);
         await wait(20);release();
         await until(()=>source.loaded()&&rendered().some(f=>f.id===3),'latest current-language demand must paint');
        }else{
         await until(()=>count.abort+count.error===1&&source.loaded(),'fault must settle');
         publish(source,first);
         await until(()=>source.loaded()&&rendered().some(f=>f.id===1),'same-key demand after failure must retry and paint');
        }
        const before={...count},firstDraw=rendered();
        const keep=fault==='overlap'?last:first;
        const moves=[];
        for(const [lon,zoom] of [[0.2,4],[0,4],[0.1,4.4],[0,4],[0,5],[0,4]]){
         map.jumpTo({center:[lon,0],zoom});publish(source,keep);await wait(30);moves.push({lon,zoom,load:count.load});
        }
        await until(()=>source.loaded()&&rendered().some(f=>f.id===keep[0].id),'final camera must paint accepted demand');
        rows.push({fault,before,after:{...count},firstDraw,finalDraw:rendered(),moves});
       }finally{map.remove();}
      }
      return rows;
    });
    assert.deepEqual(pageErrors,[]);
    for(const row of rows){
     assert.equal(row.before.load,2,`${engine} ${row.fault}: exactly one retry or latest replacement`);
     assert.equal(row.before.setData,2,`${engine} ${row.fault}: no obsolete publication`);
     assert.equal(row.after.load,row.before.load,'unchanged settled demand must not re-publish across camera motion');
     assert.ok(row.moves.every(x=>x.load===2));
     const expected=row.fault==='overlap'?{id:3,name:'最終'}:{id:1,name:'first'};
     assert.deepEqual(row.firstDraw,[expected]);assert.deepEqual(row.finalDraw,[expected]);
     if(row.fault==='abandoned')assert.equal(row.before.abort,1);
     if(row.fault==='rejected')assert.equal(row.before.error,1);
    }
    results.push({engine,width,height,version:browser.version(),rows});
   }finally{await context.close();}
  }
 }finally{await browser.close();}
}
await mkdir('browser-review',{recursive:true});
await writeFile('browser-review/curated-station-publisher.json',JSON.stringify(results,null,2)+'\n');
console.log('PASS: acknowledged curated station worker publication',results.map(x=>({engine:x.engine,width:x.width,checks:x.rows.length})));
