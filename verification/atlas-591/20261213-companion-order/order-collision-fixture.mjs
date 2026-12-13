import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {launchBrowser} from '../../../scripts/browser.mjs';
import geojsonvt from 'geojson-vt';
import {createPreviewServer} from '../../../scripts/serve.mjs';
import {installEmptyMapProviders} from '../../../scripts/browser-renderer-fixture.mjs';
import {ormVectorFixture} from '../../../scripts/orm-vector-fixture.mjs';
import {flatCamera} from '../../../styles/flat-camera.mjs';

const word='ᠲᠠᠪᠠᠨ', short='Таван',long='Таван шар Улаанбаатар',id=566997277;
const plain=process.env.ATLAS_SINGLE_TEXT==='1';
const anchor=process.env.ATLAS_ANCHOR||'top';
assert.ok(['top','left'].includes(anchor));
const texts=[[long+' ',''],[long+' ',''],[long+' ',''],[long+' ',''],['',' '+long],['',' '+long],['',' '+long]];
const modes=['prefix-clear','prefix-left-blocked','prefix-right-clear','prefix-left-fallback','suffix-clear','suffix-right-blocked','suffix-left-clear'];
const blockers=[[665,310],[353,310],[482,310],[353,310],[665,310],[482,310],[353,310]];
const center=[106.908,47.908], width=820,height=550,zoom=10;
const camera=flatCamera({center,width,height,zoom});
const coordinate=camera.unproject([420,276]);
const rings=[camera.unproject([160,276]),camera.unproject([680,276])];
const index=texts.map(([prefix,suffix],idx)=>geojsonvt({type:'FeatureCollection',features:[
 {type:'Feature',id,properties:{id:'node-'+id,...(plain?{name:prefix+word+suffix}:{prefix,suffix,native:word}),role:'station',feature:'station'},geometry:{type:'Point',coordinates:coordinate}},
 {type:'Feature',id:33,properties:{label:'Upper',role:'blocker'},geometry:{type:'Point',coordinates:camera.unproject(blockers[idx])}},
 {type:'Feature',id:32,properties:{role:'rail'},geometry:{type:'LineString',coordinates:rings}},
]},{extent:4096,indexMaxZoom:10}));
const woff=await readFile('tests/fixtures/mongolian-font/mongolian-400-018.woff2');
const vendorPath='/vendor/maplibre-gl-5.24.0-atlas.10.js';
const updated=process.env.ATLAS_EXPERIMENTAL_BUNDLE ? await readFile(process.env.ATLAS_EXPERIMENTAL_BUNDLE) : null;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const baselineSha='bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86';
const controls=await readFile('styles/map-controls.mjs','utf8');
assert.equal(controls.split(baselineSha).length,2);
const baseStyle=JSON.parse(await readFile('styles/world.style.json','utf8'));
const html=await readFile('styles/index.html');
const preview=createPreviewServer({root:'styles'});
const layer={type:'symbol',id:'station-integration-fixture-names',source:'stationScriptFixture','source-layer':'fixture_labels',
 // Plain starts with an empty text-field: obtaining any name requires the
 // real app localization machinery. The tinted arm exists only to identify ink.
 metadata:{'atlas:semantics-version':1,'atlas:localize':plain,'atlas:group':'stations','atlas:settings':['stations']},
 layout:{'text-field':plain?'':['format',['get','prefix'],{'text-color':'#8053ee'},['get','native'],{'text-color':'#27ff7a'},['get','suffix'],{'text-color':'#8053ee'}],'text-font':['Noto Sans Regular'],'text-size':20,'text-variable-anchor':[anchor],'text-radial-offset':.8,'text-padding':0},
 filter:['==',['get','role'],'station'],paint:{'text-color':'#27ff7a'}};
const blocker={type:'symbol',id:'fixture-blocker',source:'stationScriptFixture','source-layer':'fixture_labels',
 metadata:{'atlas:semantics-version':1,'atlas:group':'fixture'},
 layout:{'text-field':['get','label'],'text-size':20,'text-font':['Noto Sans Regular'],'text-padding':2,'text-overlap':'always'},
 filter:['==',['get','role'],'blocker'],paint:{'text-color':'#ee9b18'}};
