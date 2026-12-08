import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {firefox} from 'playwright';
import geojsonvt from 'geojson-vt';
import {createPreviewServer} from '../../../scripts/serve.mjs';
import {installEmptyMapProviders} from '../../../scripts/browser-renderer-fixture.mjs';
import {ormVectorFixture} from '../../../scripts/orm-vector-fixture.mjs';
import {flatCamera} from '../../../styles/flat-camera.mjs';

const word='ᠲᠠᠪᠠᠨ', short='Таван',long='Таван шар Улаанбаатар',id=566997277;
const texts=[word,short+' '+word,long+' '+word,word+' '+long,long+'\n'+short+'\n'+word];
const center=[106.908,47.908], width=820,height=550,zoom=10;
const camera=flatCamera({center,width,height,zoom});
const coordinate=camera.unproject([420,276]);
const rings=[camera.unproject([160,276]),camera.unproject([680,276])];
const index=texts.map(name=>geojsonvt({type:'FeatureCollection',features:[
 {type:'Feature',id,properties:{id:'node-'+id,name,role:'station',feature:'station'},geometry:{type:'Point',coordinates:coordinate}},
 {type:'Feature',id:32,properties:{role:'rail'},geometry:{type:'LineString',coordinates:rings}},
]},{extent:4096,indexMaxZoom:10}));
const woff=await readFile('tests/fixtures/mongolian-font/mongolian-400-018.woff2');
const baseStyle=JSON.parse(await readFile('styles/world.style.json','utf8'));
const html=await readFile('styles/index.html');
const preview=createPreviewServer({root:'styles'});
const layer={type:'symbol',id:'station-integration-fixture-names',source:'stationScriptFixture','source-layer':'fixture_labels',
 layout:{'text-field':['get','name'],'text-size':20,'text-variable-anchor':['top'],'text-radial-offset':.8,'text-padding':0,'text-halo-width':0},
 filter:['==',['get','role'],'station'],paint:{'text-color':'#27ff7a'}};
delete layer.layout['text-halo-width'];
const rail={type:'line',id:'fixture-rail',source:'stationScriptFixture','source-layer':'fixture_labels',
 filter:['==',['get','role'],'rail'],paint:{'line-color':'#13b9f1','line-width':4}};
const point={type:'circle',id:'fixture-stop',source:'stationScriptFixture','source-layer':'fixture_labels',
 filter:['==',['get','role'],'station'],paint:{'circle-color':'#e31747','circle-radius':4}};
