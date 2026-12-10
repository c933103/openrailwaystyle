# Firefox reload: document load is not map readiness

22:40 UTC follow-through for #588. Tested exact main commit `3a73dd1deac5516beed11f6abc8421d0607b091e` tree `15ae8798a6ca71259816d860f8fa15871bcf33d9` on native Linux Firefox 157.0 with browser WebGL disabled and Playwright 1.64.1. Only loopback app code and bounded synthetic map providers; no public ORM or provider requests. App SHA-256 `c99781ea4abd66efb444722dfb321de00c79403f8027291f227135b3128fa0aa`, and the MapLibre fixture file pinned to the deployed `.10` SHA-256 `bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86`. Fixture uses the standard GitHub browser guard with explicit provider interception. Service worker blocked as in the hosted Firefox check.

Both fresh contexts denied all four initial native WebGL context requests, drew Canvas, panned, then changed opt-out through the Atlas settings UI. On click the document time origin changed, the panned center was retained, a fully opaque Canvas pixel was read, and the replacement document made **zero** MapLibre requests or WebGL probes. In the negative control, an independent image was held: the page remained interactive, a separate blank tab responded in 6 ms, the global `load` event waiter timed out (900 ms), and the event arrived after the exact image was released. Without the hold, global load fired normally. The wall times are one-shot diagnostic observations, not a performance comparison. No app, library, test gate, production or public provider change. This is a demonstrated false-positive mode of waiting on global load in a diagnostic, not proof of the cause of the earlier proxy timeout or native Safari stalls; keep #588 open.

## Reproducibility

Use an isolated copy of the exact main commit, `npm ci`, and provision renderer assets using the repository’s standard asset preparation (or the prior verified asset package). Use Firefox 157.0 with Playwright Juggler support. Place the below exact code in `scripts/strict-reload-witness.mjs`, run `python3 -m http.server 19530 --bind 127.0.0.1 --directory styles` and launch `MAP_BASE_URL=http://127.0.0.1:19530/ CHECK_BROWSER=/path/to/firefox node scripts/strict-reload-witness.mjs` in that copy. Use a disposable home/cache/runtime and launch from the checkout root. Original script SHA-256 `425166e49efabf9eb63bbd01f339992c1e00ec6b30e60342d6a08425b9f823a6`.

```json
{"engine":"firefox","held":false,"initialGL":[{"type":"webgl2","created":false},{"type":"webgl","created":false},{"type":"webgl2","created":false},{"type":"webgl","created":false}],"renderMs":1456,"peerMs":5,"documentWhenCanvasReady":"complete","mapLibreRequestsAfterOptOut":0,"globalLoadAfterRelease":true,"position":true}
{"engine":"firefox","held":true,"initialGL":[{"type":"webgl2","created":false},{"type":"webgl","created":false},{"type":"webgl2","created":false},{"type":"webgl","created":false}],"renderMs":697,"peerMs":6,"documentWhenCanvasReady":"interactive","mapLibreRequestsAfterOptOut":0,"globalLoadAfterRelease":true,"position":true}
```

