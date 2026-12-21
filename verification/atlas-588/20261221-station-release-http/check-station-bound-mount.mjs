import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
const {firefox}=await import(process.env.ATLAS_PLAYWRIGHT_MODULE||'playwright');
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
    if(path.endsWith('/manifest.json'))return write('application/json',JSON.stringify({...manifest,memberIdentity:{version:1,sha256Atb1:{'4/3':digest(gunzipSync(['coherent-new','mixed-new-manifest'].includes(mode)?newBundle:bundle))}}}));
    if(path.endsWith('/index.json'))return write('application/json',JSON.stringify(index));
    if(path.endsWith('/3/4/3.bundle.gz'))return write('application/gzip',['coherent-old','mixed-new-manifest'].includes(mode)?bundle:newBundle);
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
const webgl=process.env.ATLAS_RENDERER==='webgl';
const profile=await mkdtemp(join(tmpdir(),'atlas-world-stations-'));
let browser;
try{
  browser=await firefox.launchPersistentContext(profile,{headless:false,executablePath:process.env.FIREFOX_EXECUTABLE,
    viewport:{width:960,height:640},deviceScaleFactor:2,serviceWorkers:'block',firefoxUserPrefs:{'webgl.disabled':!webgl,'webgl.force-enabled':webgl}});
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
    ['coherent-old',46101,world],['coherent-new',46991,newName],['mixed-old-manifest',46102,established],['mixed-new-manifest',46102,established]
  ]){
    mode=state;seen.length=0;const px=state.startsWith('mixed')?576:480;
    const page=await browser.newPage(), errors=[];
    try{
      page.on('pageerror',e=>errors.push(e.message));
      await page.addInitScript(v=>localStorage.setItem('atlas_disable_webgl',v),webgl?'0':'1');
      await page.goto(origin+'/?names=0&stations=1&relief=0&transport=0&destinations=0&constraints=0&detail=0#4/'+lat+'/11.25');
      if(webgl){
        await page.locator('canvas.maplibregl-canvas').waitFor();
        await page.evaluate(async()=>{window.fixtureMap=(await import(document.querySelector('script[type="module"][src*="app.mjs"]').src)).map;});
        await page.waitForFunction(({px,id})=>window.fixtureMap?.queryRenderedFeatures([[px-4,316],[px+4,324]])
          .some(f=>f.properties?.id==='node-'+id||String(f.properties?.osm_id)===String(id)),{px,id},{timeout:12000});
        if(state.startsWith('mixed')){
          const stale=await page.evaluate(()=>window.fixtureMap.queryRenderedFeatures([[474,314],[486,326]])
            .filter(f=>['node-46101','node-46991'].includes(f.properties?.id)));
          assert.deepEqual(stale,[]);
        }
      }else{
      await page.locator('canvas.atlas-flat-preview').waitFor();
      await page.waitForFunction((px)=>{const c=document.querySelector('canvas.atlas-flat-preview'),k=c.width/c.clientWidth;
        return c.getContext('2d').getImageData(Math.round(px*k)-3,Math.round(320*k)-3,7,7).data
          .some((v,i,a)=>i%4===0&&v>155&&v<236&&a[i+1]<240&&a[i+2]<236&&a[i+3]===255);
      },px,{timeout:12000});
      }
      if(state.startsWith('mixed')){
        await page.mouse.click(480,320);
        assert.equal(await page.getByRole('heading',{name:world,exact:true}).isVisible(),false);
        assert.equal(await page.getByRole('heading',{name:newName,exact:true}).isVisible(),false);
      }
      await page.mouse.click(px,320);
      await page.getByRole('heading',{name,exact:true}).waitFor({timeout:5000});
      await page.locator('#detail-content a[href="https://www.openstreetmap.org/node/'+id+'"]').waitFor({timeout:3000});
      assert.equal(await page.locator('#names').isChecked(),false);
      assert.equal(seen.filter(path=>path.endsWith('manifest.json')).length,1);
      assert.equal(seen.filter(path=>path.endsWith('index.json')).length,1);
      assert.ok(seen.filter(path=>path.endsWith('.bundle.gz')).length>=1);
      assert.deepEqual(errors,[]);
      console.log(JSON.stringify({renderer:webgl?"webgl":"canvas",state,id,name,manifestDigest:digest(gunzipSync(['coherent-new','mixed-new-manifest'].includes(state)?newBundle:bundle)),
        servedBundleDigest:digest(gunzipSync(['coherent-old','mixed-new-manifest'].includes(state)?bundle:newBundle)),paths:[...seen],errors}));
    }finally{await page.close();}
  }
} finally {
  await browser?.close();
  server.close();
  await rm(profile,{recursive:true,force:true});
}
