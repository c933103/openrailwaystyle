import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from '../../../scripts/browser.mjs';

const mapJs=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js');
const vendor=createHash('sha256').update(mapJs).digest('hex');
assert.equal(vendor,'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
const glyphs=await readFile('tests/fixtures/browser-glyphs/0-255.pbf');
const controller=await readFile(new URL('./ownership.mjs',import.meta.url));
const html='<!doctype html><style>body{margin:0}.staging{position:absolute;left:-2000px;width:640px;height:384px}</style><canvas id="front" width="640" height="384"></canvas><canvas id="negative" width="640" height="384"></canvas><script src="/renderer.js"></script>';
const requests=[];
const held=new Map();
const server=createServer((req,res)=>{
 const send=(status,mime,body)=>res.writeHead(status,{'content-type':mime,'cache-control':'no-store'}).end(body);
 if(req.url==='/')return send(200,'text/html',html);
 if(req.url==='/renderer.js')return send(200,'text/javascript',mapJs);
 if(req.url==='/ownership.mjs')return send(200,'text/javascript',controller);
 if(req.url.startsWith('/glyphs/'))return send(200,'application/x-protobuf',glyphs);
 if(['/tiles/outdated','/tiles/a','/tiles/b','/tiles/revised','/tiles/empty'].includes(req.url)){
  requests.push(req.url);
  return held.set(req.url, response=>send(response===null?503:200,'application/json',JSON.stringify(response)));
 }
 send(404,'text/plain','Unexpected fixture input');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const root='http://127.0.0.1:'+server.address().port;
let browser;
async function release(path,result){
 for(let i=0;i<250&&!held.has(path);i++)await new Promise(r=>setTimeout(r,12));
 assert.ok(held.has(path),'fixture never requested '+path);
 held.get(path)(result);held.delete(path);
}
try{
 browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
 const engine=browser.version(), results=[];
 for(const backend of ['webgl','canvas']){
  requests.length=0;
  const page=await browser.newPage({viewport:{width:656,height:800},deviceScaleFactor:1});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(root);
  const job=page.evaluate(async ({root,backend})=>{
   const {createOwnership}=await import('/ownership.mjs');
   const N={identity:'node-12',wrap:0}, r=createOwnership({locale:'mn'});
   const old={status:'ready',text:'Central',anchor:[-0.32,0],language:'mn'};
   const load=(key)=>fetch('/tiles/'+key).then(async res=>res.ok?await res.json():{status:'failed'});
   const cur=r.begin({...N,source:'curated'});r.settle(cur,old);
   const peek=()=>r.candidates(N.identity,0);
   const fallback=peek()[0];
   const peer={text:'Central',anchor:[-0.69,0],color:'#e5e400',rank:0};
   const make=(record,source)=>({...record,color:source==='provider'?'#f900ec':'#f57900',rank:1});
   const blocker={text:'Priority blocker',anchor:[0.32,0],color:'#1688fa',rank:0};
   const stockErrors=[];
   const front=document.querySelector('#front'), negative=document.querySelector('#negative');
   function colors(canvas) {
    const ctx=canvas.getContext('2d'), bytes=ctx.getImageData(0,0,640,384).data;
    let old=0,next=0,peer=0,block=0,weightedX=0;
    for(let i=0;i<bytes.length;i+=4){
     const [r,g,b]=[bytes[i],bytes[i+1],bytes[i+2]];
     if(r>135&&r>g+45&&b>115&&b>g+55){next++;weightedX+=(i/4)%640;}
     if(r>130&&g>62&&r>g+30&&b<45)old++;
     if(r>130&&g>125&&Math.abs(r-g)<20&&b<70)peer++;
     if(b>130&&g>95&&r<65)block++;
    }
    return {old,next,peer,block,nextCenterX:next?Math.round(weightedX/next*100)/100:null};
   }
   const copy=(to,from)=>{const c=to.getContext('2d');c.globalCompositeOperation='copy';c.drawImage(from,0,0);};
   const intermediate=document.createElement('canvas');intermediate.width=640;intermediate.height=384;
   const testPixels=source=>{copy(intermediate,source);return colors(intermediate);};
   const point=(f,id)=>({type:'Feature',id,geometry:{type:'Point',coordinates:f.anchor},properties:{text:f.text,color:f.color,rank:f.rank}});
   const fc=fs=>({type:'FeatureCollection',features:fs.map((x,i)=>point(x,i+1))});
   async function glSurface(fs){
    const elem=document.createElement('div');elem.className='staging';document.body.append(elem);
    const map=new maplibregl.Map({container:elem,center:[0,0],zoom:8,attributionControl:false,renderWorldCopies:false,
     canvasContextAttributes:{preserveDrawingBuffer:true},
     style:{version:8,glyphs:root+'/glyphs/{fontstack}/{range}.pbf',sources:{labels:{type:'geojson',data:fc(fs)}},
      layers:[{id:'background',type:'background',paint:{'background-color':'#121212'}},
       {id:'tested',type:'symbol',source:'labels',layout:{'text-field':['get','text'],'text-font':['Fixture'],'text-size':26,'symbol-sort-key':['get','rank'],'text-allow-overlap':false},
        paint:{'text-color':['to-color',['get','color']]}}]}});
    map.on('error',e=>stockErrors.push(e.error?.message??String(e.error)));
    async function idle(){
     await new Promise((resolve,reject)=>{
      const t=setTimeout(()=>reject(Error('bounded style did not settle '+stockErrors.join(';'))),13000);
      map.once('idle',()=>{clearTimeout(t);resolve();});
     });
    }
    await idle();
    return {canvas:map.getCanvas(),set:async features=>{const wait=idle();map.getSource('labels').setData(fc(features));await wait;},
            remove:()=>{map.remove();elem.remove();}};
   }
   async function flatSurface(fs) {
    const canvas=document.createElement('canvas');canvas.width=640;canvas.height=384;
    const ctx=canvas.getContext('2d');
    function set(features) {
     ctx.fillStyle='#121212';ctx.fillRect(0,0,640,384);
     ctx.font='26px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
     const used=[];
     for(const f of [...features].sort((a,b)=>a.rank-b.rank)){
      const x=320+f.anchor[0]*364.09,y=192, half=ctx.measureText(f.text).width/2+2;
      if(used.some(([a,b])=>x-half<b&&a<x+half))continue;
      used.push([x-half,x+half]);ctx.fillStyle=f.color;ctx.fillText(f.text,x,y);
     }
    }
    set(fs);return {canvas,set,remove:()=>{}};
   }
   const surface=backend==='webgl'?glSurface:flatSurface;
   const incumbent=await surface([peer,make(fallback,'curated')]), stage=await surface([peer]);
   const frames=[]; let id=0, stageRecord=null;
   function commit(allowed=[fallback]) {
    id++;
    const sourceByRecord=new Map([[fallback,incumbent]]);
    const provider=peek().find(x=>x.source==='provider');
    if(stageRecord)sourceByRecord.set(stageRecord,stage);
    const witnesses=new Map();
    for(const rec of allowed.filter(Boolean)){
     const s=sourceByRecord.get(rec); if(!s)continue;
     const p=testPixels(s.canvas);
     const drawable=rec.source==='provider'?p.next>0:p.old>0;
     // Synthetic regions known from placement; this is not a MapLibre API.
     witnesses.set(rec,{frame:id,drawable,boxes:[[250,165,385,220]]});
    }
    const picked=r.frame({id,visible:[N],witnesses});
    copy(front,picked.length?sourceByRecord.get(picked[0]).canvas:stage.canvas);
    if(!r.presented(id,picked))throw Error('frame receipt rejected');
    const out={chosen:picked[0]?.source??null,text:picked[0]?.text??null,ink:colors(front)};
    frames.push(out);return out;
   }
   try{
    const obsolete=r.begin({...N,source:'provider'}), oldTile=load('outdated');
    const fresh=r.begin({...N,source:'provider'}), tileA=load('a'), tileB=load('b');
    const before=commit();
    const a=await tileA; const aAccepted=r.settle(fresh,a);
    const pending=commit();
    copy(negative,stage.canvas); const prematureSwitch=colors(negative);
    const b=await tileB;
    const staleAccepted=r.settle(obsolete,await oldTile);
    const provider=peek()[0];
    await incumbent.set([peer,blocker,make(fallback,'curated')]);
    await stage.set([peer,blocker,make(provider,'provider')]);stageRecord=provider;
    const collisionCandidate=testPixels(stage.canvas), collision=commit([fallback,provider]);
    await incumbent.set([peer,make(fallback,'curated')]);
    await stage.set([peer,make(provider,'provider')]);
    const promoted=commit([fallback,provider]);
    const change=r.begin({...N,source:'provider'});
    r.settle(change,await load('revised'));
    const revised=peek()[0], revisionWaiting=commit([fallback,provider,revised]);
    await stage.set([peer,make(revised,'provider')]);stageRecord=revised;
    const revisionPresented=commit([fallback,revised]);
    const blank=r.begin({...N,source:'provider'});r.settle(blank,await load('empty'));
    const returned=commit();
    r.withdraw(N.identity,0);await stage.set([peer]);const retired=commit([]);
    return {before,aAccepted,pending,prematureSwitch,b,staleAccepted,collisionCandidate,collision,promoted,revisionWaiting,revisionPresented,returned,retired,frames,stockErrors};
   }finally{stage.remove();incumbent.remove();}
  },{root,backend});
  // A new source and same-view neighbour tile resolve independently. The
  // obsolete response returns *after* both, and must not replace the new one.
  await release('/tiles/a',{status:'ready',text:'New Junction',anchor:[0.32,0],language:'mn'});
  await release('/tiles/b',null);
  await release('/tiles/outdated',{status:'ready',text:'Wrong generation',anchor:[0.32,0],language:'mn'});
  await release('/tiles/revised',{status:'ready',text:'Revised Name',anchor:[0.33,0],language:'mn'});
  await release('/tiles/empty',{status:'empty'});
  const test=await job;
  assert.deepEqual(errors,[]);assert.deepEqual(test.stockErrors,[]);
  const withOld=o=>o.chosen==='curated'&&o.ink.old>0&&o.ink.next===0&&o.ink.peer>0;
  assert.ok(withOld(test.before)&&withOld(test.pending)&&withOld(test.collision)&&withOld(test.returned),JSON.stringify(test));
  assert.ok(test.aAccepted&&!test.staleAccepted&&test.b.status==='failed');
  assert.ok(test.collisionCandidate.block>0&&test.collisionCandidate.next===0&&test.collisionCandidate.peer>0&&test.collision.ink.block>0,JSON.stringify([backend,test.collisionCandidate,test.collision]));
  assert.ok(test.promoted.chosen==='provider'&&test.promoted.ink.next>0&&test.promoted.ink.nextCenterX>320&&test.promoted.ink.old===0&&test.promoted.ink.peer>0);
  assert.ok(test.revisionWaiting.text==='New Junction'&&test.revisionWaiting.ink.next===test.promoted.ink.next);
  assert.ok(test.revisionPresented.text==='Revised Name'&&test.revisionPresented.ink.next>0&&test.revisionPresented.ink.peer>0);
  assert.ok(test.retired.chosen===null&&test.retired.ink.old===0&&test.retired.ink.next===0&&test.retired.ink.peer>0);
  assert.ok(test.prematureSwitch.old===0&&test.prematureSwitch.next===0&&test.prematureSwitch.peer>0);
  results.push({backend,...test,requests:[...requests]});
  await page.close();
 }
 console.log(JSON.stringify({engine,vendor,results},null,2));
}finally{
 try{await browser?.close();}finally{for(const resolve of held.values())resolve(null);await new Promise(r=>server.close(r));}
}
