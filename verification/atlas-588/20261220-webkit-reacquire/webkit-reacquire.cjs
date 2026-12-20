const {webkit}=require(process.argv[3]);
const assert=require('node:assert/strict'), http=require('node:http'), fs=require('node:fs');
const delay=(ms)=>new Promise(r=>setTimeout(r,ms));
const stock=fs.readFileSync(process.argv[2],'utf8');
const carrySrc=fs.readFileSync(process.argv[5],'utf8'),probe=carrySrc;
const crypto=require('node:crypto');assert.equal(crypto.createHash('sha256').update(carrySrc).digest('hex'),'3b84f89a64435154945a11d90ec4b227fd86f4aeec6be5fa49749e41b32ec186');
assert.equal(crypto.createHash('sha256').update(stock).digest('hex'),'eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8');
const num=(n)=>{const a=[];while(n>=128){a.push(n%128+128);n=Math.floor(n/128)}a.push(n);return Buffer.from(a)};
const varField=(id,n)=>Buffer.concat([num(id*8),num(n)]);
const lengthField=(id,data)=>Buffer.concat([num(id*8+2),num(data.length),data]);
const line=(id)=>lengthField(3,Buffer.concat([
 lengthField(1,Buffer.from('rail')),
 lengthField(2,Buffer.concat([varField(1,id),varField(3,2),
   lengthField(4,Buffer.concat([9,0,4096,10,8192,0].map(num)))])),
 varField(5,4096),varField(15,2)
]));
const east=32769,y=32768,limit=12,zoom=Number(process.argv[4]??16);
assert.ok(zoom===16||zoom===16.35, "supported fixture zoom");
const pending=new Map(), traces=new Map();
const server=http.createServer((req,res)=>{
 const [name,arm,sz,gap,z,x,iy]=new URL(req.url,'http://localhost').pathname.split('/').slice(1);
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Content-Security-Policy',"default-src 'self' blob: data: 'unsafe-inline'; connect-src 'self' blob:; worker-src 'self' blob:");
 const assets={stock,probe,carry:carrySrc};
 if(name==='bundle'){
   res.setHeader('Content-Type','application/javascript'); return res.end(assets[arm]);
 }
 const row=arm+'/'+sz+'/'+gap;
 if(name==='mvt'){
   res.setHeader('Content-Type','application/vnd.mapbox-vector-tile');
   const info={z:+z,x:+x,y:+iy,finished:false,closed:false};
   traces.get(row).push(info);
   res.on('close',()=>{info.closed=true;info.finished=res.writableFinished});
   if(+x===east&&+iy===y){
     pending.set(row,()=>{if(!res.destroyed)res.end(line(+x))});
     return;
   }
   return res.end(line(+x));
 }
 if(name!=='map')return res.writeHead(404).end();
 const lat=180/Math.PI*Math.atan(Math.sinh(Math.PI*(1-2*(y+.5)/65536)));
 const lng=(east-(Number(sz)/2+Number(gap))/(512*2**(zoom-16)))*360/65536-180;
 res.setHeader('Content-Type','text/html');
 return res.end(('<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0} #map{position:absolute;top:0;left:0;width:WIDTHpx;height:420px}canvas{position:absolute;left:0;top:0;touch-action:none}</style><div id="map"></div><script src="/bundle/'+arm+'"></script><script>'+
   'window.before=[ '+lng+','+lat+'];window.map=new maplibregl.Map({container:"map",center:window.before,zoom:'+zoom+',clickTolerance:3,renderWorldCopies:false,attributionControl:false,style:{version:8,sources:{r:{type:"vector",tiles:[location.origin+"/mvt/'+row+'/{z}/{x}/{y}"],minzoom:16,maxzoom:16}},layers:[{id:"bg",type:"background",paint:{"background-color":"#141414"}},{id:"rail",type:"line",source:"r","source-layer":"rail",paint:{"line-color":"#ff2020","line-width":6}}]}});'+
   'window.ok=false;map.once("idle",()=>{window.ok=true;});window.mapErrors=[];map.on("error",e=>mapErrors.push(e.error?.message));</script>').replace('WIDTH',sz));
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await webkit.launch({executablePath:process.env.WEBKIT,headless:true,timeout:15000});
 const rows=[];
 const wait=async(predicate,message)=>{for(let i=0;i<60;i++){if(predicate())return;await delay(25)}throw Error(message)};
 try{
 for(const sz of [390,810])for(const gap of [limit])for(const arm of ['carry']){
   const row=arm+'/'+sz+'/'+gap;
   traces.set(row,[]);
   const cx=await browser.newContext({viewport:{width:sz,height:420},hasTouch:true});
   try{
    const pg=await cx.newPage(),errors=[];pg.on('pageerror',e=>errors.push(e.message));
    await pg.goto(origin+'/map/'+row,{waitUntil:'domcontentloaded'});
    const trace=traces.get(row);
    await wait(()=>trace.some(t=>t.x===east-1&&t.y===y&&t.finished),row+' no warm visible tile');
    await pg.waitForFunction(e=>map.queryRenderedFeatures({layers:['rail']}).some(f=>f.id===e),east-1,{timeout:12000});
    if(gap>0) assert.equal(pending.has(row),false);
    else await wait(()=>pending.has(row),row+' initially overlapping read not held');
    const sample=()=>pg.evaluate(()=>({pixel:map.project(window.before).x,pixelY:map.project(window.before).y,rails:[...new Set(map.queryRenderedFeatures({layers:['rail']}).map(f=>f.id))].sort(),errors:mapErrors.slice()}));
    const first=await sample();
    const send=async(type,x)=>{await pg.evaluate(({type,x})=>{const y=390-x;const target=map.getCanvas(),init={identifier:1,target,clientX:x,clientY:y,pageX:x,pageY:y,screenX:x,screenY:y}; let touch=init;
   try{touch=new Touch(init)}catch{if(typeof document.createTouch==='function')try{touch=document.createTouch(window,target,1,x,y,x,y,x,y)}catch{}}
   const live=type==='touchend'?[]:[touch];
   const props={touches:live,targetTouches:live,changedTouches:[touch]};
   const e = new Event(type,{bubbles:true,cancelable:true});for(const [key,value] of Object.entries(props))Object.defineProperty(e,key,{value});
   target.dispatchEvent(e);},{type,x});await delay(100)};
    await send('touchstart',180);
    await send('touchmove',179);await send('touchmove',178);
    await send('touchmove',155);
    await wait(()=>pending.has(row),row+' no outward provider demand');
    await send('touchmove',180);await delay(250);
    const beforeLift=await sample();
    await send('touchend',180);await delay(200);
    const last=await sample();
    const eastReads=trace.filter(t=>t.x===east&&t.y===y);
    const staleClosed=eastReads.some(t=>t.closed&&!t.finished);
    const retainedReads=trace.filter(t=>t.x===east-1&&t.y===y).length;
    const residual=Number((last.pixel-first.pixel).toFixed(4));
    const expectClose=(arm==='carry'&&gap>0)||(arm==='probe'&&gap>-2);
    assert.equal(eastReads.length,1,row);
    assert.equal(staleClosed,expectClose,row+' local abort');
    assert.equal(retainedReads,1,row+' healthy overlap should not reread');
    assert.ok(last.rails.includes(east-1),row);
    assert.ok(Math.abs(residual-({carry:0,probe:2,stock:-23}[arm]))<.01,JSON.stringify({row,residual}));
    const residualY=last.pixelY-first.pixelY; assert.ok(Math.abs(residualY+residual)<.015,JSON.stringify({row,residual,residualY})); assert.deepEqual(errors,[]);assert.deepEqual(last.errors,[]);
    if(!staleClosed){pending.get(row)();await pg.waitForFunction(e=>map.queryRenderedFeatures({layers:['rail']}).some(f=>f.id===e),east,{timeout:8000});}
    const got={arm,width:sz,gap,residualY,firstRails:first.rails,railOnReturn:last.rails,railAfterRelease:(await sample()).rails,residual,beforeLift:Number((beforeLift.pixel-first.pixel).toFixed(4)),eastReads:eastReads.length,staleClosed,retainedReads};
    // A later genuinely needed request must not inherit the retired read.
    assert.equal(staleClosed,true);
    await send('touchstart',180); await send('touchmove',155);
    await wait(()=>trace.filter(t=>t.x===east&&t.y===y).length===2,row+' previously cancelled tile not reacquired');
    const reacquired=trace.filter(t=>t.x===east&&t.y===y).at(-1);
    assert.equal(reacquired.closed,false); pending.get(row)();
    await pg.waitForFunction(e=>map.queryRenderedFeatures({layers:['rail']}).some(f=>f.id===e),east,{timeout:8000});
    assert.ok((await sample()).rails.includes(east-1));await send('touchend',155);
    assert.equal(trace.filter(t=>t.x===east&&t.y===y).length,2);assert.equal(trace.filter(t=>t.x===east-1&&t.y===y).length,1);
    got.reacquire={eastReads:2,retainedReads:1,finished:reacquired.finished,rails:(await sample()).rails};
    await wait(()=>reacquired.finished,row+' replacement transfer did not complete');
    got.reacquire.finished=reacquired.finished;
    rows.push(got);console.error(JSON.stringify(got));
   }finally{await cx.close()}
 }
 console.log(JSON.stringify({browser:browser.version(),zoom,rows},null,2));
 }finally{await browser.close();server.closeAllConnections();server.close()}
})().catch(e=>{console.error(e);server.closeAllConnections();server.close();process.exitCode=1});
