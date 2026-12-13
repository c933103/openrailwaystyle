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

const motion=process.env.ATLAS_MOTION==="1";
const alternate=process.env.ATLAS_SECOND_SITE==='1';
const [word,short,long,id]=alternate?['ᠳᠠᠷᠬᠠᠨ','Дархан','Дархан хот өртөө',1173041]:['ᠲᠠᠪᠠᠨ','Таван','Таван шар Улаанбаатар',566997277];
const plain=process.env.ATLAS_SINGLE_TEXT==='1';
const anchors=(process.env.ATLAS_ANCHOR||'left,top').split(',');
assert.ok(anchors.every(a=>['top','left','right','bottom'].includes(a)));
const radius=Number(process.env.ATLAS_MARKER_RADIUS??4), stroke=Number(process.env.ATLAS_MARKER_STROKE??0);
const texts=[['',''],[short+' ',''],[long+' ',''],['',' '+long],[long+'\n'+short+'\n',''],[short+' ',' '+short]];
const center=alternate?[104.04,49.50]:[106.908,47.908], width=820,height=550,zoom=alternate?14:10;
const camera=flatCamera({center,width,height,zoom});
const coordinate=camera.unproject([420,276]);
const rings=[camera.unproject([160,276]),camera.unproject([680,276])];
const index=texts.map(([prefix,suffix])=>geojsonvt({type:'FeatureCollection',features:[
 {type:'Feature',id,properties:{id:'node-'+id,...(plain?{name:prefix+word+suffix}:{prefix,suffix,native:word}),role:'station',feature:'station'},geometry:{type:'Point',coordinates:coordinate}},
 {type:'Feature',id:32,properties:{role:'rail'},geometry:{type:'LineString',coordinates:rings}},
]},{extent:4096,indexMaxZoom:zoom}));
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
 metadata:{'atlas:semantics-version':1,'atlas:localize':plain,'atlas:group':process.env.ATLAS_NONSTATION==='1'?'fixture':'stations','atlas:settings':['stations'],'atlas:fixture-marker-outer-radius':radius+stroke},
 layout:{'text-field':plain?'':['format',['get','prefix'],{'text-color':'#8053ee'},['get','native'],{'text-color':'#27ff7a'},['get','suffix'],{'text-color':'#8053ee'}],'text-font':['Noto Sans Regular'],'text-size':20,'text-variable-anchor':anchors,'text-radial-offset':.8,'text-padding':0},
 filter:['==',['get','role'],'station'],paint:{'text-color':'#27ff7a'}};
const rail={type:'line',id:'fixture-rail',source:'stationScriptFixture','source-layer':'fixture_labels',
 filter:['==',['get','role'],'rail'],paint:{'line-color':'#13b9f1','line-width':4}};
const point={type:'circle',id:'fixture-stop',source:'stationScriptFixture','source-layer':'fixture_labels',
 filter:['==',['get','role'],'station'],paint:{'circle-color':'#e31747','circle-radius':radius,'circle-stroke-width':stroke,'circle-stroke-color':'#e31747','circle-opacity':radius?1:0}};
