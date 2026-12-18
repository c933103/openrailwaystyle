import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
let fail=1, attempts=0;
const server=createServer((req,res)=>{
 const p=req.url.split('?')[0];const path={ '/atlas.js':'generated/candidate.js', '/webgl.mjs':'webgl.mjs','/production.mjs':'production.mjs','/runtime.mjs':'runtime.mjs','/coverage.mjs':'coverage.mjs','/clusters.mjs':'clusters.mjs','/faces.json':'faces.json','/fonts/ivs-v1/TC.otf':'TC.otf'}[p];
 if(p==='/'){res.setHeader('content-type','text/html');return res.end('<meta charset=utf-8><style>body{margin:0}#map{width:600px;height:500px}</style><div id=map></div><script src=/atlas.js></script><script type=module src=/webgl.mjs></script>');}
 if(!path){res.writeHead(404);return res.end();}
 if(path==='TC.otf') {++attempts;if(fail-- > 0){res.writeHead(503);return res.end();}res.setHeader('cache-control','public,max-age=3600');}
 res.setHeader('content-type',path.endsWith('json')?'application/json':path==='TC.otf'?'font/otf':'text/javascript');res.end(readFileSync(path));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM,headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:600,height:500}});
const check=async()=>{await page.evaluate(()=>waitIdle());return page.evaluate(()=>snapshot());};
try{
 page.on('pageerror',e=>console.error(e));
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>!!window.init);
 const first=await page.evaluate(()=>init());await page.waitForFunction(()=>events.some(e=>e.event==='failed'));
 const same=await page.evaluate(()=>demand());
 if(attempts!==1||same.events.some(e=>e.event==='draw'))throw Error('original failure boundary changed');
 await page.evaluate(()=>init());await page.waitForFunction(()=>events.some(e=>e.event==='draw'));const fresh=await check();
 const sameView=JSON.stringify(same.view.slice(1))===JSON.stringify(fresh.view.slice(1));
 const exactGlyph=same.view[0][1].hash!==fresh.view[0][1].hash;
 if(attempts!==2||!sameView||!exactGlyph||first.rendered.length<3||same.rendered.length<3||fresh.rendered.length<3)throw Error(JSON.stringify({attempts,first,same,fresh,sameView,exactGlyph}));
 console.log(JSON.stringify({chromium:browser.version(),attempts,first,same,fresh},null,2));
}finally{await browser.close();server.close();}
