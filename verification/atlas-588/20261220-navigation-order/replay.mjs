import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:https';
const playwright=await import(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const engine=process.env.ENGINE || 'firefox';
const workers=Object.fromEntries(await Promise.all(['base','next'].map(async arm=>[
  arm,await readFile((process.env.WORKERS_DIR ?? '.')+'/'+arm+'/styles/sw.js','utf8')
])));
const config={};
const headers=type=>({'content-type':type,'cache-control':'no-store'});
const pageHtml=version=>`<!doctype html><html data-flat-entry="staged"><body><main>${version}</main><script type="module" src="app.mjs?v=${version}"></script></body></html>`;
const srv=createServer({key:await readFile('key.pem'),cert:await readFile('cert.pem')},(req,res)=>{
  const url=new URL(req.url,'https://127.0.0.1');
  const path=url.pathname.slice(config.scope.length);
  if(!url.pathname.startsWith(config.scope)) return res.writeHead(404).end();
  if(path==='sw.js') return res.writeHead(200,headers('text/javascript')).end(workers[config.arm]);
  if(!path||path==='index.html'){
    const html=version=>res.writeHead(200,headers('text/html')).end(pageHtml(version));
    if(url.searchParams.get('fixtureNav')==='older'){config.release=()=>{if(!res.headersSent)html('edition-1');};config.held();return;}
    if(url.searchParams.get('fixtureNav')==='newer') return html('edition-2');
    if(url.searchParams.get('fixtureNav')==='offline'){
      req.socket.destroy();return;
    }
    return html('edition-1');
  }
  if(path==='app.mjs'){
    const version=url.searchParams.get('v');
    return res.writeHead(200,headers('text/javascript')).end('document.body.dataset.loadedEdition='+JSON.stringify(version)+';');
  }
  return res.writeHead(200,headers(path.endsWith('.css')?'text/css':'text/javascript')).end('/* local fixture */');
});
await new Promise((ok,bad)=>srv.once('error',bad).listen(0,'127.0.0.1',ok));
const browser=await playwright[engine].launch({
  headless:!process.env.DISPLAY, executablePath:process.env.REAL_BROWSER || undefined,
  ...(engine==='firefox'?{firefoxUserPrefs:{'network.proxy.type':0}}:{})
});
const observe=async page=>{
  await page.waitForFunction(()=>!!document.body.dataset.loadedEdition,{},{timeout:8000});
  return page.evaluate(()=>[document.querySelector('main').textContent,document.body.dataset.loadedEdition]);
};
const results=[];
try {
  for(const arm of ['base','next']) for(const scope of ['/','/maps/']){
    const bound=new Promise(ok=>Object.assign(config,{arm,scope,held:ok,release:undefined}));
    const prefix='https://127.0.0.1:'+srv.address().port+scope;
    const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:null});
    ctx.setDefaultTimeout(10000);
    try{
      const a=await ctx.newPage(),b=await ctx.newPage();
      await a.goto(prefix);
      await a.evaluate(async()=>{await navigator.serviceWorker.register('sw.js');await navigator.serviceWorker.ready;});
      await a.waitForFunction(()=>!!navigator.serviceWorker.controller);
      await b.goto(prefix);
      await b.waitForFunction(()=>!!navigator.serviceWorker.controller);
      const old=a.goto(prefix+'?fixtureNav=older',{timeout:12000});
      await Promise.race([bound,b.waitForTimeout(4500).then(()=>{throw Error('older request did not reach fixture origin');})]);
      await b.goto(prefix+'index.html?fixtureNav=newer');
      const newer=await observe(b);
      assert.deepEqual(newer,['edition-2','edition-2']);
      config.release();
      await old;
      const older=await observe(a);
      const installed=await b.evaluate(async()=>await (await caches.match(new URL('__versions',location.href).href)).json());
      const c=await ctx.newPage();
      await c.goto(prefix+'?fixtureNav=offline');
      const disconnected=await observe(c);
      const expectedEdition=arm==='base'?'edition-1':'edition-2';
      assert.deepEqual(older,[expectedEdition,expectedEdition]);
      assert.deepEqual(disconnected,[expectedEdition,expectedEdition]);
      assert.deepEqual(installed,arm==='base'?['edition-1','edition-2']:['edition-2','edition-1']);
      results.push({arm,scope,newer,older,installed,disconnected});
    } finally {if(config.release)config.release();await ctx.close();}
  }
  console.log(JSON.stringify({engine,version:browser.version(),outage:'loopback origin disconnects only the navigation request',results},null,2));
} finally {await browser.close();srv.closeAllConnections();await new Promise(ok=>srv.close(ok));}
