const http=require('node:http'),fs=require('node:fs'),{chromium}=require('playwright'),zlib=require('node:zlib');
const restore=process.env.REPLAY==='1'?JSON.parse(zlib.gunzipSync(fs.readFileSync('views.json.gz'))):null;
const tiles=restore?null:require('./tile.cjs'), received={};
(async()=>{
 const html='<!doctype html><meta charset=utf-8><style>body{margin:0}#map{width:100vw;height:100vh}</style><div id=map></div><script src=/check.js></script>';
 const bundle=fs.readFileSync(process.env.BUNDLE||'check.js');
 const errors=[], server=http.createServer((req,res)=>{
  const path=req.url;
  const headers={'content-security-policy':"default-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:"};
  const tile=restore.received[path];
  if(tile){res.writeHead(200,{...headers,'content-type':'application/x-protobuf','x-records':String(tile.count),'cache-control':'no-store'});return res.end(Buffer.from(tile.b64,'base64'));}
  if(path==='/check.js'){res.writeHead(200,{...headers,'content-type':'application/javascript'});return res.end(bundle);}
  if(path.startsWith('/?coarse')) {res.writeHead(200,{...headers,'content-type':'text/html'});return res.end(html);}
  if(path!=='/favicon.ico')errors.push(path);
  res.writeHead(404);res.end();
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const b=await chromium.launch({executablePath:process.argv[2],headless:true,args:['--no-sandbox'],timeout:18000});
 try{
  const results={engine:b.version(),data:restore?.data??tiles.info,cases:[]};
  for(const [width,height,dpr] of [[390,660,2]]) for(const area of ['corridor']) for(const arm of [process.env.ARM||'stock']){
   const p=await b.newPage({viewport:{width,height},deviceScaleFactor:dpr});
   p.on("pageerror", e=>console.error("PAGE",e)); p.on("console", m=>{if(m.type()==="error")console.error("CONSOLE",m.text())});
   await p.goto(origin+'/?coarse'+(process.env.BIG==='1'?'&big':'')+(process.env.CHUNK==='1'?'&chunk=16'+(process.env.FAST==='1'?'&fast':process.env.RATIO==='1'?'&ratio'+(process.env.SKIP==='1'?'&skip':''):''):process.env.PACKED==='slab'?'&slab':process.env.PACKED==='typed'?'&typed':process.env.PACKED==='1'?'&packed':''),{timeout:15000});
   const before=null;
   const stages=await p.evaluate(args=>window.run(args),{area,arm});
   const alloc=await p.evaluate(()=>({slabs:globalThis.slabProbeCount??0,slabBytes:globalThis.slabProbeBytes??0,typedPaths:globalThis.typedDecodePaths??0}));
   const natural=null;
   const mounted=null;
   await p.evaluate(()=>window.finishAtlas());
   const unmounted=null;
   results.cases.push({width,height,dpr,area,arm,external:errors,stages,alloc,before,natural,mounted,unmounted});
   await p.close();
  }
  if(!restore)fs.writeFileSync('views.json.gz',zlib.gzipSync(JSON.stringify({data:tiles.info,received:Object.fromEntries(Object.entries(received).sort(([a],[b])=>a.localeCompare(b)))})));
  console.log(JSON.stringify(results,null,2));
 }finally{await b.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
