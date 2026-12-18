const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),zlib=require('node:zlib');
const {firefox,chromium}=require('playwright');
const replay=JSON.parse(zlib.gunzipSync(fs.readFileSync(process.env.ATLAS_TILE_REPLAY||'views.json.gz')));
const names=['check.js','font-boot.mjs','cjk-font.mjs','rare-han.mjs'];
const files=Object.fromEntries(names.map(x=>['/'+x,fs.readFileSync(x)]));
const font=fs.readFileSync('fixture-font.otf');
const boot=files['/font-boot.mjs'].toString();
const oldRefresh='if((choice?.family||useFlat)&&cjkScript(settings.language)===script)refreshCjkFont();';
const candidate="if((choice?.family||(useFlat&&['zh-Hant','zh-Hans'].includes(script)))&&cjkScript(settings.language)===script)refreshCjkFont();"
assert.equal(boot.split(oldRefresh).length,2);
const l=process.argv[2], config=process.argv[3], locale=process.argv[4];
const firefoxBin=process.env.FIREFOX_EXECUTABLE, chromeBin=process.env.CHROMIUM_EXECUTABLE;
const probeGate=config.startsWith('probe-');
const hold=config.startsWith('hold'), failure=config==='hold-fail', baseline=['generic','legacy'].includes(config), stats={requests:[],font:[],errors:[]};
let waiters=[],released=false;
const html='<!doctype html><meta charset=utf-8><style>body{margin:0}#map{width:100vw;height:100vh}</style><div id=map></div><script type=module src=/font-boot.mjs></script><script defer src=/check.js></script>';
const headers={'content-security-policy':"default-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:"};
const server=http.createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 stats.requests.push(path);
 const send=(status,type,data,extra={})=>{res.writeHead(status,{...headers,'content-type':type,'cache-control':'no-store',...extra});res.end(data);};
 if(path==='/')return send(200,'text/html',html);
 if(path==='/release'){
   released=true;for(const f of waiters.splice(0))f();return send(200,'text/plain','ok');
 }
 if(path.match(/^\/fonts\/atlas-cjk-(sc|tc)-v1\.woff2$/)){
   stats.font.push({event:'request',path,released});
   const done=()=>{stats.font.push({event:'response',path,released,served:failure?0:font.length});send(failure?404:200,'font/otf',failure?'':font)};
   if(hold&&!released){waiters.push(done);return;}
   return done();
 }
 if(path==='/font-boot.mjs'&&config==='legacy')return send(200,'application/javascript',"window.atlasFonts={wire:()=>{},state:{choice:null,loaded:[],failures:[],events:[]}};");
 if(path==='/font-boot.mjs'&&config==='probe-candidate')return send(200,'application/javascript',boot.replace(oldRefresh,candidate));
 if(files[path])return send(200,'application/javascript',files[path]);
 if(replay.received[path])return send(200,'application/x-protobuf',Buffer.from(replay.received[path].b64,'base64'),{'x-records':String(replay.received[path].count)});
 if(path!=='/favicon.ico')stats.errors.push(path);
 return send(404,'text/plain','');
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
 const env={...process.env};
 if(process.env.FONTS==='unnamed')env.FONTCONFIG_FILE=process.env.ATLAS_UNNAMED_FONTCONFIG;
 browser=await (l==='firefox'?firefox:chromium).launch({executablePath:l==='firefox'?firefoxBin:chromeBin,headless:true,env,timeout:15000,...(l==='firefox'?{}:{args:['--no-zygote','--single-process','--in-process-gpu']})});
 const context=await browser.newContext({viewport:{width:390,height:660},deviceScaleFactor:2,serviceWorkers:'block',locale});
 const left=[];await context.route(/.*/,route=>{const url=route.request().url();if(new URL(url).origin===origin)return route.continue();left.push(url);return route.abort()});
 if(probeGate)await context.addInitScript(()=>{
  let release; const go=new Promise(resolve=>{release=resolve}); globalThis.releaseProbe=release;
  const load=FontFace.prototype.load;
  FontFace.prototype.load=function(...a){const r=load.apply(this,a);return this.family.replaceAll(String.fromCharCode(34),'')==='Atlas Probe'?r.then(x=>go.then(()=>x)):r;};
 });
 const page=await context.newPage(),pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message));
 await page.goto(origin+'/?coarse'+(baseline?'':'&production')+(hold?'&hold':'')+(probeGate?'&probe':'')+(process.env.KOREAN==='1'?'&korean':'')+'&language='+encodeURIComponent(process.env.LANG_CASE||'ja'),{timeout:12000});
 await page.waitForFunction(()=>window.run&&window.atlasFonts,undefined,{timeout:10000});
 const timers=await page.evaluate(()=>({language:navigator.language,fonts:[...document.fonts].length}));
 const series=await page.evaluate(()=>window.run({arm:'stock',area:'corridor'}));
 await page.evaluate(()=>window.finishAtlas());
 assert.deepEqual(pageErrors,[]);
 assert.deepEqual(left,[]);
 assert.deepEqual(stats.errors,[]);
 console.log(JSON.stringify({browser:browser.version(),engine:l,config,locale,systemFonts:process.env.FONTS??'normal',timers,stats,series},null,2));
 }finally{
 for(const f of waiters.splice(0))f();await browser?.close();await new Promise(r=>server.close(r));
 }
})().catch(e=>{console.error(e);process.exit(1);});
