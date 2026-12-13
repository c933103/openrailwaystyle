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
import {build} from 'esbuild';
import {flatCamera} from '../../../styles/flat-camera.mjs';

const alternate=process.env.ATLAS_SECOND_SITE==='1';
const [seedWord,short,long,id]=alternate?['ᠳᠠᠷᠬᠠᠨ','Дархан','Дархан хот өртөө',1173041]:['ᠲᠠᠪᠠᠨ','Таван','Таван шар Улаанбаатар',566997277];
const mode=process.env.ATLAS_NATIVE_CASE||'punct';
const word=({
  mvs:'ᠠᠨ\u180Eᠠ',
  legacy:'ᠲᠠᠪ\u202Fᠠᠨ',
  plain:seedWord+' ᠱᠠᠷ',
  punct:seedWord+'᠂ ᠱᠠᠷ᠃',
  digits:seedWord+' ᠑᠒ ᠱᠠᠷ',
  mixed:seedWord+' 12 ᠱᠠᠷ',
})[mode];
assert.ok(word);
const plain=process.env.ATLAS_SINGLE_TEXT==='1';
const anchors=(process.env.ATLAS_ANCHOR||'top').split(',');
assert.ok(anchors.every(a=>['top','left','right','bottom'].includes(a)));
const radius=Number(process.env.ATLAS_MARKER_RADIUS??4),stroke=Number(process.env.ATLAS_MARKER_STROKE??0);
const texts=[['',''],[short+' ',''],[long+' ',''],['',' '+long],[long+'\n'+short+'\n','']];
const center=alternate?[104.04,49.50]:[106.908,47.908], width=820,height=550,zoom=alternate?14:10;
const camera=flatCamera({center,width,height,zoom});
const markerX=process.env.ATLAS_CANVAS_X?Number(process.env.ATLAS_CANVAS_X):process.env.ATLAS_CANVAS_EDGE==='1'?95:420;
const markerY=Number(process.env.ATLAS_CANVAS_Y??276);
const coordinate=camera.unproject([markerX,markerY]);
const rings=[camera.unproject([Math.min(160,markerX-24),markerY]),camera.unproject([Math.max(680,markerX+24),markerY])];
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
const overrides=new Map();
if(process.env.ATLAS_CANVAS_OVERRIDE){
 const output=await build({entryPoints:['styles/flat-browser.mjs'],bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof',write:false,plugins:[{
  name:'test-only-canvas-source',setup(b){b.onLoad({filter:/[\\/](flat-labels|flat-mongolian-label)\.mjs$/},async args=>{
   const name=args.path.split('/').at(-1);
   return {contents:await readFile(join(process.env.ATLAS_CANVAS_OVERRIDE,name),'utf8'),loader:'js',resolveDir:join(process.cwd(),'styles')};
  });}
 }]});
 overrides.set('/vendor/flat-browser.js',output.outputFiles[0].contents);
}
const preview=createPreviewServer({root:'styles'});
const layer={type:'symbol',id:process.env.ATLAS_CANVAS_CONTROL==='1'?'fixture-mixed-names':'station-integration-fixture-names',source:'stationScriptFixture','source-layer':'fixture_labels',
 // Plain starts with an empty text-field: obtaining any name requires the
 // real app localization machinery. The tinted arm exists only to identify ink.
 metadata:{'atlas:semantics-version':1,'atlas:localize':plain,'atlas:group':process.env.ATLAS_NONSTATION==='1'?'fixture':'stations','atlas:settings':['stations'],'atlas:fixture-marker-outer-radius':radius+stroke},
 layout:{'text-field':plain?'':['format',['get','prefix'],{'text-color':'#8053ee'},['get','native'],{'text-color':'#27ff7a'},['get','suffix'],{'text-color':'#8053ee'}],'text-font':['Noto Sans Regular'],'text-size':20,'text-max-width':Number(process.env.ATLAS_MAX_EM??1.2),'text-variable-anchor':anchors,'text-radial-offset':.8,'text-padding':0},
 filter:['==',['get','role'],'station'],paint:{'text-color':'#27ff7a'}};
const rail={type:'line',id:'fixture-rail',source:'stationScriptFixture','source-layer':'fixture_labels',
 filter:['==',['get','role'],'rail'],paint:{'line-color':'#13b9f1','line-width':4}};
const point={type:'circle',id:'fixture-stop',source:'stationScriptFixture','source-layer':'fixture_labels',
 filter:['==',['get','role'],'station'],paint:{'circle-color':'#e31747','circle-radius':radius,'circle-stroke-width':stroke,'circle-stroke-color':'#e31747'}};
