import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {launchBrowser} from './browser.mjs';
import vtPbf from 'vt-pbf';
import {createPreviewServer} from './serve.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {encodeBundle} from '../styles/tile-bundles.mjs';

const html=(await readFile('styles/index.html','utf8'));
const preview=createPreviewServer({root:'styles'});
const style=JSON.parse(await readFile('styles/world.style.json','utf8'));
const curated='Curated Hub';
const curatedLon=7.03125;
const curatedLat=Math.atan(Math.sinh(Math.PI*(1-2*7.5/16)))*180/Math.PI;
style.sources.stationMajor.data={type:'FeatureCollection',features:[{
  type:'Feature',id:'fixture-hub',geometry:{type:'Point',coordinates:[curatedLon,curatedLat]},
  properties:{id:'node-46103',osm_type:'node',osm_id:'46103',tier:3,rank:1,feature:'station',station:'train'},
}]};
const manifest={complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,
  stations:1,tiles:2,bundles:1,polar:0,pendingRegions:0,completedRegions:32};
const index={zoom:3,bundles:['4/3']};
let mode='complete',curatedUnavailable=false,denseFallback=false;
const seen=[], curatedRequests=[];
const bytes=(layer,...points)=>vtPbf.fromGeojsonVt({[layer]:{features:points.map(([id,name,coordinates])=>({
  type:1,id,geometry:[coordinates],
  tags:{id:'node-'+id,osm_id:String(id),osm_type:'node',name,feature:'station',state:'present',station:'train'},
}))}},{version:2});
const centre=2048;
const world='Snapshot-only railway station';
const established='Established fallback station';
const layer='atlas_station_points';
const bundle=gzipSync(encodeBundle(new Map([
  ['4/8/7',bytes(layer,[46101,world,[centre,centre]])],
  ['3/4/3',bytes(layer,[46101,world,[centre/2,2048+centre/2]])],
])));
const newName='Different snapshot railway station';
const newBundle=gzipSync(encodeBundle(new Map([
 ['4/8/7',bytes(layer,[46991,newName,[centre,centre]])],
 ['3/4/3',bytes(layer,[46991,newName,[centre/2,2048+centre/2]])]
])));
const digest=data=>createHash('sha256').update(data).digest('hex');
const fallbackLayer='standard_railway_text_stations_low';
const establishedPoint=[46102,established,[centre+768,centre]];
const fallback=bytes(fallbackLayer,establishedPoint);
const clusteredFallback=bytes(fallbackLayer,establishedPoint,
  [46104,'Close station west',[768,centre]],
  [46105,'Close station east',[792,centre]]);
