import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {buildStationSearchPacks} from './build-station-search-packs.mjs';
import {stationSearchPreviewEntry} from './station-search-preview-entry.mjs';
import {launchBrowser} from './browser.mjs';
import {createPreviewServer} from './serve.mjs';

const engine=process.argv.includes('--firefox')?'firefox':'chromium';
const canvas=engine==='firefox'||process.argv.includes('--canvas');
// Replay observed cold first-party durations on loopback only. The regular
// CI fixture stays fast; paused clocks exercise the same deadlines in unit CI.
let replayCold=process.argv.includes('--cold-latency');
const configuredCold=replayCold;
const legacyShell=process.argv.includes('--legacy-shell');
const temporary=await mkdtemp(join(tmpdir(),'atlas-search-browser-'));
const packRoot=join(temporary,'packs');
const records=[
 {id:'node-2',lon:121.32,lat:24.99,feature:'station',station:'train',state:'present',name:'桃園',osm_version:2},
 {id:'way-2',lon:121.21,lat:25.01,feature:'station',station:'train',state:'present',name:'高鐵桃園站',osm_version:1},
];
// Same-name matches alongside a further named terminal beyond the first page.
const extra=Array.from({length:11},(_,n)=>({
 id:`node-${100+n}`,lon:121,lat:24.8+n*.01,feature:'station',state:'present',
 name:n===10?'Fixture Junction Express Terminal':'Fixture Junction',osm_version:1,
}));
records.push(...extra);
const recordsBytes=gzipSync(JSON.stringify(records)), index='fixture-browser-search';
const sourceBytes=gzipSync(JSON.stringify({schema:1,
 origin:{index,storageHash:createHash('sha256').update(recordsBytes).digest('hex')},
 stations:[{id:'node-2',version:2,labels:{'name:en':'Taoyuan',uic_name:'Coastal North'},context:{operator:'TRA'}},
 {id:'way-2',version:1,labels:{'name:en':'Taoyuan HSR Station'},context:{operator:'THSR'}}]}));
