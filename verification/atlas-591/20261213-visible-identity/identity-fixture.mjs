import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {launchBrowser} from '../../../scripts/browser.mjs';
import {createPreviewServer} from '../../../scripts/serve.mjs';
import geojsonvt from 'geojson-vt';
import {ormVectorFixture} from '../../../scripts/orm-vector-fixture.mjs';
import {installEmptyMapProviders} from '../../../scripts/browser-renderer-fixture.mjs';

const resultDir=process.env.ATLAS_ID_RESULTS;
const vector=process.env.ATLAS_ID_VECTOR==='1';
const seam=process.env.ATLAS_ID_SEAM==='1';
await mkdir(resultDir,{recursive:true});
const stock='bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86';
const update=process.env.ATLAS_ID_BUNDLE&&await readFile(process.env.ATLAS_ID_BUNDLE);
const sha=b=>createHash('sha256').update(b).digest('hex');
const controls=await readFile('styles/map-controls.mjs','utf8');
assert.equal(controls.split(stock).length,2);
const base=JSON.parse(await readFile('styles/world.style.json','utf8'));
const html=await readFile('styles/index.html');
const preview=createPreviewServer({root:'styles'});
const fs=(id,coordinates,title,more={})=>({type:'Feature',geometry:{type:'Point',coordinates},properties:{id,title,...more}});
const fc=(...features)=>({type:'FeatureCollection',features});
const lon=seam?179.965:106.908;
const coords=(delta,lat)=>[(((lon+delta+180)%360)+360)%360-180,lat];
const anchor=coords(0,47.908);
const provider=fc(fs('node-48123',coords(.057,47.947),'One Station'),fs('way-48123',coords(-.001,47.855),'One Station'),
 fs('node-48129',coords(.127,47.874),'One Station'));
