import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {chromium,firefox} from '/opt/codex/cua_node/lib/node_modules/playwright/index.mjs';
const html='<!doctype html><html><head><style>html,body,#map{margin:0;width:100%;height:100%;position:relative}</style><link rel="stylesheet" href="/maplibre.css"><script src="/maplibre.js"></script></head><body><div id="map"></div></body></html>';
const server=createServer(async(req,res)=>{
 try{
  if(req.url==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
  let path=req.url.slice(1);
  if(path==='maplibre.js'||path==='maplibre.css')path='current/styles/vendor/'+path;
  if(path==='browser-bundle.js'||path.startsWith('data/')||path.startsWith('current/styles/vendor/')){
   if(path.includes('..'))throw Error('bad path');
   const b=await readFile(path);res.writeHead(200,{'content-type':path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':path.endsWith('.json')?'application/json':'application/octet-stream','cache-control':'no-store'}).end(b);
   return;
  }
  res.writeHead(404).end();
 }catch(e){res.writeHead(500).end(String(e))}
});
await mkdir('screens',{recursive:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port+'/';const result={cases:[],outside:[],versions:{}};
const mode=process.env.FIXTURE_BROWSER||'chromium';
const browsers=mode==='firefox'?{firefox:await firefox.launch({executablePath:resolve('../atlas-firefox-test/browsers/firefox-1497/firefox/firefox'),headless:true,timeout:30000,firefoxUserPrefs:{'webgl.disabled':true,'gfx.webrender.software':true}})}:{chromium:await chromium.launch({executablePath:resolve('cft/chrome-headless-shell-linux64/chrome-headless-shell'),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']})};
async function settled(p){
 await p.waitForFunction(()=>{const s=fixture.read();return s.loaded&&s.hits.length>0&&s.projected.length>0},null,{timeout:12000});
 await p.waitForTimeout(400);
 return p.evaluate(()=>fixture.read());
}
try{
 for(const [browserName,browser] of Object.entries(browsers)){
   result.versions[browserName]=browser.version();
   const ctx=await browser.newContext({viewport:{width:640,height:480},deviceScaleFactor:1,serviceWorkers:'block'});
   await ctx.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():(result.outside.push(route.request().url()),route.abort()));
   const jobs=browserName==='chromium'?[['webgl','tavan',7],['webgl','tavan',11.9],['webgl','tolgoit',11.9],['webgl','edge',11.9],['canvas','tavan',7],['canvas','tavan',11.9],['canvas','tolgoit',11.9],['canvas','edge',11.9]]:[['canvas','tavan',11.9],['canvas','tolgoit',11.9],['canvas','edge',11.9]];
   for(const [renderer,name,zoom] of jobs)for(const arm of name==='edge'?['candidate','stale']:['legacy','candidate']){
    const p=await ctx.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));console.log('START',browserName,renderer,name,arm,zoom);await p.goto(origin,{timeout:10000});
    await p.addScriptTag({url:origin+'browser-bundle.js',type:'module'});
    await p.waitForFunction(()=>typeof window.mountFixture==='function',null,{timeout:10000});
    await p.evaluate(o=>mountFixture(o),{name,arm,renderer,zoom});
    let s;try{s=await settled(p)}catch(e){console.log('FAILED',browserName,renderer,name,arm,zoom,await p.evaluate(()=>fixture.read()),errors);throw e;}
    const stem=[browserName,renderer,name,zoom,arm].join('-');
    const loc=renderer==='webgl'?p.locator('canvas.maplibregl-canvas'):p.locator('canvas.atlas-flat-preview');
    await loc.screenshot({path:'screens/'+stem+'.png'});
    const rec={browserName,renderer,name,zoom,arm,stem,...s,errors};result.cases.push(rec);
    console.log(JSON.stringify({browserName,renderer,name,zoom,arm,projected:s.projected,expected:s.expected,real:s.real,source:s.source,inspection:s.hits[0],arcs:s.arcs,reads:s.reads.length,errors}));
    if(arm==='candidate'&&name==='tolgoit'&&zoom===11.9){
      const before=s;
      // Same parent, one child-tile boundary and fractional zoom return.
      await p.evaluate(()=>fixture.move(.12,.01,11.5)); // station may leave view: wait for new frame instead
      await p.waitForTimeout(700);
      await p.evaluate(()=>fixture.move(0,0,11.9));
      const back=await settled(p);rec.return=back;await loc.screenshot({path:'screens/'+stem+'-return.png'});
      assert.equal(back.hits[0].id,before.hits[0].id);
      console.log('RETURN',browserName,renderer,before.reads.length,back.reads.length);
    }
    await p.evaluate(()=>fixture.close());await p.close();
   }
   await ctx.close();
 }
 assert.equal(result.outside.length,0);
}catch(e){result.error=e.stack;console.error(e)}
finally{await writeFile('mounted-'+mode+'-result.json',JSON.stringify(result,null,2));for(const b of Object.values(browsers))await b.close();server.close()}
if(result.error)process.exitCode=1;