const rail={type:'line',id:'fixture-rail',source:'stationScriptFixture','source-layer':'fixture_labels',
 filter:['==',['get','role'],'rail'],paint:{'line-color':'#13b9f1','line-width':4}};
const point={type:'circle',id:'fixture-stop',source:'stationScriptFixture','source-layer':'fixture_labels',
 filter:['==',['get','role'],'station'],paint:{'circle-color':'#e31747','circle-radius':4}};
let scenario=0;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(updated&&path===vendorPath)return res.writeHead(200,{'content-type':'text/javascript'}).end(updated);
 if(updated&&path==='/map-controls.mjs')return res.writeHead(200,{'content-type':'text/javascript'}).end(controls.replace(baselineSha,sha(updated)));
 if(path==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
 if(path==='/world.style.json'){
  const style={...baseStyle,sources:{...baseStyle.sources,stationScriptFixture:{type:'vector',tiles:[origin+'/fixture_labels/{z}/{x}/{y}'],minzoom:10,maxzoom:10}},
   layers:[...baseStyle.layers,rail,point,{...layer,layout:{...layer.layout,'text-variable-anchor':scenario===3?['top','bottom']:['top']}},blocker]};
  return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(style));
 }
 if(path.startsWith('/fixture_labels/')){
  const tile=ormVectorFixture(path,{fixture_labels:index[scenario]??index[0]});
  return res.writeHead(200,{'content-type':tile.contentType}).end(tile.body);
 }
 if(path==='/fonts/world-v1/index.json')
  return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({families:{mongolian:{400:[24]}}}));
 if(path==='/fonts/world-v1/mongolian-400-018.woff2')return res.writeHead(200,{'content-type':'font/woff2'}).end(woff);
 preview.emit('request',req,res);
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const profile=await mkdtemp(join(tmpdir(),'atlas-station-app-620-'));
const receipts=[];
let browser;
try{
 browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1});
 await installEmptyMapProviders(context,origin+'/',{firstParty:'network'});
 const page=await context.newPage(), errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 const url=origin+'/?mode=infrastructure&relief=0&names=1&stations=1&transport=0&destinations=0&constraints=0#'+zoom+'/'+center[1]+'/'+center[0];
 const rows=[];
 for(scenario=0;scenario<texts.length;scenario++){
  await page.goto(url.replace('/?', '/?probe='+scenario+'&'));
  const canvas=page.locator('canvas.maplibregl-canvas');
  await canvas.waitFor({timeout:15000});
  if(await page.locator('#controls').isVisible())await page.locator('#collapse').click();
  await page.waitForFunction(async()=>{
   const map=(await import(document.querySelector('script[type="module"]').src)).map;
   return map?.getLayer('fixture-blocker')&&map.queryRenderedFeatures({layers:['fixture-blocker']}).length;
  },{},{timeout:15000});
  await page.waitForTimeout(500);
  const out=await page.evaluate(async()=>{
    const map=(await import(document.querySelector('script[type="module"]').src)).map;
    const hits=id=>map.queryRenderedFeatures({layers:[id]}).length;
    const target=hits('station-integration-fixture-names'), obstacle=hits('fixture-blocker'), marker=hits('fixture-stop');
    const manager=map.style.placement??map.style._placement;
    return {target,obstacle,marker,camera:[map.getZoom(),map.getCenter().toArray()],
      anchor:Object.values(manager?.variableOffsets??{}).filter(x=>['top','bottom'].includes(x.anchor)).map(x=>x.anchor)};
  });
  const png=await canvas.screenshot({timeout:6000});
  if(process.env.ATLAS_LABEL_EVIDENCE_DIR)await writeFile(join(process.env.ATLAS_LABEL_EVIDENCE_DIR,"collision-"+scenario+".png"),png);
  rows.push({mode:modes[scenario],...out});
 }
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify(rows,null,2));
}finally{
 await browser?.close();await rm(profile,{recursive:true,force:true});server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
}
