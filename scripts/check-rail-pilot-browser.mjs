// The default exercises only the committed synthetic OSM fixture. --geographic
// reads the built regional candidate on disk. No provider traffic leaves Chrome.
import assert from 'node:assert/strict';
import {readFile, mkdir} from 'node:fs/promises';
import http from 'node:http';
import {resolve} from 'node:path';
import {launchBrowser} from './browser.mjs';
import {createPreviewServer} from './serve.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {PMTiles, FileSource} from 'pmtiles';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {flatCamera} from '../styles/flat-camera.mjs';

const geographic = process.argv.includes('--geographic');
const folder = geographic ? 'styles/data/rail-pilot' : 'tests/fixtures/rail-pilot';
const current = JSON.parse(await readFile(resolve(folder,'current.json')));
const manifest = JSON.parse(await readFile(resolve(folder,current.current)));
assert.equal(manifest.source.kind === 'synthetic',!geographic);
if (geographic) {
  const archive = async group => {
    const file = manifest.archives[group].file;
    return new PMTiles(new FileSource(new File([await readFile(resolve(folder,file))],file)));
  };
  const tracks = await archive('tracks'), stations = await archive('stations');
  const features = async (source,x,y,layer) => {
    const tile = new VectorTile(new Pbf((await source.getZxy(14,x,y)).data));
    const data = tile.layers[layer];
    return Array.from({length:data.length}, (_,i)=>data.feature(i));
  };
  const km = await features(tracks,14555,6450,'railway_text_km');
  assert.ok(km.some(f=>f.type===1 && f.properties.id==='13614678978-1' && f.properties.pos==='2.7'));
  const groups = await features(stations,14552,6451,'standard_railway_grouped_station_areas');
  assert.ok(groups.some(f=>f.type===3 && f.properties.id===9191966));
  for (const x of [14551,14552]) {
    const lines = await features(tracks,x,6451,'railway_line_high');
    assert.ok(lines.some(f=>f.type===2 && f.properties.id==='849468998-0' && f.properties.gaugeint0===1435));
  }
}
const site = createPreviewServer();
const data = createPreviewServer({root:resolve(folder)});
const prefix = '/data/rail-pilot/';
const server = http.createServer((req,res) => {
  if (!req.url.startsWith(prefix)) return site.emit('request',req,res);
  req.url = '/' + req.url.slice(prefix.length);
  data.emit('request',req,res);
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const base = 'http://127.0.0.1:'+server.address().port+'/';
const browser = await launchBrowser();
const ledger = [];
const view = geographic ? {center:[139.76699672,35.68020429], name:'Tokyo',station:'node/11329319854',line:[139.76752047,35.68367123]} :
  {center:[139.76735,35.6812], name:'Atlas Test Station', station:'node/1',
   track:'way/10', line:[139.7656,35.68125]};
const contexts = [], errors = [];
async function check(flat, mobile, baseline = false) {
  const viewport = mobile ? {width:390,height:844} : {width:1024,height:768};
  const context = await browser.newContext({viewport,deviceScaleFactor:1,isMobile:mobile,hasTouch:mobile});
  contexts.push(context);
  await installEmptyMapProviders(context,base,{realArchiveClient:true});
  const page = await context.newPage();
  const forbidden = [], ranges = [], xyzRequests = [];
  const mock = {};
  if (baseline) for(const [group,a] of Object.entries(manifest.archives)){
    const bytes=await readFile(resolve(folder,a.file));
    mock[group]=new PMTiles(new FileSource(new File([bytes],a.file)));
  }
  await page.route('https://openrailwaymap.app/**',async route => {
    if (baseline) {
      const path = new URL(route.request().url()).pathname;
      const match = /^\/([a-z_,]+)\/(\d+)\/(\d+)\/(\d+)$/.exec(path);
      assert.ok(match, 'unexpected metadata: '+path);
      const group = match[1].startsWith('railway_line_high') ? 'tracks' :
        match[1].startsWith('standard_railway_text_stations') ? 'stations' : undefined;
      const data = group && await mock[group].getZxy(...match.slice(2).map(Number));
      const body = Buffer.from(data?.data || []);
      xyzRequests.push({bytes:body.length});
      return route.fulfill({contentType:'application/x-protobuf',body});
    }
    forbidden.push(route.request().url());return route.abort('blockedbyclient');
  });
  let outage;
  const broken = 'd'.repeat(64), brokenName = 'manifest-'+broken+'.json';
  await page.route(base+'data/rail-pilot/**',route=>{
    const file = new URL(route.request().url()).pathname.split('/').pop();
    if(outage && file==='current.json')return route.fulfill({json:{
      current:brokenName,previous:outage==='partial'?current.current:null}});
    if(outage && file===brokenName)return route.fulfill({json:{...manifest,generation:broken,
      archives:{...manifest.archives,stations:{...manifest.archives.stations,file:'stations-'+broken+'.pmtiles',sha256:broken}}}});
    if(outage && file==='stations-'+broken+'.pmtiles')return route.fulfill({status:404,body:''});
    return route.continue();
  });
  page.on('response',response=>{
    if (response.url().startsWith(base+'data/rail-pilot/') && response.url().endsWith('.pmtiles'))
      ranges.push({file:new URL(response.url()).pathname.split('/').pop().split('-')[0],
        range:response.request().headers().range,status:response.status(),bytes:Number(response.headers()['content-length'])});
  });
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(flat=>{
    if(flat)localStorage.setItem('atlas_disable_webgl','1');
    window.drawnPilotText=new Set();window.stationCounts=new Set();
    const fill=CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText=function(s,...args){
      if(this.canvas.classList.contains('atlas-flat-preview')){
        window.drawnPilotText.add(String(s));
        if(this.fillStyle==='#7a4a08' && /^\d+$/.test(s))window.stationCounts.add(Number(s));
      }
      return fill.call(this,s,...args);
    };
  }, flat);
  const link = (z,c) => base+(baseline?'?':'?railPilot=tokyo&')+'mode=infrastructure&language=en&detail=0&relief=0&inactive=0&transport=0&destinations=0&constraints=0#'+z+'/'+c[1]+'/'+c[0];
  await page.goto(link(15,view.center),{waitUntil:'domcontentloaded'});
  const canvas = page.locator(flat?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas');
  await canvas.waitFor();
  const until = (fn,arg) => page.waitForFunction(fn,arg,{timeout:75000});
  if(!flat)await until(()=>document.body.dataset.mapReady==='true');
  if(await page.locator('#controls').isVisible())await page.locator('#collapse').click();
  if(!baseline)await page.waitForFunction(()=>/\d{4}-\d{2}-\d{2}/.test(document.querySelector('.rail-pilot-status')?.textContent),null,{timeout:45000});
  if (!flat) await page.evaluate(async()=>{window.pilotMap=(await import(document.querySelector('script[type="module"]').src)).map;});
  if(flat)await until(name=>[...window.drawnPilotText].some(s=>s.includes(name)),view.name);
  else {
    await until(name=>window.pilotMap.queryRenderedFeatures().some(f=>f.source==='stations' &&
      f.layer.type==='symbol' && f.properties.atlas_name?.includes(name)),view.name);
    await until(()=>window.pilotMap.queryRenderedFeatures({layers:['infrastructure-tracks']}).length>0);
  }
  // Hit the actual drawn map. The inspector must link to the OSM station/way.
  const box = await canvas.boundingBox();
  const point = async coord => flat ? flatCamera({center:view.center,zoom:15,width:box.width,height:box.height}).project(coord) :
    page.evaluate(c=>{const p=window.pilotMap.project(c);return [p.x,p.y];},coord);
  const inspect = async (coord, type) => {
    const [x,y] = await point(coord);
    if(mobile)await canvas.tap({position:{x,y}});else await canvas.click({position:{x,y}});
    const anchor=page.locator('#detail-content a[href*="openstreetmap.org/'+type+'"]');
    await anchor.first().waitFor({timeout:10000});
    const href=await anchor.first().getAttribute('href');
    await page.locator('#details-close').click();
    return href;
  };
  const station = await inspect(view.center,view.station||'node/');
  const track = await inspect(view.line||[139.7687,35.6827],view.track||'way/');
  const countValues=flat ? ()=>[...window.stationCounts] : ()=>window.pilotMap.queryRenderedFeatures({layers:['infrastructure-station-tracks']}).map(f=>f.properties.tracks);
  await until(flat ? ()=>window.stationCounts.size>0 : ()=>window.pilotMap.queryRenderedFeatures({layers:['infrastructure-station-tracks']}).length>0);
  const counts=await page.evaluate(countValues);
  if(geographic){
    assert.ok(['1352560858','1352560859'].some(id=>track.endsWith('/way/'+id)),track);
    assert.ok(counts.includes(21) || counts.includes(23),counts.join(','));
  }else assert.ok(counts.includes(2),'Expected the two-track fixture badge');
  const reads=baseline?xyzRequests:ranges, before=reads.length;
  await page.getByRole('button',{name:/More detail/}).click();
  await until(()=>document.querySelector('button[title^="More detail"]')?.title.match(/50%|high tile detail/));
  await page.getByRole('button',{name:/More detail/}).click();
  await until(()=>document.querySelector('button[title^="More detail"]')?.title.match(/25%|highest tile detail/));
  if (process.argv.includes('--capture')) {
    await mkdir('browser-review',{recursive:true});
    await page.screenshot({path:`browser-review/rail-pilot-${geographic?'osm':baseline?'fixture-xyz':'fixture'}-${flat?'canvas':'webgl'}-${mobile?'mobile':'desktop'}.png`, timeout:90000});
  }
  // A linked camera change in the existing page crosses the published edge.
  await page.evaluate(()=>{location.hash='11/35.6812/139.920';});
  await until(flat=>flat ? Math.abs(Number(document.querySelector('#map').dataset.flatCenter.split(',')[0])-139.920)<0.001
    : Math.abs(window.pilotMap.getCenter().lng-139.920)<0.001,flat);
  const cx=box.x+box.width/2,cy=box.y+box.height/2;
  await page.mouse.move(cx,cy);await page.mouse.down();await page.mouse.move(cx-145,cy,{steps:12});await page.mouse.up();
  if(!baseline)await until(()=>document.querySelector('.rail-pilot-status').textContent.includes('outside coverage'));
  await page.evaluate(c=>{location.hash='12/'+c[1]+'/'+c[0];},view.center);
  if(!baseline)await until(()=>/\d{4}-\d{2}-\d{2}/.test(document.querySelector('.rail-pilot-status').textContent));
  assert.deepEqual(forbidden,[]);
  assert.ok(ranges.every(r=>r.status===206 && /^bytes=\d+-\d+$/.test(r.range)));
  if(!baseline)for(const group of ['tracks','stations'])assert.ok(ranges.some(r=>r.file===group));
  ledger.push({baseline,flat,mobile,station,track,counts,coldRequests:before,coldBytes:reads.slice(0,before).reduce((n,r)=>n+r.bytes,0),
    requests:reads.length,bytes:reads.reduce((n,r)=>n+r.bytes,0),orm:forbidden.length});
  await page.waitForLoadState('networkidle',{timeout:30000});
  if(!geographic && !baseline){
    await page.goto(link(15,view.center),{waitUntil:'domcontentloaded'});
    outage='partial';
    await page.reload({waitUntil:'domcontentloaded'});
    await until(()=>document.querySelector('.rail-pilot-status')?.textContent.includes('last-good'));
    if(flat)await until(name=>[...window.drawnPilotText].some(text=>text.includes(name)),view.name);
    else {
      await page.evaluate(async()=>{window.pilotMap=(await import(document.querySelector('script[type="module"]').src)).map;});
      await until(name=>window.pilotMap?.queryRenderedFeatures().some(f=>f.source==='stations' && f.layer.type==='symbol' && f.properties.atlas_name?.includes(name)), view.name);
    }
    outage='missing';
    await page.evaluate(()=>localStorage.removeItem('atlas-rail-pilot:'+new URL('./data/rail-pilot/',location.href).href));
    await page.reload({waitUntil:'domcontentloaded'});
    await until(()=>document.querySelector('.rail-pilot-status')?.textContent.includes('data unavailable'));
    assert.deepEqual(forbidden,[]);
    ledger.at(-1).outages=['rendered previous complete pair','fresh browser unavailable'];
  }
  await context.close();contexts.pop();
}
try{
  for(const flat of [false,true]) await check(flat,false);
  if(!geographic)for(const flat of [false,true])await check(flat,false,true);
  if(geographic)for(const flat of [false,true])await check(flat,true);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({generation:manifest.generation,ledger},null,2));
}catch(error){
  for(const context of contexts)for(const page of context.pages()) console.error(await page.evaluate(()=>({
    status:document.querySelector('#map-status')?.textContent, pilot:document.querySelector('.rail-pilot-status')?.textContent,
    labels:[...window.drawnPilotText||[]].slice(-10), details:document.querySelector('#detail-content')?.textContent,
    hits:window.pilotMap?.queryRenderedFeatures().filter(f=>['stations','railway'].includes(f.source)).slice(0,8).map(f=>[f.layer.id,f.properties.id,f.properties.atlas_name])
  })), errors);
  throw error;
}finally{
  for(const context of contexts)await context.close();
  await browser.close();server.close();
}