```js
import assert from 'node:assert/strict';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
const base='http://127.0.0.1:19530/';
const b=await launchBrowser({engine:process.env.CHECK_ENGINE||'firefox',executablePath:process.env.CHECK_BROWSER,firefoxUserPrefs:{'webgl.disabled':true}});
try{
 for(const held of [false,true]){
  const c=await b.newContext({serviceWorkers:'block',viewport:{width:1220,height:800}});
  await installEmptyMapProviders(c,base,{firstParty:'fixture'});
  let release, seen, busy=false;
  const gate=new Promise(r=>{release=r}), requested=new Promise(r=>{seen=r});
  if(held) await c.route(base+'unrelated-load-witness.png',async rt=>{busy=true; seen(); await gate; await rt.fulfill({status:204}).catch(()=>{}); busy=false;});
  await c.addInitScript(({held})=>{
   window.atlasGLAttempts=[];
   const orig=HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext=function(type,...args){
    if(['webgl','webgl2','experimental-webgl'].includes(type)){const result=orig.call(this,type,...args); window.atlasGLAttempts.push({type,created:!!result});return result;}
    return orig.call(this,type,...args);
   };
   if(held && sessionStorage.getItem('atlas-diagnostic-hold')==='1'){
    const img=new Image(); img.alt='';img.src='/unrelated-load-witness.png';
    document.addEventListener('DOMContentLoaded',()=>{img.hidden=true;document.body.append(img);},{once:true});
   }
  },{held});
  const p=await c.newPage(), peer=await c.newPage(), seenM=[], errs=[];
  p.on('request',r=>{if(/\/vendor\/maplibre-gl[-.]/.test(new URL(r.url()).pathname))seenM.push(r.url());});
  p.on('pageerror',e=>errs.push(e.message));
  const target=base+'?mode=infrastructure&language=en&relief=0&transport=0#9/35.68/139.76';
  const ready=()=>p.waitForFunction(()=>{
   const el=document.querySelector('canvas.atlas-flat-preview');
   return !!(el?.width&&el?.height&&el.getContext('2d').getImageData(el.width>>1,el.height>>1,1,1).data[3]===255);
  },null,{timeout:18000});
  await p.goto(target,{waitUntil:'domcontentloaded',timeout:12000}); await ready(); 
  const initialGL=await p.evaluate(()=>atlasGLAttempts); assert.ok(initialGL.length && initialGL.every(x=>!x.created));
  const canvas=p.locator('canvas.atlas-flat-preview'); const position=()=>p.locator('#map').getAttribute('data-flat-center');
  const start=await position(); await canvas.press('ArrowRight'); await p.waitForFunction(x=>document.querySelector('#map').dataset.flatCenter!==x,start,{timeout:6000});
  const pan=await position(), assets=seenM.length;
  const settings=p.locator('#settings-open');
  if(!(await settings.isVisible())) await p.locator('#controls-open').click();
  await settings.click(); const opt=p.locator('#disable-webgl'); assert.equal(await opt.isChecked(),false);
  const epoch=await p.evaluate(()=>{sessionStorage.setItem('atlas-diagnostic-hold','1');return performance.timeOrigin;});
  let globalLoad=false; p.on('load',()=>{globalLoad=true;});
  const t=Date.now();
  await opt.click({noWaitAfter:true});
  if(held) await Promise.race([requested,new Promise((_,j)=>setTimeout(()=>j(Error('No independent resource request')),8000).unref())]);
  await p.waitForFunction(x=>performance.timeOrigin!==x,epoch,{timeout:10000});
  await ready();
  const dt=Date.now()-t;
  const rx=await p.evaluate(()=>({opt:localStorage.getItem('atlas_disable_webgl'),attempts:atlasGLAttempts.length,state:document.readyState}));
  assert.equal(rx.opt,'1'); assert.equal(rx.attempts,0); assert.equal(seenM.length,assets);
  assert.equal(await p.locator('canvas.maplibregl-canvas').count(),0);
  const data=(await position()).split(',').map(Number), prev=pan.split(',').map(Number);
  assert.ok(data.length===2&&data.every((v,i)=>Math.abs(v-prev[i])<.0001));
  assert.deepEqual(errs,[]);
  const startPeer=Date.now();
  assert.equal(await peer.evaluate(()=>2+2),4);
  const peerMs=Date.now()-startPeer;
  if(held){const oldResult=await p.waitForEvent('load',{timeout:900}).then(()=> 'unexpected-load',e=> e.name);assert.equal(oldResult,'TimeoutError');assert.equal(globalLoad,false);assert.ok(busy);assert.notEqual(rx.state,'complete'); const stopped=p.waitForEvent('load',{timeout:8000});release();await stopped;assert.equal(globalLoad,true);}
  else {await p.waitForLoadState('load',{timeout:8000});assert.equal(globalLoad,true);}
  console.log(JSON.stringify({engine:process.env.CHECK_ENGINE||'firefox',held,initialGL,renderMs:dt,peerMs,documentWhenCanvasReady:rx.state,mapLibreRequestsAfterOptOut:seenM.length-assets,globalLoadAfterRelease:globalLoad,position:true}));
  await c.close();
 }
}finally{await b.close();}
```
