// Cold, offline ORM test in both actual renderers. The only detailed rail
// input is a synthetic copy of the immutable snapshot transport.
import assert from 'node:assert/strict';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {flatCamera} from '../styles/flat-camera.mjs';
import {center,linePoint,railwayFixture} from './checks/rail-snapshot-fixture.mjs';

const base='http://127.0.0.1:4173/';
const browser=await launchBrowser({headless:true});
const viewport={width:390,height:844};
const {manifest,objects,pack}=railwayFixture();

async function check(flat, interruptAtlas=false) {
  let atlasAvailable=!interruptAtlas;
  const context=await browser.newContext({viewport,deviceScaleFactor:1,isMobile:true,hasTouch:true,serviceWorkers:'block'});
  try {
    await installEmptyMapProviders(context,base);
    const page=await context.newPage(), errors=[], blocked=[], reads=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('https://openrailwaymap.app/**',route=>{
      blocked.push(route.request().url());
      return route.abort('blockedbyclient');
    });
    await page.route('https://api.openrailwaymap.org/**',route=>route.abort('blockedbyclient'));
    await page.route('https://raw.githubusercontent.com/c933103/openrailwaystyle/**',route=>{
      const url=route.request().url(), digest=url.split('/').at(-1);
      if (url==='https://raw.githubusercontent.com/c933103/openrailwaystyle/rail-snapshot-data/current.json') {
        if (!atlasAvailable) return route.fulfill({status:503,body:'offline',headers:{'access-control-allow-origin':'*'}});
        return route.fulfill({json:manifest,headers:{'access-control-allow-origin':'*'}});
      }
      assert.ok(objects.has(digest),'only synthetic pack addresses may be used');
      assert.equal(url,'https://raw.githubusercontent.com/c933103/openrailwaystyle/'+
        manifest.revision+'/objects/'+digest.slice(0,2)+'/'+digest);
      reads.push(digest);
      return route.fulfill({body:objects.get(digest),contentType:'application/octet-stream',
        headers:{'access-control-allow-origin':'*'}});
    });
    await page.addInitScript(canvas=>{
      if(!canvas)return;
      localStorage.setItem('atlas_disable_webgl','1');
      window.railLabels=new Set();
      const fill=CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText=function(text,...args){
        if(this.canvas.classList.contains('atlas-flat-preview')){
          window.railLabels.add(String(text));
          if(this.fillStyle==='#7a4a08' && String(text)==='2')window.railBadge=true;
        }
        return fill.call(this,text,...args);
      };
    },flat);
    await page.goto(base+'?mode=infrastructure&language=en&detail=0&relief=0&inactive=0&transport=0&destinations=0&constraints=0#15/'+center[1]+'/'+center[0]);
    const canvas=page.locator(flat?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas');
    await canvas.waitFor();
    if(await page.locator('#controls').isVisible())await page.locator('#collapse').click();
    if(interruptAtlas){
      // Start with both sources down. Restore only the Atlas manifest,
      // with no pan, manual refresh or assistance from the public provider.
      await page.waitForFunction(()=>document.querySelector('#map-status').classList.contains('error'));
      assert.ok(blocked.length>0 && !reads.length);
      atlasAvailable=true;
    }
    if(flat){
      await page.waitForFunction(()=>window.railBadge&&[...window.railLabels].join(' ').includes('Atlas Test Station'));
    } else {
      await page.waitForSelector('body[data-map-ready="true"]');
      await page.evaluate(async()=>{window.railMap=(await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src)).map;});
      await page.waitForFunction(()=>{
        const map=window.railMap;
        return map.queryRenderedFeatures().some(f=>f.source==='stations'&&f.layer.type==='symbol'&&f.properties.atlas_name==='Atlas Test Station') &&
          map.queryRenderedFeatures({layers:['infrastructure-tracks']}).some(f=>f.properties.id==='10-0'&&f.properties.maxspeed===120) &&
          map.queryRenderedFeatures({layers:['infrastructure-station-tracks']}).some(f=>f.properties.tracks===2&&!f.properties.partial);
      });
      await page.waitForFunction(()=>!document.querySelector('#map-status').classList.contains('error'));
    }
    if(flat){
      // Observe the compositor, not drawing callbacks. Reading the live 2D
      // context can itself clear the stale frame on affected Chromium builds.
      const railPixels=async()=>{
        const {x,y,width,height}=await canvas.boundingBox();
        const image=await page.screenshot({clip:{x:Math.round(x+width/2)-12,
          y:Math.round(y+height/2)-100,width:24,height:64}});
        return page.evaluate(async raw=>{
          const bmp=await createImageBitmap(new Blob([Uint8Array.from(raw)],{type:'image/png'}));
          const target=document.createElement('canvas');
          target.width=bmp.width;target.height=bmp.height;
          const ctx=target.getContext('2d');ctx.drawImage(bmp,0,0);bmp.close();
          const p=ctx.getImageData(0,0,target.width,target.height).data;
          let n=0;
          for(let i=0;i<p.length;i+=4)if(p[i+2]-p[i]>90&&p[i+2]-p[i+1]>45)n++;
          return n;
        },[...image]);
      };
      const move=async c=>{
        await page.evaluate(([lng,lat])=>{location.hash='15/'+lat+'/'+lng;},c);
        await page.waitForFunction(lng=>Math.abs(Number(document.querySelector('#map').dataset.flatCenter?.split(',')[0])-lng)<1e-6,c[0]);
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))));
      };
      assert.ok(await railPixels()>140,'fixture tracks must be visible before leaving');
      await move([center[0]-.12,center[1]]);
      assert.equal(await railPixels(),0,'no previous rail pixels in an empty view');
      await page.evaluate(()=>{window.railLabels.clear();window.railBadge=false;});
      await move(center);
      await page.waitForFunction(()=>window.railBadge&&window.railLabels.has('Atlas Test Station'));
      assert.ok(await railPixels()>140,'rail pixels must return with their features');
    }
    const box=await canvas.boundingBox();
    for (const [coordinate,object] of [[center,'node/1'],[linePoint,'way/10']]){
      const [x,y]=flat?flatCamera({center,zoom:15,width:box.width,height:box.height}).project(coordinate):
        await page.evaluate(c=>{const p=window.railMap.project(c);return [p.x,p.y];},coordinate);
      await canvas.tap({position:{x,y}});
      await page.locator(`#detail-content a[href$="openstreetmap.org/${object}"]`).first().waitFor({timeout:10000});
      await page.locator('#details-close').click();
    }
    if(!interruptAtlas)assert.deepEqual(blocked,[],'both rendering and inspection are served by Atlas without an ORM request');
    assert.equal(reads.filter(hash=>hash===pack).length,1,'visible map and worker share one independent pack');
    assert.deepEqual(errors,[]);
    console.log('PASS',flat?'Canvas':'WebGL',interruptAtlas?'Atlas restored with ORM still blocked':'Atlas first',
      'localized station, two tracks, both inspectors');
  } finally { await context.close(); }
}

try { await check(false);await check(true);await check(false,true); }
finally { await browser.close(); }