let scenario=0;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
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
 browser=await firefox.launchPersistentContext(profile,{headless:true,executablePath:process.env.FIREFOX_EXECUTABLE,
  viewport:null,serviceWorkers:'block',firefoxUserPrefs:{'webgl.disabled':true}});
 await installEmptyMapProviders(browser,origin+'/',{firstParty:'network'});
 await browser.addInitScript(()=>{
  window.stationInk=[];window.webgl=[];
  localStorage.setItem('atlas_disable_webgl','1');
  const context=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type,...options){
   if(type.startsWith('webgl'))window.webgl.push(type);
   return context.call(this,type,...options);
  };
  const draw=CanvasRenderingContext2D.prototype.fillText;
  const clear=CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect=function(...args){
   if(this.canvas.classList.contains('atlas-flat-preview'))window.stationInk=[];
   return clear.apply(this,args);
  };
  CanvasRenderingContext2D.prototype.fillText=function(text,x,y){
   if(this.canvas.classList.contains('atlas-flat-preview')&&this.fillStyle==='#27ff7a'){
    const t=this.getTransform(),p=t.transformPoint({x,y});
    window.stationInk.push({text,x:p.x,y:p.y,vertical:t.b>.9&&Math.abs(t.a)<.1});
   }
   return draw.call(this,text,x,y);
  };
 });
 const page=await browser.newPage(), errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 const url=origin+'/?mode=infrastructure&relief=0&names=1&stations=1&transport=0&destinations=0&constraints=0#'+zoom+'/'+center[1]+'/'+center[0];
 async function sample(stage){
  await page.waitForFunction(word=>window.stationInk.find(x=>x.text===word&&x.vertical),word,{timeout:14000});
  const i=await page.evaluate(word=>{
   const c=document.querySelector('canvas.atlas-flat-preview'),ctx=c.getContext('2d'),data=ctx.getImageData(0,0,c.width,c.height).data;
   let r=[0,0,0],b=0,g=0;
   for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
    const k=4*(y*c.width+x),[R,G,B,A]=[data[k],data[k+1],data[k+2],data[k+3]];
    if(A<100)continue;
    if(R>210&&G<48&&B>60&&B<97){r[0]+=x;r[1]+=y;r[2]++}
    if(R<37&&G>171&&B>218)b++;
    if(R<78&&G>210&&B>72&&B<170)g++;
   }
   const ink=window.stationInk.find(x=>x.text===word&&x.vertical);
   const mx=r[0]/r[2],my=r[1]/r[2];
   const at=(x,y)=>4*(Math.round(y)*c.width+Math.round(x));
   const onRail=sign=>[-1,0,1].some(offset=>{
    const i=at(mx+sign*12,my+offset);
    return data[i]<37&&data[i+1]>171&&data[i+2]>218;
   });
   let columnInk=0;
   for(let y=Math.max(0,Math.floor(ink.y));y<Math.min(c.height,Math.ceil(ink.y+30));y++)
    for(let x=Math.max(0,Math.floor(ink.x-9));x<Math.min(c.width,Math.ceil(ink.x+9));x++){
     const i=at(x,y);if(data[i]<78&&data[i+1]>210&&data[i+2]>72&&data[i+2]<170)columnInk++;
    }
   return {mx,my,ink,dx:ink.x-mx,dy:ink.y-my,markPixels:r[2],railPixels:b,glyphPixels:g,columnInk,
    alignedRail:onRail(-1)&&onRail(1),webgl:window.webgl.length};
  },word);
  assert.ok(i.railPixels>100&&i.markPixels>15&&i.glyphPixels>50&&i.columnInk>30&&i.alignedRail&&i.webgl===0,JSON.stringify(i));
  return {scenario,stage,...i};
 }
 for(scenario=0;scenario<texts.length;scenario++){
  await page.goto(url.replace('/?', '/?probe='+scenario+'&'));
  const canvas=page.locator('canvas.atlas-flat-preview');
  await canvas.waitFor({timeout:14000}).catch(async e=>{ console.error("status",await page.locator("#map-status").textContent({timeout:2500}).catch(()=>""),await page.url());throw e; });
  if(await page.locator('#controls').isVisible())await page.locator('#collapse').click();
  receipts.push(await sample('initial'));
  if(scenario===0||scenario===texts.length-1){
   const before=receipts.at(-1),box=await canvas.boundingBox();
   await page.mouse.move(box.x+box.width*.55,box.y+box.height*.42);
   await page.mouse.down();await page.mouse.move(box.x+box.width*.63,box.y+box.height*.49,{steps:5});await page.mouse.up();
   await page.waitForFunction(before=>window.stationInk.some(x=>x.vertical&&Math.abs(x.x-before)>25),before.ink.x,{timeout:8000});
   receipts.push(await sample('pan'));
   const pan=receipts.at(-1);
   await page.mouse.move(box.x+box.width*.36,box.y+box.height*.45);await page.mouse.wheel(0,-115);
   await page.waitForFunction(before=>window.stationInk.some(x=>x.vertical&&Math.abs(x.x-before)>5),pan.ink.x,{timeout:8000});
   receipts.push(await sample('zoom'));
  }
 }
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify(receipts,null,2));
 const expected=receipts[0];
 for(const result of receipts){
  assert.ok(Math.abs(result.dx-expected.dx)<=1.5&&Math.abs(result.dy-expected.dy)<=1.5,'Column drift from rail stop: '+JSON.stringify(result));
 }
}finally{
 await browser?.close();await rm(profile,{recursive:true,force:true});server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
}
