import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {firefox} from 'playwright';
import {build} from 'esbuild';
const {outputFiles:[{contents:bundle}]}=await build({
 stdin:{contents:"export {drawFlatTextLabels} from './styles/flat-labels.mjs';",resolveDir:process.cwd()},
 format:'esm',bundle:true,write:false,logLevel:'silent',
});
const font=await readFile(new URL('../tests/fixtures/mongolian-font/mongolian-400-018.woff2',import.meta.url));
let server=createServer((req,res)=>{
 const [type,body]=req.url==='/layout.mjs'?['text/javascript',bundle]:req.url==='/font.woff2'
 ?['font/woff2',font]:['text/html','<canvas id="map" width="430" height="330"></canvas>'];
 res.writeHead(200,{'content-type':type}).end(body);
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await firefox.launch({timeout:15000,headless:true,executablePath:process.env.FIREFOX_EXECUTABLE});
 const pg=await browser.newPage({viewport:null});
 await pg.goto('http://127.0.0.1:'+server.address().port);
 const results=await pg.evaluate(async()=>{
  const {drawFlatTextLabels}=await import('/layout.mjs');
  const font=await new FontFace('Atlas Station Mongolian','url(/font.woff2)').load();
  document.fonts.add(font);
  const px=215,py=180,size=20, p='ᠲᠠᠪᠠᠨ', short='Таван', long='Таван шар Улаанбаатар';
  const matrix=[
    ['vert only',p],['inline short',short+' '+p],['inline long',long+' '+p],
    ['inline reverse',p+' '+long],['row short',short+'\n'+p],['row long',long+'\n'+p],
    ['row reverse',p+'\n'+long],['extra horizontal row',long+'\n'+short+'\n'+p],
  ];
  const context=document.querySelector('canvas').getContext('2d',{willReadFrequently:true});
  let origin=[],hits=[];
  const original=context.fillText.bind(context);
  context.fillText=function(text,x,y){
   if(/[\u1820-\u18aa]/u.test(text)){
    const pt=this.getTransform().transformPoint({x,y});origin.push([pt.x,pt.y]);this.fillStyle='#006d00';
   }else this.fillStyle='#4033b0';
   return original(text,x,y);
  };
  return [['station-major-6-names','node-1'],['station-stations-normal-names','node-1-train-train-station']].flatMap(([groupId,objectId])=>['bottom','top','left','right'].flatMap(anchor=>matrix.map(([test,label])=>{
   origin=[];hits=[];context.clearRect(0,0,430,330);
   const fixture={label,px,py,size,variable:[anchor],radial:.4,maxWidth:12,opacity:1,
    haloWidth:0,color:'#000',padding:0,feature:{id:1,properties:{id:objectId}}};
   const draws=drawFlatTextLabels(context,{width:430,height:330},[{id:groupId,candidates:[fixture]}],{
    getMongolianFont:()=>size+'px "Atlas Station Mongolian"',onSymbol:(_,f,rects)=>hits.push(...rects),
   });
   const data=context.getImageData(0,0,430,330).data;
   let x0=430,y0=330,x1=-1,y1=-1,count=0;
   for(let y=0;y<330;y++)for(let x=0;x<430;x++){
    const i=4*(y*430+x);if(data[i+3]>100&&data[i+1]>70&&data[i]<10&&data[i+2]<10){
     x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);count++;
    }
   }
   return {groupId,anchor,test,draws:draws.get(groupId),count,relativeInk:[x0-px,y0-py,x1-px,y1-py],
     relativeOrigin:origin.map(([x,y])=>[x-px,y-py]),hitCount:hits.length};
  })));
 });
 assert.equal(results.length,64);
 if(process.argv.includes('--measure'))console.log(JSON.stringify(results,null,2));
 for(const groupId of ['station-major-6-names','station-stations-normal-names'])for(const anchor of ['top','bottom','left','right']){
  const cases=results.filter(row=>row.anchor===anchor&&row.groupId===groupId);
  const [control]=cases;
  assert.equal(cases.length,8);
  assert.ok(control.count>0,anchor+' must paint the standalone traditional label');
  for(const row of cases){
   const problem=groupId+' '+anchor+' '+row.test;
   assert.equal(row.draws,1,problem+' places exactly one station label');
   assert.equal(row.relativeOrigin.length,1,problem+' draws one traditional column');
   assert.deepEqual(row.relativeOrigin,control.relativeOrigin,problem+' anchors as the standalone column');
   assert.deepEqual(row.relativeInk,control.relativeInk,problem+' paints at the same pixels');
   assert.equal(row.count,control.count,problem+' retains the same painted ink');
  }
 }
 if(!process.argv.includes('--measure'))console.log('Painted station-script anchors verified: 64 Firefox Canvas cases');
}finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