let scenario=0;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(updated&&path===vendorPath)return res.writeHead(200,{'content-type':'text/javascript'}).end(updated);
 if(updated&&path==='/map-controls.mjs')return res.writeHead(200,{'content-type':'text/javascript'}).end(controls.replace(baselineSha,sha(updated)));
 if(path==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
 if(path==='/world.style.json'){
  const style={...baseStyle,sources:{...baseStyle.sources,stationScriptFixture:{type:'vector',tiles:[origin+'/fixture_labels/{z}/{x}/{y}'],minzoom:zoom,maxzoom:zoom}},
   layers:[...baseStyle.layers,rail,point,...(scenario===texts.length?[]:[layer])]};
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
 async function sample(stage){
  let m;
  for(let attempt=0;attempt<12;attempt++){
   const screenshot=await page.locator('canvas.maplibregl-canvas').screenshot({timeout:5000});
   if(process.env.ATLAS_LABEL_EVIDENCE_DIR)await writeFile(join(process.env.ATLAS_LABEL_EVIDENCE_DIR,"station-"+scenario+(stage==="initial"?"":"-"+stage)+".png"),screenshot);
   m=await page.evaluate(async url=>{
    const img=new Image();img.src=url;await img.decode();
    const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
    const ctx=c.getContext('2d');ctx.drawImage(img,0,0);const data=ctx.getImageData(0,0,c.width,c.height).data;
    const shift=(color,r,g,b)=>Math.hypot(color[0]-r,color[1]-g,color[2]-b);
    const colors={marker:[227,23,71],rail:[19,185,241],traditional:[39,255,122],horizontal:[128,83,238]};
    const counts=Object.fromEntries(Object.keys(colors).map(k=>[k,{n:0,x:0,y:0,minX:c.width,minY:c.height,maxX:-1,maxY:-1}]));
    for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
     const i=(y*c.width+x)*4;
     if(data[i+3]<100)continue;
     for(const [key,color] of Object.entries(colors))if(shift(color,data[i],data[i+1],data[i+2])<45){
      const b=counts[key];b.n++;b.x+=x;b.y+=y;b.minX=Math.min(b.minX,x);b.minY=Math.min(b.minY,y);b.maxX=Math.max(b.maxX,x);b.maxY=Math.max(b.maxY,y);
     }
    }
    const marker=counts.marker,traditional=counts.traditional,mx=marker.x/marker.n,my=marker.y/marker.n;
    const railAt=sign=>[-1,0,1].some(offset=>{
     const k=(c.width*Math.round(my+offset)+Math.round(mx+sign*10))*4;
     return shift(colors.rail,data[k],data[k+1],data[k+2])<45;
    });
    return {counts,mx,my,dx:traditional.x/traditional.n-mx,dy:traditional.y/traditional.n-my,
      verticalHeight:traditional.maxY-traditional.minY,verticalWidth:traditional.maxX-traditional.minX,
      onRail:railAt(-1)&&railAt(1)};
   },'data:image/png;base64,'+screenshot.toString('base64'));
   if(attempt===3)break;
   await page.waitForTimeout(200);
  }
  const native=await page.evaluate(async()=>{
    const {map}=await import(document.querySelector('script[type="module"]').src);
    const layer='station-integration-fixture-names';
    const hits=map.getLayer(layer)?map.queryRenderedFeatures({layers:[layer]}).length:0;
    const manager=map.style.placement??map.style._placement;
    return {anchors:Object.values(manager?.variableOffsets??{}).map(v=>v.anchor),hits};
  });
  assert.ok(m.counts.rail.n>=100 && (!radius||m.counts.marker.n>=12),JSON.stringify(m));
  return {scenario,stage,...m,native};
 }
 for(scenario=0;scenario<=texts.length;scenario++){
  await page.goto(url.replace('/?', '/?probe='+scenario+'&'));
  const canvas=page.locator('canvas.maplibregl-canvas');
  await canvas.waitFor({timeout:14000}).catch(async e=>{ console.error("status",await page.locator("#map-status").textContent({timeout:2500}).catch(()=>""),await page.url());throw e; });
  if(await page.locator('#controls').isVisible())await page.locator('#collapse').click();
  receipts.push(await sample('initial'));
  if(motion && [0,1,texts.length].includes(scenario)){
   const begin=await page.evaluate(async()=>{const {map}=await import(document.querySelector('script[type="module"]').src);return [map.getCenter().toArray(),map.getZoom()];});
   await page.evaluate(async()=>{const {map}=await import(document.querySelector('script[type="module"]').src);map.panBy([24,-18],{duration:0});});
   receipts.push(await sample('pan'));
   await page.evaluate(async()=>{const {map}=await import(document.querySelector('script[type="module"]').src);map.jumpTo({zoom:map.getZoom()+0.25});});
   receipts.push(await sample('fractional'));
   await page.evaluate(async ([center,zoom])=>{const {map}=await import(document.querySelector('script[type="module"]').src);map.jumpTo({center,zoom});},begin);
   receipts.push(await sample('return'));
  }
 }
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify(receipts,null,2));
 const baseline=receipts[0],shift=receipts.slice(1,-1).map(r=>[r.dx-baseline.dx,r.dy-baseline.dy]);
 if(!plain&&process.env.ATLAS_EXPECT_FIXED==='1')assert.ok(shift.every(pair=>pair.every(v=>Math.abs(v)<1)), 'found residual placement drift: '+JSON.stringify(shift));
}finally{
 await browser?.close();await rm(profile,{recursive:true,force:true});server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
}
