import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {patchStationComposition} from './native-station-compose.mjs';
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
const texts=[['',''],[short+' ',''],[long+' ',''],['',' '+long],[long+'\n'+short+'\n','']];
const center=[106.908,47.908], width=820,height=550,zoom=10;
const camera=flatCamera({center,width,height,zoom});
const coordinate=camera.unproject([420,276]);
const rings=[camera.unproject([160,276]),camera.unproject([680,276])];
const index=texts.map(([prefix,suffix])=>geojsonvt({type:'FeatureCollection',features:[
 {type:'Feature',id,properties:{id:'node-'+id,prefix,suffix,native:word,role:'station',feature:'station'},geometry:{type:'Point',coordinates:coordinate}},
 {type:'Feature',id:32,properties:{role:'rail'},geometry:{type:'LineString',coordinates:rings}},
]},{extent:4096,indexMaxZoom:10}));
const woff=await readFile('tests/fixtures/mongolian-font/mongolian-400-018.woff2');
const baseStyle=JSON.parse(await readFile('styles/world.style.json','utf8'));
const html=await readFile('styles/index.html');
const bundlePath='styles/vendor/maplibre-gl-5.24.0-atlas.7.js';
const stockBundle=await readFile(bundlePath,'utf8');
const expected='270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038';
assert.equal(createHash('sha256').update(stockBundle).digest('hex'),expected);
const patched=process.argv.includes('--patched');
const motion=process.argv.includes('--motion');
const experiment=patched?patchStationComposition(stockBundle):null;
const rendererDigest=experiment&&createHash('sha256').update(experiment).digest('hex');
const fixtureControls=patched&&(await readFile('styles/map-controls.mjs','utf8')).replace(expected,rendererDigest);

const preview=createPreviewServer({root:'styles'});
const layer={type:'symbol',id:'station-integration-fixture-names',source:'stationScriptFixture','source-layer':'fixture_labels',
 // The app ordinarily replaces station text fields with its language expression.
 // This fixture supplies already localized sections to distinguish actual ink.
 metadata:{'atlas:semantics-version':1,'atlas:localize':false,'atlas:group':'stations','atlas:settings':['stations']},
 layout:{'text-field':['format',['get','prefix'],{'text-color':'#8053ee'},['get','native'],{'text-color':'#27ff7a'},['get','suffix'],{'text-color':'#8053ee'}],'text-font':['Noto Sans Regular'],'text-size':20,'text-variable-anchor':['top'],'text-radial-offset':.8,'text-padding':0},
 filter:['==',['get','role'],'station'],paint:{'text-color':'#27ff7a'}};
const rail={type:'line',id:'fixture-rail',source:'stationScriptFixture','source-layer':'fixture_labels',
 filter:['==',['get','role'],'rail'],paint:{'line-color':'#13b9f1','line-width':4}};
const point={type:'circle',id:'fixture-stop',source:'stationScriptFixture','source-layer':'fixture_labels',
 filter:['==',['get','role'],'station'],paint:{'circle-color':'#e31747','circle-radius':4}};