const fallbackTile=()=>Buffer.from(denseFallback?clusteredFallback:fallback);
const server=createServer((req,res)=>{
  const path=new URL(req.url,'http://local').pathname;
  const write=(type,body)=>res.writeHead(200,{'content-type':type,'cache-control':'no-store'}).end(body);
  if(path==='/')return write('text/html',html);
  if(path==='/world.style.json'){
    if(mode!=='selected-only')return write('application/json',JSON.stringify(style));
    const selectedStyle=structuredClone(style);
    selectedStyle.sources.stationMajor.data.features[0].properties.tier=5;
    return write('application/json',JSON.stringify(selectedStyle));
  }
  if(path==='/major-stations.geojson')return write('application/json','{"type":"FeatureCollection","features":[]}');
  if(path.startsWith('/data/station-points/')){
    seen.push(path);
    if(path.endsWith('/manifest.json'))return write('application/json',JSON.stringify({...manifest,tilesDigest:digest(mode==='coherent-new'?newBundle:bundle)}));
    if(path.endsWith('/index.json'))return write('application/json',JSON.stringify(index));
    if(path.endsWith('/3/4/3.bundle.gz'))return write('application/gzip',mode==='coherent-old'?bundle:newBundle);
    return res.writeHead(404).end();
  }
  if(path==='/station-low-fixture.json')return write('application/json',JSON.stringify({minzoom:4,maxzoom:4,tiles:[origin+'/station-low-fixture/{z}/{x}/{y}.pbf']}));
  if(path.startsWith('/station-low-fixture/'))return write('application/x-protobuf',path.endsWith('/4/8/7.pbf')?fallbackTile():Buffer.alloc(0));
  return preview.emit('request',req,res);
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const lat=Math.atan(Math.sinh(Math.PI*(1-2*7.5/16)))*180/Math.PI;
async function expectCuratedRequests(count,requests){
  for(let i=0;i<120;i++){
    if(requests.filter(path=>/\/8\/\d+\/\d+$/.test(path)).length>=count)return;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('expected '+count+' curated name requests: '+JSON.stringify(requests));
}
const profile=await mkdtemp(join(tmpdir(),'atlas-world-stations-'));
let browser,engine;
try{
  engine=await launchBrowser({engine:'firefox',headless:false,executablePath:process.env.FIREFOX_EXECUTABLE,firefoxUserPrefs:{'webgl.disabled':true}});
  browser=await engine.newContext({viewport:{width:960,height:640},deviceScaleFactor:2,serviceWorkers:'block'});
  await installEmptyMapProviders(browser,origin+'/',{firstParty:'network'});
  await browser.route(url=>url.pathname.includes('standard_railway_text_stations_low'),route=>{
    const p=new URL(route.request().url()).pathname;
    if(/\/\d+\/\d+\/\d+$/.test(p))return route.fulfill({contentType:'application/x-protobuf',headers:{'access-control-allow-origin':'*'},
      body:p.endsWith('/4/8/7')?fallbackTile():Buffer.alloc(0)});
    return route.fulfill({json:{minzoom:4,maxzoom:4,tiles:[origin+'/station-low-fixture/{z}/{x}/{y}.pbf']}});
  });
  await browser.route(url=>/\/standard_railway_text_stations(?:$|[,/])/.test(url.pathname),route=>{
    const p=new URL(route.request().url()).pathname;
    curatedRequests.push(p);
    if(/\/\d+\/\d+\/\d+$/.test(p)&&curatedUnavailable)return route.fulfill({
      status:404,headers:{'access-control-allow-origin':'*'},body:''});
    if(/\/\d+\/\d+\/\d+$/.test(p))return route.fulfill({contentType:'application/x-protobuf',headers:{'access-control-allow-origin':'*'},
      body:p.endsWith('/8/133/120')?Buffer.from(bytes('standard_railway_text_stations',[46103,curated,[0,0]])):Buffer.alloc(0)});
    return route.fulfill({json:{minzoom:8,maxzoom:8,tiles:['https://openrailwaymap.app/standard_railway_text_stations/{z}/{x}/{y}']}});
  });
  const searchRequests=[];
  await browser.route(url=>(url.hostname==='api.openrailwaymap.org'&&url.pathname==='/v2/facility')||
    (url.hostname==='nominatim.openstreetmap.org'&&url.pathname==='/search'),route=>{
    searchRequests.push(new URL(route.request().url()).hostname);
    return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'},body:''});
  });
  async function searchCurated(p){
    searchRequests.length=0;
    if(!await p.locator('#search-input').isVisible())await p.locator('#controls-open').click();
    const input=p.locator('#search-input');
    await input.fill(curated);
    await input.press('Enter');
    const status=p.locator('#search-status');
    await status.waitFor({state:'visible',timeout:5000});
    await p.waitForFunction(()=>/Search (?:incomplete|is unavailable)/.test(document.querySelector('#search-status')?.textContent),
      undefined,{timeout:5000});
    assert.deepEqual([...searchRequests].sort(),['api.openrailwaymap.org','nominatim.openstreetmap.org']);
    return p.locator('#search-results button').filter({hasText:curated});
  }
  for(const [state,id,name] of [
    ['coherent-old',46101,world],['coherent-new',46991,newName],['mixed-old-manifest',46991,newName]
  ]){
    mode=state;seen.length=0;
    const page=await browser.newPage(), errors=[];page.on('response',r=>{if(r.status()>=400&&r.url().startsWith(origin)&&!(r.status()===404&&['/data/service-routes/frequency-manifest.json','/data/mainline-reference/manifest.json','/data/branch-lines/index.json','/data/lifecycle/index.json'].includes(new URL(r.url()).pathname)))errors.push(r.status()+' '+r.url())});page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    try{
      page.on('pageerror',e=>errors.push(e.message));
      await page.addInitScript(()=>localStorage.setItem('atlas_disable_webgl','1'));
      await page.goto(origin+'/?names=0&stations=1&relief=0&transport=0&destinations=0&constraints=0&detail=0#4/'+lat+'/11.25');
      await page.locator('canvas.atlas-flat-preview').waitFor({timeout:9000}).catch(async e=>{console.error({errors,status:await page.locator('#map-status').textContent(),body:(await page.locator('body').innerText()).slice(0,450),seen});throw e;});
      await page.waitForFunction(()=>{const c=document.querySelector('canvas.atlas-flat-preview'),k=c.width/c.clientWidth;
        return c.getContext('2d').getImageData(Math.round(480*k)-3,Math.round(320*k)-3,7,7).data
          .some((v,i,a)=>i%4===0&&v>155&&v<236&&a[i+1]<240&&a[i+2]<236&&a[i+3]===255);
      },undefined,{timeout:12000});
      await page.mouse.click(480,320);
      await page.getByRole('heading',{name,exact:true}).waitFor({timeout:5000});
      await page.locator('#detail-content a[href="https://www.openstreetmap.org/node/'+id+'"]').waitFor({timeout:3000});
      assert.equal(await page.locator('#names').isChecked(),false);
      assert.equal(seen.filter(path=>path.endsWith('manifest.json')).length,1);
      assert.equal(seen.filter(path=>path.endsWith('index.json')).length,1);
      assert.equal(seen.filter(path=>path.endsWith('.bundle.gz')).length,1);
      assert.deepEqual(errors,[]);
      console.log(JSON.stringify({state,id,name,manifestDigest:digest(state==='coherent-new'?newBundle:bundle),
        servedBundleDigest:digest(state==='coherent-old'?bundle:newBundle),paths:[...seen],errors}));
    }finally{await page.close();}
  }
} finally {
  await browser?.close();
  await engine?.close();
  server.close();
  await rm(profile,{recursive:true,force:true});
}
