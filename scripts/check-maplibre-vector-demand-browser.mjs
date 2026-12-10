import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import vtpbf from 'vt-pbf';
import {launchBrowser} from './browser.mjs';
import {MAPLIBRE_BACKPORT} from "../styles/map-controls.mjs";

const fixture = rev => vtpbf.fromGeojsonVt({fixture:{features:[{
  type:1,geometry:[[rev==='already-old'?2368:2048,2048]],tags:{revision:rev},
}]}});
const baseline=process.env.ATLAS_VECTOR_BASELINE;
const current=!baseline;
const body=await readFile(baseline||'styles/'+MAPLIBRE_BACKPORT.target);
const hosted=[], held=new Map();
const holdVersions=new Set(['current3','obsolete3','already-old','already-new']);
const wait=async(predicate)=>{for(let i=0;!predicate();i++){if(i>=120)throw Error('fixture did not reach its controlled state');await new Promise(r=>setTimeout(r,20));}};
const http=createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/vendor.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end(body);
  if(u.pathname==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end(
    '<!doctype html><div id="map" style="position:absolute;inset:0"></div><script src="/vendor.js"></script>');
  if(/^\/[\w-]+\/4\/\d+\/\d+$/.test(u.pathname)){
    hosted.push(u.pathname);
    const version=u.pathname.split('/')[1];
    const write=()=>res.writeHead(200,{'Content-Type':'application/vnd.mapbox-vector-tile','Cache-Control':'no-store'}).end(fixture(version));
    if(holdVersions.has(version)){held.set(version,write);return;}
    return write();
  }
  return res.writeHead(404).end();
});
await new Promise(r=>http.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+http.address().port;
const browser=await launchBrowser({headless:true,
  executablePath:process.env.ATLAS_CHROMIUM_PATH,
  ...(process.env.ATLAS_FIREFOX==='1'?{engine:'firefox',firefoxUserPrefs:{'webgl.disabled':false,'webgl.force-enabled':true}}:{})});
try{
 for(const twoAdmitted of [false,true]){
  held.clear();hosted.length=0;
  const context=await browser.newContext({viewport:{width:320,height:260},deviceScaleFactor:1});
  const page=await context.newPage(), pageErrors=[];
  page.on('pageerror',e=>pageErrors.push(e.message));
  await page.goto(base);
  await page.evaluate(()=>{
    const lat=Math.atan(Math.sinh(Math.PI*(1-2*(6.5/16))))*180/Math.PI;
    let phase='seed';
    maplibregl.setWorkerCount(1);
    window.events=[];window.errors=[];window.admitted=[];
    maplibregl.addProtocol('atlasrail',async(params,controller)=>{
      const path=params.url.slice('atlasrail://'.length);
      admitted.push(path);
      const response=await fetch('/'+path,{signal:controller.signal});
      if(!response.ok)throw new Error('Unexpected tile '+path);
      return {data:await response.arrayBuffer()};
    });
    window.fixtureMap=new maplibregl.Map({container:'map',center:[56.25,lat],zoom:4,minZoom:4,maxZoom:4,
      renderWorldCopies:false,attributionControl:false,fadeDuration:0,collectResourceTiming:false,canvasContextAttributes:{preserveDrawingBuffer:true},
      transformRequest(url,kind){
        if(kind!=='Tile'||!url.startsWith('atlasrail://'))return {url};
        if(!url.endsWith('/4/10/6'))return {url:url.replace('atlasrail://','atlasrail://other/')};
        const request={url:url.replace('atlasrail://','atlasrail://'+phase+'/')};
        if(phase.startsWith('obsolete')||phase==='rejected'){
          return new Promise((ok,no)=>{
            window.hasGate=true;
            window.releaseGate=phase.startsWith('obsolete')?()=>ok(request):()=>no(new Error('obsolete transform failed'));
          });
        }
        return request;
      },
      style:{version:8,sources:{rail:{type:'vector',minzoom:4,maxzoom:4,tiles:['atlasrail://4/{x}/{y}'],
       bounds:[45,21.943,67.5,40.980]}},layers:[{id:'dots',source:'rail','source-layer':'fixture',type:'circle',
        paint:{'circle-radius':9,'circle-color':['match',['get','revision'],['obsolete','obsolete3','already-old'],'#f00',['current','current2','current3','already-new'],'#0f0','#00f']}}]}});
    fixtureMap.on('error',e=>errors.push(String(e.error?.message||e.error)));
    fixtureMap.on('sourcedata',e=>{if(e.sourceId==='rail'&&e.tile)events.push(e.coord?.key||'tile');});
    window.setPhase=requested=>{phase=requested;};
    window.versionVisible=()=>fixtureMap.queryRenderedFeatures({layers:['dots']}).map(f=>f.properties.revision);
    window.pixels=()=>{
      const c=fixtureMap.getCanvas(), gl=c.getContext('webgl2')||c.getContext('webgl'), out=new Uint8Array(4*c.width*c.height);
      gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,out);
      let red=0,green=0;
      for(let i=0;i<out.length;i+=4){
        if(out[i]>170&&out[i+1]<50&&out[i+2]<50)red++;
        if(out[i]<50&&out[i+1]>170&&out[i+2]<50)green++;
      }
      return {red,green};
    };
  });
  await page.waitForFunction(()=>versionVisible().includes('seed'),{},{timeout:12000});
  const scenario=async (phase,fresh,releaseWhileLoading=false)=>{
    await page.evaluate(phase=>{window.hasGate=false;setPhase(phase);fixtureMap.refreshTiles('rail',[{z:4,x:10,y:6}]);},phase);
    await page.waitForFunction(()=>window.hasGate);
    await page.evaluate(fresh=>{setPhase(fresh);fixtureMap.refreshTiles('rail',[{z:4,x:10,y:6}]);},fresh);
    if(releaseWhileLoading){
      await wait(()=>held.has(fresh));
      await page.evaluate(()=>window.releaseGate());
      if(!current)await wait(()=>held.has(phase));
      held.get(fresh)();
    }
    await page.waitForFunction(fresh=>versionVisible().includes(fresh),fresh);
    const before=await page.evaluate(()=>events.length);
    if(releaseWhileLoading){if(held.has(phase))held.get(phase)();}
    else await page.evaluate(()=>window.releaseGate());
    // A released unresolved transform is allowed to settle; then compare the
    // real renderer's tile, source events and local HTTP admission.
    await page.waitForTimeout(600);
    const state=await page.evaluate(()=>({versions:versionVisible(),events:events.length,admitted:[...admitted],errors:[...errors]}));
    if(current){
      assert.deepEqual([...new Set(state.versions)],[fresh]);
      assert.equal(state.events,before,'obsolete completion must not update source state');
      assert.ok(!state.admitted.some(p=>p.startsWith('obsolete/')||p.startsWith('rejected/')));
      assert.deepEqual(state.errors,[]);
    }
    return {phase,before,...state};
  };
  if(twoAdmitted){
    await page.evaluate(()=>{setPhase('already-old');fixtureMap.refreshTiles('rail',[{z:4,x:10,y:6}]);});
    await wait(()=>held.has('already-old'));
    await page.evaluate(()=>{setPhase('already-new');fixtureMap.refreshTiles('rail',[{z:4,x:10,y:6}]);});
    await wait(()=>held.has('already-new'));held.get('already-new')();
    await page.waitForFunction(()=>versionVisible().includes('already-new'));
    held.get('already-old')();
    await page.waitForTimeout(500);
    const afterOld=await page.evaluate(()=>({versions:versionVisible(),events:events.length,pixels:pixels()}));
    const before=afterOld.events;
    await page.evaluate(()=>fixtureMap.setFilter('dots',['has','revision']));
    await page.waitForFunction(before=>events.length>before,before,{timeout:7000});
    await page.waitForTimeout(170);
    const replay=await page.evaluate(()=>({versions:versionVisible(),events:events.length,errors:[...errors],pixels:pixels()}));
    if(current){
      assert.deepEqual([...new Set(afterOld.versions)],['already-new']);
      assert.deepEqual([...new Set(replay.versions)],['already-new'],'the worker must not later reparse the superseded vector tile');
      assert.ok(afterOld.pixels.green>100&&afterOld.pixels.red===0,'the obsolete arrival did not change the GPU frame');
      assert.ok(replay.pixels.green>100&&replay.pixels.red===0,'the worker must not later repaint the obsolete geometry');
    }
    console.log(JSON.stringify({browser:browser.version(),vendor:createHash('sha256').update(body).digest('hex'),afterOld,replay,http:hosted},null,2));
  }else{
  const result=await scenario('obsolete','current');
  const errorResult=await scenario('rejected','current2');
  const duringLoad=await scenario('obsolete3','current3',true);
  if(!current){
    assert.ok(result.events>result.before, 'an obsolete cached reparse caused a real source-data event');
    assert.ok(errorResult.errors.some(x=>x.includes('obsolete transform failed')));
    assert.ok(duringLoad.admitted.includes('obsolete3/4/10/6'),'obsolete fetch observed while successor was still loading');
    assert.ok(duringLoad.versions.includes('obsolete3'),'obsolete reply visibly replaced the new tile');
  }
  assert.deepEqual(pageErrors,[]);
  console.log(JSON.stringify({browser:browser.version(),vendor:createHash('sha256').update(body).digest('hex'),scenario:[result,errorResult,duringLoad],http:hosted},null,2));
  }
  await context.close();
 }
}finally{await browser.close();http.close();}