const info=await buildStationSearchPacks({recordsBytes,sourceBytes,manifest:{schema:1,complete:true,stations:records.length,source:'OpenStreetMap via the Geofabrik extracts',generated:'2026-12-04T00:00:00Z',extract:{index}},out:packRoot});
const entry=await readFile(new URL('../styles/index.html',import.meta.url),'utf8');
const stagedEntry=stationSearchPreviewEntry(entry,legacyShell?null:info);
const styles=createPreviewServer().listeners('request')[0];
const packs=createPreviewServer({root:packRoot}).listeners('request')[0];
const reads=[], unrelatedData=[];
let refuseRange=false;
const server=createServer(async (req,res)=>{
 const prefix='/data/station-search/';
 if(new URL(req.url,'http://localhost').pathname==='/'){
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(stagedEntry);return;
 }
 if(!req.url.startsWith(prefix)){
   // This check isolates search while exercising the actual UI. CI also
   // downloads the worldwide site into styles/data; loading it here competes
   // with the timed range lookup and can put visible stations in the map.
   // The other browser checks on that artifact still cover its real data.
   if(req.url.startsWith('/data/')){
     unrelatedData.push(req.url);res.writeHead(404).end();return;
   }
   return styles(req,res);
 }
 reads.push({url:req.url,range:req.headers.range});
 if(replayCold){
   const manifest=req.url.endsWith('/manifest.json');
   if(manifest){
     res.writeHead(200,{'Content-Type':'application/json'});
     res.flushHeaders();
   }
   const duration=req.headers.range ? 9240 : manifest ? 3100 : 2950;
   await new Promise(resolve=>setTimeout(resolve,duration));
   if(res.destroyed)return;
   if(manifest){
     res.end(await readFile(join(packRoot,'manifest.json')));
     return;
   }
 }
 req.url='/'+req.url.slice(prefix.length);
 if(refuseRange&&req.headers.range){
   res.writeHead(200,{'Content-Type':'application/octet-stream'});res.end('ignored range');return;
 }
 return packs(req,res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const prefs=engine==='firefox'?{firefoxUserPrefs:{'webgl.disabled':true},executablePath:process.env.FIREFOX_EXECUTABLE}:{
  executablePath:process.env.CHROMIUM_EXECUTABLE};
let browser,page;
const errors=[], searchTraffic=[];
let providerQueries=0;
let release;
const slow=new Promise(r=>{release=r;});
try{
  browser=await launchBrowser({engine,...prefs,timeout:15000});
  const context=await browser.newContext({viewport:{width:1100,height:800},reducedMotion:'reduce'});
  if(canvas&&engine!=='firefox')await context.addInitScript(()=>localStorage.setItem('atlas_disable_webgl','1'));
  await context.route(u=>u.origin!==origin,async route=>{
   const url=new URL(route.request().url());
   const station=url.hostname==='api.openrailwaymap.org'&&url.pathname.includes('facility');
   const place=url.hostname==='nominatim.openstreetmap.org'&&url.pathname.endsWith('search');
   if(station||place){providerQueries++;await slow;await route.fulfill({status:503,body:'offline fixture'}).catch(()=>{});}
   else await route.abort().catch(()=>{});
  });
  page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  const ownSearch=url=>url.startsWith(origin+'/data/station-search/');
  page.on('response',response=>{
    if(ownSearch(response.url()))searchTraffic.push({path:new URL(response.url()).pathname,status:response.status()});
  });
  page.on('requestfailed',request=>{
    if(ownSearch(request.url()))searchTraffic.push({path:new URL(request.url()).pathname,failure:request.failure()?.errorText});
  });
  await page.goto(origin+'/?language=en#3/0/0',{waitUntil:'domcontentloaded',timeout:15000});
  const selector=canvas?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas';
  await page.locator(selector).waitFor({timeout:15000});
  await page.waitForFunction(()=>document.body.dataset.appStarted==='true',null,{polling:50});
  assert.equal(reads.length,0,'no index fetch before submitting a search');
  const input=page.locator('#search-input'), status=page.locator('#search-status');
  await input.fill('Taoyuan'); const started=Date.now(); await input.press('Enter');
  const row=page.locator('#search-results button').filter({hasText:'Taoyuan HSR Station'});
  await row.waitFor({timeout:configuredCold?22_000:3500});
  const matchedAfterMs=Date.now()-started;
  replayCold=false;
  if(configuredCold){
    assert.ok(matchedAfterMs>=(legacyShell?15_000:12_000),'staged directory/range after both external provider deadlines');
    assert.match(await status.innerText(),/station search and place search unavailable/);
  }else assert.match(await status.innerText(),/while other sources load/);
  assert.equal(await page.locator('#search-results button').count(),2);
  assert.equal(reads.filter(x=>x.range).length,1);
  assert.equal(reads.filter(x=>x.url.endsWith('/manifest.json')).length,legacyShell?1:0);
  assert.equal(reads.length,legacyShell?3:2,'positive query uses one directory and range plus only the legacy manifest');
  const packed=reads.find(x=>x.range);assert.match(packed.range,/^bytes=\d+-\d+$/);
  await row.click(); await page.locator('#search-results').waitFor({state:'hidden'});
  release();
  await page.waitForFunction(()=>document.querySelector('#search-results').hidden&&document.querySelector('#search-status').hidden,null,{polling:50,timeout:4500});
  refuseRange=true;
  await input.fill('Taoyuan'); await input.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#search-status')?.textContent?.includes('Search is unavailable')||
    document.querySelector('#search-status')?.textContent?.includes('Atlas station index unavailable'),null,{polling:50,timeout:8500});
  assert.equal(reads.filter(x=>x.url.endsWith('/manifest.json')).length,legacyShell?2:0,'integrity failure must not trigger recovery');
  assert.ok(await page.locator('#search-results').isHidden(),'no phantom rows from a full or misranged response');
  refuseRange=false;
  const beforeRailway=reads.filter(x=>x.range).length;
  await input.fill('Coastal North'); await input.press('Enter');
  const railway=page.locator('#search-results button[data-result-key]').filter({hasText:'Taoyuan'});
  await railway.waitFor({timeout:5500});
  assert.equal(await railway.getAttribute('data-result-key'),JSON.stringify(['rail','node','2']));
  assert.doesNotMatch(await railway.innerText(),/Coastal North/,'an alternative match leaves the primary title intact');
  assert.equal(reads.filter(x=>x.range).length,beforeRailway+1);
  const priorRanges=reads.filter(x=>x.range).length;
  await input.fill('Fixture Junction'); await input.press('Enter');
  const results=page.locator('#search-results');
  const more=results.getByRole('button',{name:'Show 3 more railway results'});
  await more.waitFor({timeout:5500});
  await page.waitForFunction(()=>!document.getElementById('search-status').textContent.includes('while other sources load'),null,{timeout:8500});
  const terminal=results.getByRole('button',{name:/Fixture Junction Express Terminal/});
  assert.equal(await terminal.count(),0,'the default first page stays compact');
  const afterLookup=[reads.length,providerQueries];
  assert.equal(reads.filter(x=>x.range).length,priorRanges+1,'one range for the broad query');
  await more.focus();await more.press('Enter');
  await terminal.waitFor();
  assert.deepEqual([reads.length,providerQueries],afterLookup,'expansion issues no additional lookup');
  assert.equal(await results.locator(':focus').count(),1,'focus stays in the results after expansion');
  await terminal.click();
  await results.waitFor({state:'hidden'});
  assert.match(await page.locator('#detail-content h2').textContent(),/Fixture Junction Express Terminal/);
  console.log('PASS '+engine+' '+(canvas?'Canvas':'WebGL')+' at '+matchedAfterMs+'ms: real Atlas entry shows two off-screen names independently of external failures, no startup index traffic, one exact range, early selection stays closed, full-file reply rejected; wider namesake query expands from the same range and navigates to the terminal.');
}catch(error){
  console.error(JSON.stringify({engine,reads,searchTraffic,isolatedDataRequests:unrelatedData.length,errors:errors.slice(0,8),
    status:await page?.locator('#search-status').textContent({timeout:500}).catch(()=>null)}));
  throw error;
}finally{
  release();
  try{await browser?.close();}
  finally{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(temporary,{recursive:true,force:true});}
}
