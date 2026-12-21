const {firefox}=require(process.argv[3]);
const assert=require('node:assert/strict'), http=require('node:http'), fs=require('node:fs');
const delay=(ms)=>new Promise(r=>setTimeout(r,ms));
const stock=fs.readFileSync(process.argv[2],'utf8');
const fixed=fs.readFileSync(process.env.FIXED_VENDOR);
const crypto=require('node:crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
assert.equal(sha(stock),'eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8');
assert.equal(sha(fixed),'3b84f89a64435154945a11d90ec4b227fd86f4aeec6be5fa49749e41b32ec186');
const {spawnSync}=require('node:child_process');
const net=require('node:net');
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
 const assets={stock,fixed};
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
 const browser=await firefox.launch({executablePath:process.env.FIREFOX_EXECUTABLE,headless:false,args:['--marionette'],timeout:11000,firefoxUserPrefs:{'webgl.force-enabled':true,'webgl.disabled':false}});
 const rows=[]; const driver=await marionette(); let ready=false; console.error("Firefox and Marionette connected");
 const wait=async(predicate,message)=>{for(let i=0;i<60;i++){if(predicate())return;await delay(25)}throw Error(message)};
 try{
 for(const sz of [390,810])for(const gap of [limit, -limit])for(const arm of ['stock','fixed']){
   const row=arm+'/'+sz+'/'+gap;
   traces.set(row,[]);
   const cx=await browser.newContext({viewport:null,hasTouch:true});
   try{
    const pg=await cx.newPage(),errors=[];pg.on('pageerror',e=>errors.push(e.message));
    await pg.addInitScript(()=>{window.receipt=[];for(const t of ['touchstart','touchmove','touchend'])addEventListener(t,e=>receipt.push([t,e.isTrusted]),true);});
    await pg.goto(origin+'/map/'+row,{waitUntil:'domcontentloaded'});
    const trace=traces.get(row);
    await wait(()=>trace.some(t=>t.x===east-1&&t.y===y&&t.finished),row+' no warm visible tile');
    await pg.waitForFunction(e=>map.queryRenderedFeatures({layers:['rail']}).some(f=>f.id===e),east-1,{timeout:12000});
    if(gap>0) assert.equal(pending.has(row),false);
    else await wait(()=>pending.has(row),row+' initially overlapping read not held');
    const sample=()=>pg.evaluate(()=>({pixel:map.project(window.before).x,pixelY:map.project(window.before).y,rails:[...new Set(map.queryRenderedFeatures({layers:['rail']}).map(f=>f.id))].sort(),errors:mapErrors.slice()}));
    if(!ready){await driver.call("WebDriver:NewSession",{capabilities:{alwaysMatch:{}}});ready=true;}
    let selected=false;
    for(const handle of await driver.call('WebDriver:GetWindowHandles')) {
      await driver.call('WebDriver:SwitchToWindow',{handle,focus:true});
      const {value}=await driver.call('WebDriver:ExecuteScript',{script:'return location.href',args:[]});
      if(value===pg.url()){selected=true;break;}
    }
    assert.ok(selected,row);
    const move=(x,y)=>({type:'pointerMove',x,y,origin:'viewport',duration:0});
    const run=actions=>driver.call('WebDriver:PerformActions',{actions:[{type:'pointer',id:'touch',parameters:{pointerType:'touch'},actions}]});
    const paint=async()=>{
      const bytes=await pg.locator('canvas.maplibregl-canvas').screenshot({timeout:5000,scale:'css'});
      const p=spawnSync(process.env.PIL_PYTHON,['-c','from PIL import Image; import hashlib,io,json,sys; i=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB"); print(json.dumps(dict(digest=hashlib.sha256(i.tobytes()).hexdigest(),rail=sum(r>200 and g<70 and b<70 for r,g,b in i.getdata()))))'],{input:bytes});
      assert.equal(p.status,0,p.stderr.toString());const v=JSON.parse(p.stdout);assert.ok(v.rail>=500,row+' expected actual painted red rail');return v;
    };
    const first=await sample(), initialPaint=await paint();
    await run([move(180,210),{type:'pointerDown',button:0}]);
    await run([move(179,210)]); await run([move(178,210)]); await delay(80);
    assert.ok(Math.abs((await sample()).pixel-first.pixel)<.01,'initial click tolerance');
    await run([move(155,210)]); await wait(()=>pending.has(row),row+' no outward provider demand');
    const outward=await sample();assert.ok(outward.pixel<first.pixel-20,row+' accepted outward displacement missing');
    await run([move(180,210)]); await delay(180);
    const beforeLift=await sample(), finalPaint=await paint();
    await run([{type:'pointerUp',button:0}]); await delay(200);
    const last=await sample(), events=await pg.evaluate(()=>window.receipt);
    assert.deepEqual([...new Set(events.map(e=>e[0]))],['touchstart','touchmove','touchend']);assert.ok(events.every(e=>e[1]===true),row);
    const eastReads=trace.filter(t=>t.x===east&&t.y===y);
    const staleClosed=eastReads.some(t=>t.closed&&!t.finished);
    const retainedReads=trace.filter(t=>t.x===east-1&&t.y===y).length;
    const residual=Number((last.pixel-first.pixel).toFixed(4));
    const expectClose=arm==='fixed'&&gap>0;
    assert.equal(eastReads.length,1,row);
    assert.equal(staleClosed,expectClose,row+' local abort');
    assert.equal(retainedReads,1,row+' healthy overlap should not reread');
    assert.ok(last.rails.includes(east-1),row);
    assert.ok(Math.abs(residual-({fixed:0,stock:-23}[arm]))<.01,JSON.stringify({row,residual}));
    const residualY=last.pixelY-first.pixelY; assert.ok(Math.abs(residualY)<.015,JSON.stringify({row,residual,residualY})); assert.deepEqual(errors,[]);assert.deepEqual(last.errors,[]);
    if(!staleClosed){pending.get(row)();await pg.waitForFunction(e=>map.queryRenderedFeatures({layers:['rail']}).some(f=>f.id===e),east,{timeout:8000});}
    if(arm==='fixed')assert.deepEqual(finalPaint,initialPaint,row+' exact returned rail pixels');
    const got={initialPaint,finalPaint,events,arm,width:sz,gap,residualY,firstRails:first.rails,railOnReturn:last.rails,railAfterRelease:(await sample()).rails,residual,beforeLift:Number((beforeLift.pixel-first.pixel).toFixed(4)),eastReads:eastReads.length,staleClosed,retainedReads};
    rows.push(got);console.error(JSON.stringify(got));
   }finally{await cx.close()}
 }
 console.log(JSON.stringify({browser:browser.version(),zoom,old:sha(stock),fixed:sha(fixed),rows},null,2));
 }finally{driver.close();await browser.close();server.closeAllConnections();server.close()}
})().catch(e=>{console.error(e);server.closeAllConnections();server.close();process.exitCode=1});

async function marionette(){
 const socket=net.createConnection(2828,'127.0.0.1'), pending=new Map();
 let buf=Buffer.alloc(0), seq=0;
 const connected=new Promise((resolve,reject)=>{socket.once('connect',resolve);socket.once('error',reject)});
 socket.on('data',chunk=>{
  buf=Buffer.concat([buf,chunk]);
  for(;;){
   const sep=buf.indexOf(58);
   if(sep<0)return;
   const size=Number(buf.subarray(0,sep).toString()), end=sep+1+size;
   if(buf.length<end)return;
   const msg=JSON.parse(buf.subarray(sep+1,end).toString());buf=buf.subarray(end);
   if(Array.isArray(msg))pending.get(msg[1])?.(msg);
  }
 });
 await connected;
 return {close:()=>socket.destroy(),call:(name,args={})=>new Promise((resolve,reject)=>{
  const id=++seq;pending.set(id,msg=>{pending.delete(id);msg[2]?reject(new Error(JSON.stringify(msg[2]))):resolve(msg[3]);});
  const body=Buffer.from(JSON.stringify([0,id,name,args]));
  socket.write(Buffer.concat([Buffer.from(body.length+':'),body]));
 })};
}