const intended=fs('node-48120',anchor,'Curated Name',{curated:true,osm_ids:'node-48120;node/48123'});
const local=fc(intended);
const index=geojsonvt(provider,{extent:4096,indexMaxZoom:10});
const block=fc(fs('block',anchor,'BLOCKING PRIORITY'));
function make(id,source,color,metadata=true){
 return {id,type:'symbol',source,minzoom:7,maxzoom:15,
 metadata:{'atlas:fixture-station-identity':metadata},
 layout:{'text-field':['get','title'],'text-font':['Noto Sans Regular'],'text-size':16,'text-padding':2,
  'text-variable-anchor':['top'],'text-radial-offset':0},paint:{'text-color':color}};
}
const p='fixture-provider-labels',c='fixture-curated-labels',v='fixture-priority-blocker';
const layers=[make(p,'providerFixture','#e53a42'),make(c,'curatedFixture','#23b052'),make(v,'priorityFixture','#3281f7',false)];
layers[0].layout['text-field']=['get','title'];
layers[1].layout['text-field']=['case',['==',['get','nameLanguage'],'en'],['get','title'],''];
intended.properties.nameLanguage='en';
if(vector)layers[0]['source-layer']='fixture_provider';
layers[2].layout.visibility='none';
const style={...base,sources:{...base.sources,
 providerFixture:{type:'geojson',data:provider},curatedFixture:{type:'geojson',data:local},
 priorityFixture:{type:'geojson',data:block}},layers:[...base.layers,...layers]};
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(update&&path==='/vendor/maplibre-gl-5.24.0-atlas.10.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(update);
 if(update&&path==='/map-controls.mjs')return res.writeHead(200,{'content-type':'text/javascript'}).end(controls.replace(stock,sha(update)));
 if(path==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
 if(path==='/world.style.json'){
  const value=vector?{...style,sources:{...style.sources,providerFixture:{type:'vector',tiles:[origin+'/fixture_provider/{z}/{x}/{y}'],minzoom:10,maxzoom:10}}}:style;
  return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(value));
 }
 if(path.startsWith('/fixture_provider/')){
  const tile=ormVectorFixture(path,{fixture_provider:index});
  return res.writeHead(200,{'content-type':tile.contentType}).end(tile.body);
 }
 preview.emit('request',req,res);
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
 const context=await browser.newContext({viewport:{width:880,height:590},deviceScaleFactor:1,serviceWorkers:'block'});
 await installEmptyMapProviders(context,origin+'/',{firstParty:'network'});
 const page=await context.newPage(),errs=[];
 page.on('pageerror',e=>{errs.push(String(e));console.error(e.stack);});
 page.on('console',m=>{if(m.type()==='error')process.stderr.write(m.text()+'\n');});
 await page.goto(origin+'/?mode=infrastructure&relief=0&names=1&stations=1&transport=0&destinations=0&constraints=0#10/47.914/'+(lon+.004),{waitUntil:'domcontentloaded'});
 await page.waitForSelector('body[data-map-ready="true"]',{state:'attached'});
 await page.evaluate(async()=>{window.m=(await import(document.querySelector('script[type="module"]').src)).map;});
 const sample=async (key,action,reference)=>{
   const r=await page.evaluate(async({key,p,c,v,action,reference})=>{
     const map=window.m;
     const read=()=>map.queryRenderedFeatures({layers:[p,c,v]}).map(f=>({id:f.properties.id,name:f.properties.title,layer:f.layer.id})).sort((a,b)=>a.id.localeCompare(b.id));
     if(action?.setData)map.getSource('curatedFixture').setData(action.setData);
     if(action?.visibility)map.setLayoutProperty(v,'visibility',action.visibility);
     if(action?.camera)map.jumpTo(action.camera);
     const until=performance.now()+30000;
     let previous,stableSince,frames=0;
     for(;performance.now()<until;){
       await new Promise(resolve=>{map.once('render',resolve);map.triggerRepaint();});
       const result=read(), key=JSON.stringify(result);
       const controls=result.filter(f=>['way-48123','node-48129'].includes(f.id));
       if(controls.length!==2||!['providerFixture','curatedFixture','priorityFixture'].every(src=>map.isSourceLoaded(src))){
         previous=null;continue;
       }
       if(key!==previous){previous=key;stableSince=performance.now();frames=0;}
       if(++frames>=4&&performance.now()-stableSince>=500)return result;
       await new Promise(resolve=>setTimeout(resolve,70));
     }
     throw new Error('Fixture failed to settle: '+key+' '+JSON.stringify(read()));
   },{key,p,c,v,action,reference});
   await page.locator('canvas.maplibregl-canvas').screenshot({path:join(resultDir,key+'.png')});
   return [key,r];
 };
 const rec=[];
 rec.push(await sample('01-curated-present',{visibility:'none'}));
 rec.push(await sample('02-name-pending',{setData:fc({...intended,properties:{...intended.properties,title:''}})}));
 rec.push(await sample('03-name-ready',{setData:local}));
 rec.push(await sample('04-curated-collides',{visibility:'visible'}));
 rec.push(await sample('05-removed-blocker',{visibility:'none'}));
 rec.push(await sample('06-fractional-pan',{camera:{center:coords(.013,47.921),zoom:10.25}}));
 rec.push(await sample('07-return',{camera:{center:coords(.004,47.914),zoom:10}}));
 rec.push(await sample('08-malformed-alias',{setData:fc({...intended,properties:{...intended.properties,osm_ids:'node-48120;48123;node-48123x'}})}));
 rec.push(await sample('09-stale-language',{setData:fc({...intended,properties:{...intended.properties,nameLanguage:'mn'}})}));
 await writeFile(join(resultDir,'unvalidated.json'),JSON.stringify({errs,scenes:Object.fromEntries(rec)},null,2));
 const ids=(n)=>rec[n][1].map(x=>x.id);
 for(const i of [0,2,4,5,6]){
   assert.ok(ids(i).includes('node-48120'),rec[i][0]);
   assert.equal(ids(i).includes('node-48123'),!update,rec[i][0]);
 }
 for(const i of [1,3,7,8])assert.ok(ids(i).includes('node-48123'),rec[i][0]);
 for(let i=0;i<rec.length;i++)for(const id of ['way-48123','node-48129'])assert.ok(ids(i).includes(id),rec[i][0]+':'+id);
 assert.ok(!ids(3).includes('node-48120')&&ids(3).includes('block'));
 assert.ok(!ids(8).includes('node-48120'));
 assert.deepEqual(errs,[]);
 await writeFile(join(resultDir,'placements.json'),JSON.stringify({updated:!!update,seam,source:vector?'vector':'geojson',bundle: update?sha(update):stock,scenes:Object.fromEntries(rec)},null,2)+'\n');
} finally {await browser?.close();server.close();}
