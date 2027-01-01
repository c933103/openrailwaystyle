import {createServer} from 'node:http';import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {launchBrowser} from './browser.mjs';
// Exercise the built Canvas renderer, actual backing-store pixels and hit
// testing. The only tile source is a bounded loopback fixture.
const engine=process.env.ATLAS_DPR_ENGINE||'chromium', requests=[];
const bundle=readFileSync(process.env.ATLAS_DPR_BUNDLE||new URL('../styles/vendor/flat-browser.js',import.meta.url));
const pngs={fixed:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPkkzNgwAaYsIoOWgkATg4AbIFx5GoAAAAASUVORK5CYII=','base64'),r1:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGOUKVjAgA0wYRUdtBIA7owBPFkA5LEAAAAASUVORK5CYII=','base64'),r2:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGN0mtfCgA0wYRUdtBIAGi0BdEac7DwAAAAASUVORK5CYII=','base64')};
let hold=false,held=[];
const fixture=`<!doctype html><meta charset=utf-8><style>body{margin:0}#map{width:400px;height:240px;position:relative}</style><div id=map></div><script type=module>
import {mountFlatMap} from '/bundle.js';
let collection={type:'FeatureCollection',features:[{id:23,type:'Feature',properties:{name:'Rail point'},geometry:{type:'Point',coordinates:[0,0]}}]};
let style={version:8,sources:{fixed:{type:'raster',tiles:[location.origin+'/fixed/{z}/{x}/{y}.png'],tileSize:512,maxzoom:8},ratio:{type:'raster',tiles:[location.origin+'/ratio/{z}/{x}/{y}{ratio}.png'],tileSize:512,maxzoom:8},points:{type:'geojson',data:collection}},layers:[{id:'bg',type:'background',paint:{'background-color':'#ffffff'}},{id:'fixed',type:'raster',source:'fixed'},{id:'ratio',type:'raster',source:'ratio'},{id:'point',type:'circle',source:'points',paint:{'circle-color':'#ff0000','circle-radius':7}}]};
window.statuses=[];window.map=mountFlatMap({mount:document.getElementById('map'),style,styleURL:location.href,protocols:{},requestedView:{center:[0,0],zoom:3,bearing:0},onNavigate:()=>{},onStatus:s=>statuses.push(s),interactiveLayer:id=>id==='point',pointSources:{points:3}});
map.getSource('points').setData(collection);
</script>`;
const server=createServer((req,res)=>{const p=new URL(req.url,'http://localhost').pathname;if(p==='/'){res.writeHead(200,{'content-type':'text/html'}).end(fixture)}else if(p==='/bundle.js'){res.writeHead(200,{'content-type':'text/javascript'}).end(bundle)}else if(p.startsWith('/fixed/')||p.startsWith('/ratio/')){requests.push(p);let f=p.startsWith('/fixed/')?'fixed':p.includes('@2x')?'r2':'r1';const reply=()=>{if(!res.destroyed)res.writeHead(200,{'content-type':'image/png','cache-control':'no-store'}).end(pngs[f])};if(hold&&f==='r2')held.push(reply);else reply()}else res.writeHead(404).end()});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await launchBrowser({engine,...(process.env.BROWSER_PATH?{executablePath:process.env.BROWSER_PATH}:{})});
const initialScale=Number(process.env.ATLAS_DPR_INITIAL||1);
const context=await browser.newContext({viewport:{width:720,height:520},deviceScaleFactor:initialScale}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
const snapshot=async(label,idx)=>{await page.waitForTimeout(450);let x=await page.evaluate(()=>{const c=document.querySelector('canvas.atlas-flat-preview'),ctx=c.getContext('2d');return {dpr:devicePixelRatio,css:[c.clientWidth,c.clientHeight],backing:[c.width,c.height],transform:[ctx.getTransform().a,ctx.getTransform().d],rgba:[...ctx.getImageData(20,20,1,1).data],centerRGBA:[...ctx.getImageData(c.width/2,c.height/2,1,1).data],hits:map.inspectionAt([0,0]).map(f=>f.id),status:statuses.at(-1)}});x.label=label;x.requests=requests.slice(idx);return x};
try {
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.statuses?.some(s=>s.painting)&&window.map?.inspectionAt([0,0]).some(x=>x.id===23));let out=[await snapshot('initial',0)];
 const verify=(row,variant,expectedRequests)=>{
  const scale=Math.max(1,Math.min(3,row.dpr));
  assert.deepEqual(row.backing,row.css.map(n=>Math.round(n*scale)),row.label+' backing');
  assert.deepEqual(row.hits,[23],row.label+' hit identity');
  assert.deepEqual(row.centerRGBA,[255,0,0,255],row.label+' feature paint');
  assert.deepEqual(row.rgba,variant===2?[66,158,132,255]:[28,112,160,255],row.label+' raster pixels');
  assert.deepEqual(row.status.errors,[]);
  if(expectedRequests!=null){assert.equal(row.requests.length,expectedRequests,row.label+' transfers');assert.ok(row.requests.every(x=>x.startsWith('/ratio/')),row.label+' fixed source reloaded');}
 };
 verify(out[0],initialScale>1?2:1,null);
 assert.equal(out[0].requests.length,8);
 if(engine==='chromium'&&initialScale===1){
  let cdp=await context.newCDPSession(page);
  let w=720;
  hold=true;
  let idx=requests.length;w=721;await cdp.send('Emulation.setDeviceMetricsOverride',{width:w,height:520,deviceScaleFactor:2,mobile:false});
  await page.waitForFunction(()=>document.querySelector('canvas').width===800);
  await page.waitForTimeout(200);
  let heldRow=await snapshot('held-high-dpr',idx);verify(heldRow,1,4);assert.equal(held.length,4);
  out.push(heldRow);hold=false;for(const release of held.splice(0))release();
  await page.waitForFunction(()=>document.querySelector('canvas').getContext('2d').getImageData(20,20,1,1).data[0]===66);
  let recovered=await snapshot('high-dpr-recovered',requests.length);verify(recovered,2,0);out.push(recovered);
  let variant=2;
  for(let n of [2,3,1,1.5,0.8,4,1]){let idx=requests.length;w=w===720?721:720;await cdp.send('Emulation.setDeviceMetricsOverride',{width:w,height:520,deviceScaleFactor:n,mobile:false});await page.waitForFunction(d=>Math.abs(devicePixelRatio-d)<.01,n);let row=await snapshot('dpr-'+n,idx),next=n>1?2:1;verify(row,next,next===variant?0:4);variant=next;out.push(row)}
  for(let n of [2,1]){let idx=requests.length;await cdp.send('Emulation.setDeviceMetricsOverride',{width:w,height:520,deviceScaleFactor:n,mobile:false});await page.waitForFunction(d=>Math.abs(devicePixelRatio-d)<.01,n);await page.mouse.move(200,120);await page.mouse.down();await page.mouse.move(220,120);await page.mouse.move(200,120);await page.mouse.up();let row=await snapshot('dpr-only-gesture-'+n,idx),next=n>1?2:1;verify(row,next,next===variant?0:4);variant=next;out.push(row)}
 }
 let idx=requests.length;await page.evaluate(()=>document.getElementById('map').style.width='500px');let resized=await snapshot('resize',idx);verify(resized,initialScale>1?2:1,0);out.push(resized);
 assert.deepEqual(errors,[]);const result={engine,version:browser.version(),errors,out};console.log(JSON.stringify(result,null,2));if(process.env.ATLAS_DPR_OUT)writeFileSync(process.env.ATLAS_DPR_OUT,JSON.stringify(result,null,2));
}finally{for(const release of held.splice(0))release();await context.close();await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r))}
