import {createServer} from 'node:http';import {readFile,writeFile} from 'node:fs/promises';import {resolve} from 'node:path';import {chromium} from '/opt/codex/cua_node/lib/node_modules/playwright/index.mjs';import assert from 'node:assert/strict';
const html='<!doctype html><meta charset="utf-8"><style>html,body,#map{margin:0;width:100%;height:100%}</style><link rel="stylesheet" href="/maplibre.css"><script src="/maplibre.js"></script><div id="map"></div>';
const server=createServer(async(req,res)=>{try{let path=new URL(req.url,'http://localhost').pathname.slice(1),f=path;if(!path)return res.writeHead(200,{'content-type':'text/html'}).end(html);if(['fixture-cross-data.json','fixture-cross-receipt.json','style-subset.json'].includes(path))f='previous/'+path;else if(path.startsWith('data/station-projections/'))f='previous/mongolia-site/'+path;else if(path.startsWith('glyphs/'))f='glyphs/'+path.split('/').at(-1);else if(!['collision-baseline-bundle.js','collision-candidate-bundle.js','maplibre.js','maplibre.css'].includes(path))return res.writeHead(404).end();const b=await readFile(f);return res.writeHead(200,{'content-type':path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':path.endsWith('.json')?'application/json':'application/octet-stream'}).end(b);}catch(e){return res.writeHead(404).end(String(e))}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port+'/',browser=await chromium.launch({executablePath:resolve('../atlas-0240-projection/cft/chrome-headless-shell-linux64/chrome-headless-shell'),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const ctx=await browser.newContext({viewport:{width:640,height:480},deviceScaleFactor:1,serviceWorkers:'block'});const outside=[],pageErrors=[],out={};await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():(outside.push(r.request().url()),r.abort()));
try{for(const mode of ['baseline','gate','no-gate']){
 const page=await ctx.newPage();page.on('pageerror',e=>pageErrors.push(e.stack??String(e)));
 await page.goto(origin+(mode==='no-gate'?'?no-gate=1':''));
 await page.addScriptTag({url:origin+(mode==='baseline'?'collision-baseline-bundle.js':'collision-candidate-bundle.js'),type:'module'});
 await page.waitForFunction(()=>typeof mountFixture==='function');
 await page.evaluate(()=>mountFixture({name:'sukh',arm:'candidate',scenario:'post-promotion-fallback',lang:'en',zoom:15.2}));
 await page.waitForFunction(()=>fixture.read().loaded&&fixture.read().idle>0&&fixture.read().control.length>0,null,{timeout:12000});
 const initial=await page.evaluate(()=>fixture.read());assert.equal(await page.evaluate(()=>fixture.promote()),true);
 await page.waitForFunction(n=>fixture.read().loaded&&fixture.read().idle>n,initial.idle,{timeout:12000});await page.waitForTimeout(120);
 const promoted=await page.evaluate(()=>fixture.read());
 await page.locator('canvas.maplibregl-canvas').screenshot({path:'screens/collision-'+mode+'.png'});
 out[mode]={initial,promoted};console.log(mode,'initial',initial.control.length,'promoted',promoted.control.length,'target',promoted.target.map(x=>x.layer));
 await page.evaluate(()=>fixture.close());await page.close();
 }
 let expected=new Set(out.baseline.promoted.control);for(const mode of ['gate','no-gate']){const got=new Set(out[mode].promoted.control);console.log(mode,'lost vs single source',[...expected].filter(x=>!got.has(x)),'gained',[...got].filter(x=>!expected.has(x)))}
 assert.deepEqual(outside,[]);assert.deepEqual(pageErrors,[]);
}finally{await writeFile('results/collision.json',JSON.stringify({out,outside,pageErrors},null,2));await ctx.close();await browser.close();server.close()}
