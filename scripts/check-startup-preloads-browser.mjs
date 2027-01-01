import {styleFixture} from './checks/style-fixture.mjs';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {launchBrowser} from './browser.mjs';
import {flatEntryFixture} from './flat-entry-fixture.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';

// Serve the real packaged page, modules and style. In the control remove only
// the HTML hints. All fixture responses are local, and no timing target
// depends on the host's rendering speed or the public provider's response.
const directory = new URL('../styles/', import.meta.url);
const pageHtml = await readFile(new URL('index.html', directory), 'utf8');
const style = JSON.parse(await readFile(new URL('world.style.json', directory), 'utf8'));
const types = {'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.woff2':'font/woff2'};
const pin = /\/vendor\/maplibre-gl-[\w.-]+\.js$/;
const paths = {app:'/app.mjs', style:'/world.style.json', labels:'/vendor/tile-labels.js',
  contour:'/vendor/maplibre-contour.js', archive:'/vendor/pmtiles-4.2.1.js', canvas:'/vendor/flat-browser.js'};
const hintLine = /  <link rel="(?:preload|modulepreload)"[^>]+href="[^"]+"(?: integrity="sha256-[A-Za-z0-9+/=]+")?>\n/g;
const rendererHint = /  <script id="startup-renderer-preload" data-href="vendor\/maplibre-gl-[\w.-]+\.js"(?: data-preload-integrity="sha256-[A-Za-z0-9+/=]+")?>[\s\S]*?<\/script>\n/g;
const styleHint = /  <script id="startup-style" data-style-url="world\.style\.json\?v=[\w.-]+"(?: data-style-integrity="sha256-[A-Za-z0-9+/=]+")?>[\s\S]*?<\/script>\n/g;
const terrainHint = /  <script id="startup-terrain-preload" data-href="vendor\/maplibre-contour\.js\?v=[\w.-]+"(?: data-preload-integrity="sha256-[A-Za-z0-9+/=]+")?>[\s\S]*?<\/script>\n/g;
assert.equal([...pageHtml.matchAll(styleHint)].length,1,'one early style request');
assert.equal([...pageHtml.matchAll(hintLine), ...pageHtml.matchAll(styleHint), ...pageHtml.matchAll(terrainHint)].length,5,'keep the application and four common inputs discoverable');
assert.equal([...pageHtml.matchAll(rendererHint)].length,1,'keep the conditional renderer hint');
const canvasEntry=flatEntryFixture(pageHtml).staged;
const samples = {};
let heldStyle, releaseStyle;
const server = createServer(async (req,res) => {
  try {
    const {pathname,search} = new URL(req.url,'http://localhost');
    const [,mode,path] = pathname.match(/^\/(control|preloaded|canvas)(\/.*)$/) || [];
    assert.ok(path && !path.includes('..'));
    const sample = samples[mode];
    sample.push({path,search,stage:'request',at:performance.now()});
    let bytes, type = types[extname(path)];
    const base = `http://127.0.0.1:${server.address().port}/${mode}/`;
    if(path === '/' || path === paths.style) {
      const data = structuredClone(style);
      const low = Object.values(data.sources).find(source => source.url?.includes('standard_railway_line_low'));
      assert.ok(low,'expected initial world railway source');
      low.url = base+'fixture-tilejson.json';
      const fixture = styleFixture(base,pageHtml,data);
      if(path === '/') {
        bytes = mode==='control' ? fixture.html.replace(hintLine,'').replace(rendererHint,'').replace(styleHint,'').replace(terrainHint,'') : fixture.html;
        type = 'text/html';
      } else bytes = fixture.body;
    } else if(path === '/fixture-tilejson.json') {
      bytes = JSON.stringify({tilejson:'3.0.0',minzoom:0,maxzoom:8,tiles:[base+'tiles/{z}/{x}/{y}.pbf']});
    } else if(path.startsWith('/tiles/')) {
      bytes = Buffer.alloc(0);
      type = 'application/x-protobuf';
    } else if(path.startsWith('/data/')) {
      bytes = JSON.stringify({tiles:[],features:[],countries:{}});
      type = 'application/json';
    } else {
      bytes = await readFile(new URL('.'+path,directory));
    }
    // Common inputs should start while the app entry still has no response.
    if(mode==='canvas' && path===paths.style) await heldStyle;
    if(mode!=='canvas' && path===paths.app) await delay(900);
    sample.push({path,stage:'response',at:performance.now()});
    res.writeHead(200,{'content-type':type||'application/octet-stream','cache-control':'public,max-age=120'}).end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
  browser = await launchBrowser(process.env.STARTUP_TEST_BROWSER ? {executablePath:process.env.STARTUP_TEST_BROWSER} : {});
  for(const mode of ['control','preloaded']) {
    const base = `http://127.0.0.1:${server.address().port}/${mode}/`;
    const context = await browser.newContext({viewport:{width:1000,height:750}});
    try {
      // Match the actual fixture origin even under a project-page subpath.
      await installEmptyMapProviders(context, base, {firstParty:'network'});
      const page = await context.newPage(), exceptions=[];
      page.on('pageerror',error=>exceptions.push(error.message));
      samples[mode] = [];
      const tile = page.waitForResponse(r=>r.url().startsWith(base+'tiles/')&&r.ok(), {timeout:30000});
      await Promise.all([tile,page.goto(base,{waitUntil:'commit'})]);
      const requests = samples[mode].filter(row=>row.stage==='request');
      const appEnd = samples[mode].find(row=>row.path===paths.app&&row.stage==='response').at;
      assert.equal(requests.filter(row=>row.path===paths.app).length,1,'a single application entry');
      const version = requests.find(row=>row.path===paths.app).search;
      const inputs = [paths.style,paths.labels,paths.contour,paths.archive,pin];
      for(const path of inputs){
        const matching = requests.filter(row=>path===pin ? pin.test(row.path) : row.path===path);
        assert.equal(matching.length,1,mode+' should request each input once: '+JSON.stringify(matching));
        if(path!==pin && path!==paths.archive) assert.equal(matching[0].search,version,'HTML preloads use the actual app version');
        if(path===paths.archive) assert.equal(matching[0].search,'','the immutable PMTiles URL is unversioned');
        const shouldPreload=mode==='preloaded'&&(path!==pin||!canvasEntry);
        assert.equal(matching[0].at < appEnd,shouldPreload,mode+' discovery: '+matching[0].path);
      }
      assert.equal(await page.locator('#map canvas.maplibregl-canvas').count(),1,'the real map created its renderer');
      if(pageHtml.includes('data-atlas-bundle="1"'))
        assert.deepEqual(requests.filter(row=>row.path.endsWith('.mjs')).map(row=>row.path),[paths.app]);
      assert.ok(!requests.some(row=>row.path===paths.canvas || row.path.endsWith('/terrain-3d-worker.js')));
      await page.waitForLoadState('networkidle',{timeout:5000}).catch(()=>{});
      assert.deepEqual(exceptions,[]);
      const start=requests[0].at, firstTile=requests.find(row=>row.path.startsWith('/tiles/')).at;
      console.log(mode, Math.round(firstTile-start)+' ms to first fixture railway tile, with every startup input used once');
    } finally {
      await context.close();
    }
  }
  async function canvasStartup(client, engine) {
    heldStyle = new Promise(resolve=>{releaseStyle=resolve;});
    const base = `http://127.0.0.1:${server.address().port}/canvas/`;
    const context = await client.newContext({viewport:{width:412,height:915}});
    try {
      await installEmptyMapProviders(context,base,{firstParty:'network'});
      await context.addInitScript(()=>localStorage.setItem('atlas_disable_webgl','1'));
      const page=await context.newPage(), exceptions=[];
      page.on('pageerror',error=>exceptions.push(error.message));
      samples.canvas=[];
      const canvas=page.waitForResponse(r=>r.url().startsWith(base+paths.canvas.slice(1))&&r.ok(),{timeout:30000});
      await Promise.all([canvas,page.goto(base,{waitUntil:'commit'})]);
      assert.equal(await page.locator('canvas.atlas-flat-preview').count(),0,'style is still required');
      releaseStyle();
      await page.locator('canvas.atlas-flat-preview').waitFor({timeout:30000});
      await page.waitForLoadState('networkidle',{timeout:15000});
      const requests=samples.canvas.filter(r=>r.stage==='request');
      assert.equal(requests.filter(r=>r.path===paths.canvas).length,1);
      const styles=requests.filter(r=>r.path===paths.style);
      assert.equal(styles.length,1,engine+' must fetch the style only once');
      assert.equal(styles[0].search,requests.find(r=>r.path===paths.app).search);
      assert.ok(!requests.some(r=>r.path.includes('/maplibre-gl-') || r.path.endsWith('/terrain-3d-worker.js')));
      assert.ok(!requests.some(r=>r.path.endsWith('/frequency-manifest.json')));
      assert.deepEqual(exceptions,[]);
      console.log(engine,'Canvas and style each load once without WebGL, 3D terrain or service metadata');
    } finally {releaseStyle();await context.close();}
  }
  if(canvasEntry) {
    await canvasStartup(browser,'Chromium');
    const webkit=await launchBrowser({engine:'webkit'});
    try {await canvasStartup(webkit,'WebKit');} finally {await webkit.close();}
  }
} finally {
  try { await browser?.close(); }
  finally {server.closeAllConnections();await new Promise(r=>server.close(r));}
}
