// Actual WebGL Atlas entry and rail fixture. No requests reach public map providers.
import assert from 'node:assert/strict';
import {launchBrowser} from './browser.mjs';
import {isLoopbackHttp} from './browser-policy.mjs';
import {installEmptyMapProviders,emptyReferenceFixture} from './browser-renderer-fixture.mjs';
import {center,linePoint,railwayFixture} from './checks/rail-snapshot-fixture.mjs';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync} from 'node:fs';

// CI already serves the reviewed site on loopback; an optional local directory permits
// the same check on a separately packaged checkout without any hosted traffic.
const local=process.argv[2];
let server;
let base=(process.env.MAP_BASE_URL||'http://127.0.0.1:4173/').replace(/\/?$/,'/');
if(local){
  const types={js:'text/javascript',mjs:'text/javascript',css:'text/css',html:'text/html',json:'application/json',png:'image/png',svg:'image/svg+xml',woff2:'font/woff2'};
  server=createServer((req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
    if(!/^[a-z0-9._/-]+$/i.test(path)||path.includes('..'))return res.writeHead(404).end();
    try{let b=readFileSync(local+'/'+path);res.writeHead(200,{'Content-Type':types[path.split('.').pop()]||'application/octet-stream'});res.end(b);}
    catch{res.writeHead(404).end();}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/';
}
assert.ok(isLoopbackHttp(base)&&!new URL(base).search&&!new URL(base).hash,'DPR fixture requires a loopback HTTP base');
const browser=await launchBrowser({headless:true,...(process.env.BROWSER_PATH?{executablePath:process.env.BROWSER_PATH}:{})});
const viewport={width:320,height:560},rows=[];
const {manifest,objects,pack}=railwayFixture();
const context=await browser.newContext({viewport,deviceScaleFactor:1,isMobile:true,hasTouch:true,serviceWorkers:'block'});
const page=await context.newPage(),errors=[],blocked=[],reads=[];
try{
  await installEmptyMapProviders(context,base,{firstParty:'network'});
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(base+'data/**',r=>r.fulfill(emptyReferenceFixture(new URL(r.request().url()).pathname)||{json:{tiles:[],features:[],countries:{}}}));
  await page.route(base+'fonts/**',r=>r.fulfill({status:404,body:''}));
  await page.route('https://openrailwaymap.app/**',r=>{blocked.push(r.request().url());return r.abort('blockedbyclient');});
  await page.route('https://api.openrailwaymap.org/**',r=>r.abort('blockedbyclient'));
  await page.route('https://raw.githubusercontent.com/c933103/openrailwaystyle/**',r=>{
    const url=r.request().url(),digest=url.split('/').at(-1),headers={'access-control-allow-origin':'*'};
    if(url==='https://raw.githubusercontent.com/c933103/openrailwaystyle/rail-snapshot-data/current.json')return r.fulfill({json:manifest,headers});
    assert.ok(objects.has(digest),'only synthetic pack addresses may be used');
    assert.equal(url,'https://raw.githubusercontent.com/c933103/openrailwaystyle/'+manifest.revision+'/objects/'+digest.slice(0,2)+'/'+digest);
    reads.push(digest);return r.fulfill({body:objects.get(digest),contentType:'application/octet-stream',headers});
  });
  await page.goto(base+'?mode=infrastructure&language=en&detail=0&relief=0&inactive=0&transport=0&destinations=0&constraints=0#15/'+center[1]+'/'+center[0]);
  await page.waitForSelector('body[data-map-ready="true"]');
  await page.evaluate(async()=>{window.testMap=(await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src)).map;});
  await page.waitForFunction(()=>testMap.queryRenderedFeatures({layers:['infrastructure-tracks']}).some(f=>f.properties.id==='10-0'));
  await page.evaluate(()=>{window.dprCalls=0;const set=testMap.setPixelRatio.bind(testMap);testMap.setPixelRatio=v=>{dprCalls++;return set(v)};});
  if(await page.locator('#controls').isVisible())await page.locator('#collapse').click();
  const cdp=await context.newCDPSession(page);
  const snapshot=()=>page.evaluate(()=>{
    const map=testMap,c=map.getCanvas(),m=map.getContainer();
    return{scale:map.getPixelRatio(),dpr:devicePixelRatio,width:innerWidth,css:[m.clientWidth,m.clientHeight],backing:[c.width,c.height],
      center:map.getCenter().toArray(),zoom:map.getZoom(),bearing:map.getBearing(),pitch:map.getPitch(),calls:dprCalls,
      tracks:map.queryRenderedFeatures({layers:['infrastructure-tracks']}).map(f=>f.properties.id),
      version:document.querySelector('script[type="module"][src^="app.mjs?"]').src.match(/\?v=(.*)$/)?.[1]};
  });
  const settled=async (name,detail,dpr,prior)=>{
    try{
      await page.waitForFunction(({detail,dpr})=>{
        const m=testMap,c=m.getCanvas(),s=dpr/2**detail,box=m.getContainer();
        return Math.abs(m.getPixelRatio()-s)<.001&&c.width===Math.floor(box.clientWidth*s)&&c.height===Math.floor(box.clientHeight*s)&&m.queryRenderedFeatures({layers:['infrastructure-tracks']}).some(f=>f.properties.id==='10-0');
      },{detail,dpr},{timeout:12000});
    }catch(e){console.log('FAILED',name,JSON.stringify(await snapshot()));throw e;}
    const row={name,detail,...await snapshot()};rows.push(row);console.log(JSON.stringify(row));
    assert.equal(row.scale,dpr/2**detail);
    assert.deepEqual(row.backing,row.css.map(n=>Math.floor(n*row.scale)));
    assert.ok(row.tracks.includes('10-0'));
    assert.equal(row.css[0],row.width*2**detail,'detail layout remains compensated');
    if(prior){
      assert.ok(Math.abs(row.center[0]-prior.center[0])<1e-7&&Math.abs(row.center[1]-prior.center[1])<1e-7);
      assert.deepEqual([row.zoom,row.bearing,row.pitch],[prior.zoom,prior.bearing,prior.pitch]);
      assert.equal(row.calls-prior.calls,1,'one ratio update per density transition');
    }
    return row;
  };
  for(let detail=0;detail<3;detail++){
    if(detail)await page.locator('button[title^="More detail"]').click();
    let prior=await settled('start-detail-'+detail,detail,1);
    for(const [n,density,active] of [[0,2,false],[1,1.5,true],[2,1,false]]){
      // Silent CDP override at unchanged viewport is covered on an actual
      // render, while the other transitions change width and notify resize.
      const width=active?prior.width:prior.width===320?321:320;
      await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:560,mobile:true,deviceScaleFactor:density});
      await page.waitForFunction(d=>Math.abs(devicePixelRatio-d)<.001,density);
      if(active)await page.evaluate(()=>testMap.triggerRepaint());
      const row=await settled('density-'+detail+'-'+n,detail,density,prior);
      // Let queued render events finish; stable DPR cannot trigger another set.
      await page.evaluate(()=>testMap.triggerRepaint());
      await page.waitForTimeout(200);
      assert.equal((await snapshot()).calls,row.calls);
      prior=row;
    }
    // At higher detail the coincident entrance is the first ranked choice.
    // Select the requested object from the tap's actual inspection menu;
    // unchanged main shows the same entrance/rail/station overlap.
    for(const [coordinate,object,label] of [[center,'node/1',/Station · Atlas Test Station · node 1$/],[linePoint,'way/10',/rail · Way 10$/]]){
      const point=await page.evaluate(([lon,lat])=>{
        const c=testMap.getCanvas(),box=c.getBoundingClientRect(),p=testMap.project([lon,lat]);
        return[box.left+p.x*box.width/c.clientWidth,box.top+p.y*box.height/c.clientHeight];
      },coordinate);
      await page.touchscreen.tap(...point);
      const link=page.locator(`#detail-content a[href$="openstreetmap.org/${object}"]`).first();
      const choices=page.locator('#detail-content :is(.object-choices,.track-choices) select');
      await page.waitForFunction(({object,label})=>document.querySelector(`#detail-content a[href$="openstreetmap.org/${object}"]`)||
        [...document.querySelectorAll('#detail-content :is(.object-choices,.track-choices) option')].some(o=>new RegExp(label).test(o.textContent)),{object,label:label.source});
      if(!await link.isVisible()){
        const options=await choices.locator('option').allTextContents();
        const exact=options.find(text=>label.test(text));
        assert.ok(exact,'requested feature must be selectable from the physical tap');
        await choices.selectOption({label:exact});
      }
      await link.waitFor({timeout:10000});
      console.log('inspect',detail,object);
      await page.locator('#details-close').click();
    }
  }
  assert.deepEqual(blocked,[]);
  assert.ok(reads.includes(pack));
  assert.deepEqual(errors,[]);
  if(process.env.ATLAS_WEBGL_DPR_OUT)writeFileSync(process.env.ATLAS_WEBGL_DPR_OUT,JSON.stringify(rows,null,2));
}finally{await context.close();await browser.close();server?.closeAllConnections();server?.close();}