let scenario=0, overrideResponses=0;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(overrides.has(path)){overrideResponses++;return res.writeHead(200,{'content-type':'text/javascript'}).end(overrides.get(path));}
 if(updated&&path===vendorPath)return res.writeHead(200,{'content-type':'text/javascript'}).end(updated);
 if(updated&&path==='/map-controls.mjs')return res.writeHead(200,{'content-type':'text/javascript'}).end(controls.replace(baselineSha,sha(updated)));
 if(path==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
 if(path==='/world.style.json'){
  const style={...baseStyle,sources:{...baseStyle.sources,stationScriptFixture:{type:'vector',tiles:[origin+'/fixture_labels/{z}/{x}/{y}'],minzoom:zoom,maxzoom:zoom}},
   layers:[...baseStyle.layers,rail,point,scenario===texts.length?{...layer,filter:['==',['get','role'],'unused']} :layer]};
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
const fixtureEvidence={outsideBrowserRequests:0};
const profile=await mkdtemp(join(tmpdir(),'atlas-station-app-620-'));
const receipts=[];
let browser;
try{
 browser=await launchBrowser(process.env.FIREFOX_EXECUTABLE?{engine:'firefox',executablePath:process.env.FIREFOX_EXECUTABLE}:{executablePath:process.env.CHROMIUM_EXECUTABLE});
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,serviceWorkers:'block'});
 await context.addInitScript(()=>{
   localStorage.setItem('atlas_disable_webgl','1');
   const P=CanvasRenderingContext2D.prototype, clear=P.clearRect, fill=P.fillText, stroke=P.stroke;
   P.stroke=function(...a){if(this.canvas.matches('canvas.atlas-flat-preview')&&this.strokeStyle==='#13b9f1')window.railDrawn=true;return stroke.apply(this,a);};
   window.nameFrame=[];window.nameFrames=[];
   P.clearRect=function(...a){if(this.canvas.matches('canvas.atlas-flat-preview')){
      if(window.nameFrame.length){window.nameFrames.push(window.nameFrame);if(window.nameFrames.length>40)window.nameFrames.shift();}
      window.nameFrame=[];
   }return clear.apply(this,a);};
   P.fillText=function(text,x,y,...a){if(this.canvas.matches('canvas.atlas-flat-preview')&&this.fillStyle==='#27ff7a'){
     const t=this.getTransform();
     const tm=this.measureText(text);
     window.nameFrame.push({text,advance:tm.width,rotated:Math.abs(t.b)>0.5,x:t.a*x+t.c*y+t.e,y:t.b*x+t.d*y+t.f,font:this.font,fill:this.fillStyle});
   }return fill.call(this,text,x,y,...a);};
 });
 await installEmptyMapProviders(context,origin+'/',{firstParty:'network'});
 const page=await context.newPage(), errors=[];
 await context.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin===origin)return route.fallback();fixtureEvidence.outsideBrowserRequests++;return route.abort();});
 page.on("pageerror",e=>errors.push(e.message));
 const url=origin+'/?mode=infrastructure&relief=0&names=1&stations=1&transport=0&destinations=0&constraints=0#'+zoom+'/'+center[1]+'/'+center[0];
 for(scenario=0;scenario<=texts.length;scenario++){
   await page.goto(url.replace('/?', '/?probe='+scenario+'&'));
   const canvas=page.locator('canvas.atlas-flat-preview');
   await canvas.waitFor({timeout:12000});
   if(await page.locator('#controls').isVisible())await page.locator('#collapse').click();
   if(scenario<texts.length&&process.env.ATLAS_CANVAS_SUPPRESS!=='1')await page.waitForFunction(()=>window.nameFrame.some(x=>x.rotated),null,{timeout:8000});
   await page.waitForFunction(()=>window.nameFrame.length||window.railDrawn,{},{timeout:8000});
   await page.waitForTimeout(250);
   const screenshot=await canvas.screenshot();
   const frame=await page.evaluate(()=>window.nameFrame);
   if(scenario===texts.length)assert.equal(frame.length,0,'local no-label control');
   else if(process.env.ATLAS_CANVAS_SUPPRESS!=='1')assert.ok(frame.some(x=>x.rotated));
   if(process.env.ATLAS_LABEL_EVIDENCE_DIR)await writeFile(join(process.env.ATLAS_LABEL_EVIDENCE_DIR,"station-"+scenario+".png"),screenshot);
   const markerFrom=async image=>page.evaluate(async url=>{
      const im=new Image();im.src=url;await im.decode();const cv=document.createElement('canvas');
      cv.width=im.naturalWidth;cv.height=im.naturalHeight;const q=cv.getContext('2d');q.drawImage(im,0,0);const d=q.getImageData(0,0,cv.width,cv.height).data;
      let n=0,x=0,y=0,rail=0;for(let i=0;i<d.length;i+=4){if(Math.hypot(d[i]-227,d[i+1]-23,d[i+2]-71)<28){n++;x+=(i/4)%cv.width;y+=Math.floor(i/4/cv.width);}
      if(Math.hypot(d[i]-19,d[i+1]-185,d[i+2]-241)<28)rail++;}
      return {n,x:x/n,y:y/n,rail};
   },'data:image/png;base64,'+image.toString('base64'));
   const marker=await markerFrom(screenshot);
   assert.ok(marker.n>=12&&marker.rail>=100,JSON.stringify(marker));
   const motion=[];
   if(scenario===0 && markerY===497){
     const box=await canvas.boundingBox();
     for(const [key,from,to] of [['in',315,215],['return',215,315]]){
       await page.mouse.move(box.x+340,box.y+from);
       await page.mouse.down();
       await page.mouse.move(box.x+340,box.y+to,{steps:12});
       await page.mouse.up();
       await page.waitForTimeout(350);
       const image=await canvas.screenshot();
       if(process.env.ATLAS_LABEL_EVIDENCE_DIR)await writeFile(join(process.env.ATLAS_LABEL_EVIDENCE_DIR,"motion-"+key+".png"),image);
       motion.push({key,marker:await markerFrom(image),frame:await page.evaluate(()=>window.nameFrame)});
     }
   }
   receipts.push({scenario,text:scenario<texts.length?texts[scenario][0]+word+texts[scenario][1]:null,frame,marker,motion});
 }
 assert.deepEqual(errors,[]);
 if(overrides.size)assert.ok(overrideResponses>=1);
 console.error(JSON.stringify({...fixtureEvidence,overrideResponses}));
 console.log(JSON.stringify(receipts,null,2));

}finally{
 await browser?.close();await rm(profile,{recursive:true,force:true});server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
}
