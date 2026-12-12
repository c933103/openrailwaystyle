import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import geojsonvt from 'geojson-vt';
import {createPreviewServer} from './serve.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {flatCamera} from '../styles/flat-camera.mjs';
const center=[106.91,47.91],width=960,height=640,zoom=10;
const camera=flatCamera({center,width,height,zoom});
const word='ᠤᠯᠠᠭᠠᠨᠪᠠᠭᠠᠲᠤᠷ';
const point=(id,name,x,y)=>({type:'Feature',id,properties:{id:'node-'+id,osm_type:'node',osm_id:String(id),name,role:'stop',feature:'station'},geometry:{type:'Point',coordinates:camera.unproject([x,y])}});
const rail={type:'Feature',id:1,properties:{role:'rail'},geometry:{type:'LineString',coordinates:[[40,315],[920,315]].map(x=>camera.unproject(x))}};
const index=geojsonvt({type:'FeatureCollection',features:[rail,point(101,word,220,315),point(102,'Улаанбаатар '+word,480,315),point(103,word+' Таван шар Улаанбаатар',740,315)]},{extent:4096,indexMaxZoom:10});
const html=await readFile('styles/index.html'),woff=await readFile('tests/fixtures/mongolian-font/mongolian-400-018.woff2');
const base=JSON.parse(await readFile('styles/world.style.json','utf8')),preview=createPreviewServer({root:'styles'});
const source={source:'stationScriptFixture','source-layer':'fixture_labels'};
const layers=[
 {id:'fixture-rail',type:'line',...source,filter:['==',['get','role'],'rail'],paint:{'line-width':3,'line-color':'#ea0189'}},
 {id:'fixture-station-dot',type:'circle',...source,filter:['==',['get','role'],'stop'],paint:{'circle-radius':4,'circle-color':'#ff8105'}},
 {id:'station-provider-fixture-names',type:'symbol',...source,filter:['==',['get','role'],'stop'],layout:{'text-field':['get','name'],'text-size':20,'text-anchor':'bottom','text-offset':[0,-.6],'text-max-width':12,'text-padding':0},paint:{'text-color':'#27ff7a'}},
];
const substitute=process.env.ATLAS_BASE_BUNDLE?await readFile(process.env.ATLAS_BASE_BUNDLE):null;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 const send=(t,b)=>res.writeHead(200,{'content-type':t,'cache-control':'no-store'}).end(b);
 if(path==='/')return send('text/html',html);
 if(path==='/world.style.json')return send('application/json',JSON.stringify({...base,sources:{...base.sources,stationScriptFixture:{type:'vector',tiles:[origin+'/fixture_labels/{z}/{x}/{y}'],minzoom:10,maxzoom:10}},layers:[...base.layers,...layers]}));
 if(path.startsWith('/fixture_labels/')){const t=ormVectorFixture(path,{fixture_labels:index});return send(t.contentType,t.body)}
 if(path==='/fonts/world-v1/index.json')return send('application/json',JSON.stringify({families:{mongolian:{400:[24]}}}));
 if(path==='/fonts/world-v1/mongolian-400-018.woff2')return send('font/woff2',woff);
 if(substitute&&path==='/vendor/flat-browser.js')return send('text/javascript',substitute);
 return preview.emit('request',req,res);
});
await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-background-networking']});
 const ctx=await browser.newContext({viewport:{width,height},serviceWorkers:'block'});
 await installEmptyMapProviders(ctx,origin+'/',{firstParty:'network'});
 const page=await ctx.newPage();
 await page.addInitScript(()=>{
  localStorage.setItem('atlas_disable_webgl','1');
  window.labels=[];const proto=CanvasRenderingContext2D.prototype,{fillText,clearRect}=proto;
  proto.clearRect=function(...xs){if(this.canvas.classList.contains('atlas-flat-preview'))window.labels=[];return clearRect.apply(this,xs)};
  proto.fillText=function(text,x,y){if(this.canvas.classList.contains('atlas-flat-preview')&&this.fillStyle==='#27ff7a'){
   const m=this.getTransform(),p=m.transformPoint({x,y});const vertical=m.b>.9&&Math.abs(m.a)<.1;window.labels.push({text,x:p.x,y:p.y,vertical});
   if(vertical){this.save();this.fillStyle='#14e6e9';const ret=fillText.call(this,text,x,y);this.restore();return ret}}
   return fillText.call(this,text,x,y);
  };
 });
 await page.goto(origin+'/?mode=infrastructure&relief=0&names=1&stations=1&transport=0&destinations=0&constraints=0#'+zoom+'/'+center[1]+'/'+center[0]);
 await page.locator('canvas.atlas-flat-preview').waitFor();
 const measure=async(nominal)=>page.evaluate(({nominal,word})=>{
  const c=document.querySelector('canvas.atlas-flat-preview'),ctx=c.getContext('2d'),d=ctx.getImageData(0,0,c.width,c.height).data;
  return nominal.map((x,i)=>{
   const min=x-105,max=x+105,markers=[],rails=[],glyph=[];
   for(let y=90;y<490;y++)for(let x=Math.max(0,min);x<Math.min(c.width,max);x++){
    const j=(c.width*y+x)*4;const [r,g,b]=[d[j],d[j+1],d[j+2]];
    if(r>250&&g>=120&&g<142&&b<16)markers.push([x,y]);
    if(r>224&&r<244&&g<12&&b>128&&b<145)rails.push([x,y]);
    if(r<36&&g>214&&g<240&&b>215&&b<245)glyph.push([x,y]);
   }
   const mean=(a,coord)=>a.reduce((s,x)=>s+x[coord],0)/a.length;
   const mx=mean(markers,0),my=mean(markers,1);
   const xs=glyph.map(x=>x[0]),ys=glyph.map(x=>x[1]);
   const col=window.labels.find(q=>q.vertical&&q.text.includes(word)&&q.x>=min&&q.x<max);
   return {marker:[mx,my],markerCount:markers.length,railRow:mean(rails,1),inkCount:glyph.length,inkBounds:glyph.length?[Math.min(...xs)-mx,Math.min(...ys)-my,Math.max(...xs)-mx,Math.max(...ys)-my]:null,
    offset:col?[col.x-mx,col.y-my]:null};
  });
 },{nominal,word});
 await page.waitForFunction(()=>window.labels.filter(x=>x.vertical).length>=3,{},{timeout:15000});
 const initial=await measure([220,480,740]);
 const box=await page.locator('canvas.atlas-flat-preview').boundingBox();
 await page.mouse.move(box.x+450,box.y+485);await page.mouse.down();await page.mouse.move(box.x+503,box.y+485,{steps:6});await page.mouse.up();
 await page.waitForFunction(old=>window.labels.some(x=>x.vertical&&Math.abs(x.x-old-53)<3),initial[0].marker[0]+initial[0].offset[0],{timeout:5000});
 const afterPan=await measure([273,533,793]);
 await writeFile(process.argv[2],JSON.stringify({browser:browser.version(),substitute:!!substitute,initial,afterPan},null,2)+'\n');
 for(const rows of [initial,afterPan])for(const [i,r] of rows.entries()){
  assert.ok(r.markerCount>15&&r.inkCount>30&&r.offset,`real marker and caption ink ${i}`);
  assert.ok(Math.abs(r.marker[1]-r.railRow)<1.5,`station ${i} lies on rendered rail`);
  assert.ok(r.inkBounds.every((x,k)=>Math.abs(x-rows[0].inkBounds[k])<=1.5),`station ${i} relative ink bounds: ${JSON.stringify(rows)}`);
  assert.ok(r.offset.every((x,k)=>Math.abs(x-rows[0].offset[k])<=1.5),`station ${i} offset follows its stop, not companion text: ${JSON.stringify(rows)}`);
 }
}finally{await browser?.close();server.closeAllConnections();server.close()}
