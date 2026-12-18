import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
const mode=process.argv[2]; let fail=mode==='twice'?2:mode==='digest'?0:1, attempts=0;
const server=createServer((req,res)=>{
 const p=req.url.split('?')[0];const path={ '/atlas.js':'generated/candidate.js', '/webgl.mjs':'webgl.mjs','/production.mjs':'retry-production.mjs','/retry-runtime.mjs':'retry-runtime.mjs','/runtime.mjs':'runtime.mjs','/coverage.mjs':'coverage.mjs','/clusters.mjs':'clusters.mjs','/faces.json':'faces.json','/fonts/ivs-v1/TC.otf':'TC.otf'}[p];
 if(p==='/'){res.setHeader('content-type','text/html');return res.end('<meta charset=utf-8><style>body{margin:0}#map{width:600px;height:500px}</style><div id=map></div><script src=/atlas.js></script><script type=module src=/webgl.mjs></script>');}
 if(!path){res.writeHead(404);return res.end();}
 if(path==='TC.otf') {++attempts;if(fail-- > 0){res.writeHead(503);return res.end();}res.setHeader('cache-control','public,max-age=3600');}
 res.setHeader('content-type',path.endsWith('json')?'application/json':path==='TC.otf'?'font/otf':'text/javascript');const payload=readFileSync(path);if(mode==='digest'&&path==='TC.otf')payload[payload.length-1]^=1;res.end(payload);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM,headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:600,height:500}});
const check=async()=>{await page.evaluate(()=>waitIdle());return page.evaluate(()=>snapshot());};
try{
 page.on('pageerror',e=>console.error(e));
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>!!window.init);
 const first=await page.evaluate(()=>init());await page.waitForFunction(()=>events.some(e=>e.event==='failed'));
 if(mode==='recover')await page.waitForFunction(()=>events.some(e=>e.event==='draw'));
 else if(mode==='twice')await page.waitForFunction(()=>events.filter(e=>e.event==='failed').length===2);
 await page.waitForTimeout(1100);
 const after=await check();const sameControls=JSON.stringify(first.view.slice(1))===JSON.stringify(after.view.slice(1));
 const changed=first.view[0][1].hash!==after.view[0][1].hash;
 const afterIds=JSON.stringify(first.rendered)===JSON.stringify(after.rendered);
 if(attempts!==(mode==='digest'?1:2)||!sameControls||!afterIds||changed!==(mode==='recover'))throw Error(JSON.stringify({attempts,first,after,mode}));
 console.log(JSON.stringify({mode,chromium:browser.version(),attempts,changed,sameControls,afterIds,events:after.events},null,2));
}finally{await browser.close();server.close();}