let scenario=0;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;

 if(experiment&&path==='/vendor/maplibre-gl-5.24.0-atlas.7.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(experiment);
 if(experiment&&path==='/map-controls.mjs')return res.writeHead(200,{'content-type':'text/javascript'}).end(fixtureControls);
 if(path==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
 if(path==='/world.style.json'){
  const style={...baseStyle,sources:{...baseStyle.sources,stationScriptFixture:{type:'vector',tiles:[origin+'/fixture_labels/{z}/{x}/{y}'],minzoom:10,maxzoom:10}},
   layers:[...baseStyle.layers,rail,point,layer]};
  return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(style));
 }
 if(path.startsWith('/fixture_labels/')){
  const tile=ormVectorFixture(path,{fixture_labels:index[scenario]});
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
 browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE, args: process.env.ATLAS_LOCAL_CHROMIUM ? ['--no-zygote','--single-process','--in-process-gpu','--use-gl=angle'] : []});
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1});
 await installEmptyMapProviders(context,origin+'/',{firstParty:'network'});
 const page=await context.newPage(), errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 const url=origin+'/?mode=infrastructure&relief=0&names=1&stations=1&transport=0&destinations=0&constraints=0#'+zoom+'/'+center[1]+'/'+center[0];
 async function sample(stage){
  const expected = await page.evaluate(c => {
    const p=window.stationFixtureMap.project(c);
    return {x:p.x,y:p.y};
  },coordinate);
  const current = v => v.onRail && v.counts.marker.n >= 12 && v.counts.rail.n >= 100 &&
    v.counts.traditional.n >= 30 && v.verticalHeight > v.verticalWidth &&
    Math.abs(v.mx-expected.x)<2.1 && Math.abs(v.my-expected.y)<2.1;
  let screenshot;
  let m;
  for(let attempt=0;attempt<12;attempt++){
   screenshot=await page.locator('canvas.maplibregl-canvas').screenshot({timeout:5000});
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
   if(current(m))break;
   await page.waitForTimeout(300);
  }
  assert.ok(current(m),JSON.stringify({scenario,stage,expected,m}));
  if(process.env.ATLAS_LABEL_EVIDENCE_DIR)
   await writeFile(join(process.env.ATLAS_LABEL_EVIDENCE_DIR,`station-${scenario}-${stage}.png`),screenshot);
  assert.ok(scenario===0||m.counts.horizontal.n>=20,'horizontal companion did not paint');
  return {scenario,stage,expected,inkCenterX:(m.counts.traditional.minX+m.counts.traditional.maxX)/2-m.mx,...m};
 }
 for(scenario=0;scenario<texts.length;scenario++){
  await page.goto(url.replace('/?', '/?probe='+scenario+'&'));
  const canvas=page.locator('canvas.maplibregl-canvas');
  await canvas.waitFor({timeout:14000}).catch(async e=>{ console.error("status",await page.locator("#map-status").textContent({timeout:2500}).catch(()=>""),await page.url());throw e; });
  if(await page.locator('#collapse').isVisible())await page.locator('#collapse').click();
  await page.evaluate(async()=>{
   window.stationFixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;
  });
  receipts.push(await sample('initial'));
  if(motion){
   const shifted=camera.unproject([Math.round(width/2)+53,Math.round(height/2)+32]);
   async function remap(stage,operation){
    await page.evaluate(async({operation,center,shifted,zoom})=>{
     const map=window.stationFixtureMap;
     if(operation==='pan') map.jumpTo({center:shifted,zoom});
     if(operation==='zoom') map.jumpTo({center:shifted,zoom:zoom+.55});
     if(operation==='reverse'){
      map.jumpTo({center:shifted,zoom:zoom+.82});
      map.jumpTo({center,zoom:zoom+.12});
      map.jumpTo({center,zoom});
     }
     await new Promise(resolve=>{
      map.once('render',resolve);map.triggerRepaint();
     });
    },{operation,center,shifted,zoom});
    receipts.push(await sample(stage));
   }
   await remap('pan','pan');
   await remap('fractional','zoom');
   await remap('rapid-return','reverse');
  }
 }
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify(receipts,null,2));
 const initial=receipts.filter(r=>r.stage==='initial');
 const baseline=initial[0],shift=initial.slice(1).map(r=>[r.dx-baseline.dx,r.dy-baseline.dy]);
 const perStage=Object.groupBy(receipts,r=>r.stage);
 const deviations=Object.fromEntries(Object.entries(perStage).map(([stage,r])=>[stage,
  Math.max(...r.map(x=>Math.max(Math.abs(x.dx-r[0].dx),Math.abs(x.dy-r[0].dy))))]));
 if(patched){
  assert.ok(shift.every(([x,y])=>Math.abs(x)<=1.5&&Math.abs(y)<=1.5),
    'a horizontal companion must not shift the Mongolian column: '+JSON.stringify(shift));
  assert.ok(Object.values(deviations).every(d=>d<=1.5),'bilingual motion drift: '+JSON.stringify(deviations));
  // The visibility test above also rules out a blank or incorrectly
  // projected station scoring well on alignment.
  assert.ok(receipts.every(r=>Math.abs(r.inkCenterX)<=2.5),
   'strict station-relative column center: '+JSON.stringify(receipts.map(r=>[r.scenario,r.stage,r.inkCenterX])));
  for(const {counts:{traditional,horizontal}} of receipts.filter(r=>r.scenario>0)){
   assert.ok(horizontal.minX>traditional.maxX,'bilingual text columns must not intersect');
  }
 } else assert.ok(shift.some(pair=>Math.abs(pair[0])>10)&&shift.some(pair=>Math.abs(pair[1])>8),
    'stock packed WebGL must reproduce x and y label drift on this baseline, '+JSON.stringify(shift));
 console.error(JSON.stringify({patched,rendererDigest,shift,deviations}));
}finally{
 await browser?.close();await rm(profile,{recursive:true,force:true});server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
}
