import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {extname,resolve} from 'node:path';
const root=process.env.ATLAS_STYLES, target='/world/topo/russian/500k/gs/6/33/22.webp', coarseTarget='/world/topo/russian/1m/gs/6/33/22.webp';
const sample=await readFile('provider-500k.webp'), coarse=await readFile('provider-1m.webp');
const MIME={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.geojson':'application/json'};
const server=createServer(async(req,res)=>{
 let path=new URL(req.url,'http://127.0.0.1').pathname;
 if(path==='/')path='/index.html';
 const file=resolve(root,'.'+path);
 if(!file.startsWith(root+'/'))return res.writeHead(403).end();
 let b;try{b=await readFile(file);}catch{return res.writeHead(404).end();}
 res.writeHead(200,{'Content-Type':MIME[extname(path)]||'application/octet-stream'}).end(b);
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const base='http://127.0.0.1:'+server.address().port+'/';
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server']});
const result=[];
const transparent=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4////fwAJ+wP9CFpP3AAAAABJRU5ErkJggg==','base64');
try{
 for(const renderer of ['webgl']){
  for(const only of ['empty','coarse','fine','both']){
   const c=await browser.newContext({viewport:{width:1000,height:650},serviceWorkers:'block'});
   const record={renderer,only,requests:[],errors:[]};
   result.push(record);
   try {
    await c.route('**/*',r=>{
      let u=new URL(r.request().url());
      if(u.href.startsWith(base))return r.continue();
      if(u.hostname==='indianopenmaps.com'){
       record.requests.push(u.pathname);
       if(u.pathname===target&&['fine','both'].includes(only))return r.fulfill({status:200,contentType:'image/webp',body:sample});
       if(u.pathname===coarseTarget&&['coarse','both'].includes(only))return r.fulfill({status:200,contentType:'image/webp',body:coarse});
       return r.fulfill({status:204});
      }
      if(u.pathname.endsWith('.png'))return r.fulfill({status:200,contentType:'image/png',body:transparent});
      if(/\.pbf$|\/\d+\/\d+\/\d+$/.test(u.pathname))return r.fulfill({status:204});
      return r.fulfill({status:404,body:''});
    });
    await c.addInitScript(renderer=>{
      sessionStorage.setItem('atlas_manual_projection','globe');
      if(renderer==='canvas')localStorage.setItem('atlas_disable_webgl','1');
      // Synthetic empty external basemap, leave the historical tile protocol and actual renderer untouched.
      window.pmtiles={Protocol:class{tiles=new Map();tile=async p=>({data:p.type==='json'?{tilejson:'3.0.0',minzoom:0,maxzoom:14,tiles:['pmtiles://fixture/{z}/{x}/{y}']}:new ArrayBuffer(0)});},FetchSource:class{getKey(){return 'fixture';}},PMTiles:class{}};
    },renderer);
    const p=await c.newPage();
    p.on('pageerror',e=>record.errors.push(e.message.slice(0,160)));
    await p.goto(base+'?background=soviet&relief=0&projection=globe#5/46.948/7.4474',{waitUntil:'domcontentloaded',timeout:18000});
    const canvas=p.locator(renderer==='canvas'?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas');
    await canvas.waitFor({timeout:14000});
    // Observe target URL and allow the same two-second settle in both synthetic arms.
    const start=Date.now(); while(!record.requests.includes(target)&&Date.now()-start<3000) await new Promise(r=>setTimeout(r,100));
    await new Promise(r=>setTimeout(r,2500));
    record.target=record.requests.includes(target);
    record.projection=await p.evaluate(()=>({session:sessionStorage.getItem('atlas_manual_projection'),buttons:[...document.querySelectorAll('button')].filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.getAttribute('title')||b.textContent.trim()).slice(0,15)})); record.url=p.url(); await canvas.screenshot({path:'z5-'+renderer+'-'+only+'.png',timeout:9000});
    record.pressed=await p.locator('[data-background=soviet]').getAttribute('aria-pressed');
   }catch(e){record.failure=String(e).slice(0,435);}
   finally{await c.close();await writeFile('paint-z5-2scale.json',JSON.stringify(result,null,2)+'\n');}
  }
 }
}finally{await browser.close();server.close();console.log(JSON.stringify(result.map(x=>({...x,requests:x.requests.length}))))}
