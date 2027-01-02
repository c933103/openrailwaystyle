/*
Railway Atlas #115 / #866 • offline inspector • 2027-01-02 UTC
Public build: 63bf6a06c518cdb9763b816b197a0576f4804f54, captured at 12:08:39 UTC.
Use service-credits-866-live.json at eb70daec0563da8a6d1ac3465b92f1bc04a740e1
(SHA-256 181e55ef7337afdb2535f69bff321ffedf7059d1f10068b0681816aa47c612fc) as capture.json in the
service-credits-865 reproduction kit at ba2541b92cc9237487789440e0d84c8060ea4903.
Rebuild the #866 commit with its own GITHUB_SHA using that kit's step 3;
use its unchanged station descriptor, odbl-verified.json and restore.py.
Both HTML and service worker and all 102 declared file hashes must match.

Put this file beside a checkout called inspect0932 at the #866 commit,
and store the restored site under live866/styles. Copy the checkout's
scripts/checks/atlas-app-browser-fixture.mjs under live866/scripts/checks/.
Use the project toolchain, Playwright browsers and Python with tzdata.
The runner below uses Chromium at /tmp/chromium. It does not use live feeds.
Put the aggregate matching SHA-256
58fe4800d84775bb1243bf55caeee848ccc1000f14834ed45c62d2ec597c8858
at qualify0730/profiles.json.gz. Do not substitute another edition.
From inspect0932, run node ../service-credits-866-offline.mjs chromium root
and node ../service-credits-866-offline.mjs webkit project.
The seven directly referenced fixture/helper files matched #866 byte for byte.
The test serves the reconstructed package; the map uses controlled geometry
and simulated layer providers. Disconnect only after the route has loaded.
This verifies offline text and navigation labels, not offline document access.
Actual results before adding this comment to the otherwise unchanged runner:
{"ii":12,"engine":"chromium","source":true,"checked":true,"credit":true,"creditLengths":[48,48],"licence":true,"unavailable":true,"direct":0,"local":1,"masked":0,"errors":0,"gap":true,"online":true,"same":true}
{"ii":24,"engine":"chromium","source":true,"checked":true,"credit":true,"creditLengths":[151,151],"licence":true,"unavailable":true,"direct":0,"local":1,"masked":0,"errors":0,"gap":true,"online":true,"same":true}
{"ii":44,"engine":"chromium","source":true,"checked":true,"credit":true,"creditLengths":[178,178],"licence":true,"unavailable":true,"direct":0,"local":1,"masked":0,"errors":0,"gap":true,"online":true,"same":true}
{"ii":51,"engine":"chromium","source":true,"checked":true,"credit":true,"creditLengths":[889,889],"licence":true,"unavailable":false,"direct":1,"local":0,"masked":0,"errors":0,"gap":true,"online":true,"same":true}
{"ii":12,"engine":"webkit","source":true,"checked":true,"credit":true,"creditLengths":[48,48],"licence":true,"unavailable":true,"direct":0,"local":1,"masked":0,"errors":0,"gap":true,"online":true,"same":true}
{"ii":24,"engine":"webkit","source":true,"checked":true,"credit":true,"creditLengths":[151,151],"licence":true,"unavailable":true,"direct":0,"local":1,"masked":0,"errors":0,"gap":true,"online":true,"same":true}
{"ii":44,"engine":"webkit","source":true,"checked":true,"credit":true,"creditLengths":[178,178],"licence":true,"unavailable":true,"direct":0,"local":1,"masked":0,"errors":0,"gap":true,"online":true,"same":true}
{"ii":51,"engine":"webkit","source":true,"checked":true,"credit":true,"creditLengths":[889,889],"licence":true,"unavailable":false,"direct":1,"local":0,"masked":0,"errors":0,"gap":true,"online":true,"same":true}
*/
// Real built Atlas + PBF tiles from an offline GTFS compilation. No providers.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {gunzipSync,gzipSync} from 'node:zlib';
import {table,now,operatorBindingsFor} from './inspect0932/tests/fixtures/service-frequency/matching-fixture.mjs';
import {createTimetableMatcher,bindTimetableSections} from './inspect0932/scripts/timetable-frequency.mjs';
import {buildTiles} from './inspect0932/scripts/service-routes.mjs';
import {launchBrowser} from './inspect0932/scripts/browser.mjs';
import {serveAtlasAppFixture} from './live866/scripts/checks/atlas-app-browser-fixture.mjs';
import {installEmptyMapProviders} from './inspect0932/scripts/browser-renderer-fixture.mjs';
const temp=await mkdtemp(join(tmpdir(),'atlas-frequency-browser-')),server=await serveAtlasAppFixture();
try{
 const cases=[];
 const {feeds}=JSON.parse(gunzipSync(await readFile('../qualify0730/profiles.json.gz')));
 for(const ii of [12,24,44,51]){const variant='declared',src=feeds[ii].source;
  const output=join(temp,variant+'.json'),run=spawnSync('python3',['tests/fixtures/service-frequency/compile-matching-fixture.py',output,...(variant==='declared'?[]:[`--${variant}`])],{encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  const feed=JSON.parse(await readFile(output,'utf8')),osm=table(),matcher=createTimetableMatcher(osm,{now,...(variant==='operator-binding'?{operatorBindings:operatorBindingsFor(feed)}:{})});for (const key of ['name','terms_url','attribution','license']) feed.source[key]=src[key];matcher.addFeed(feed);
  const artifact=matcher.finish();assert.equal(artifact.sections.length,3);
  const bound=bindTimetableSections(osm,artifact);
  cases.push({ii,src,variant,artifact,tiles:buildTiles(osm,{timetables:bound.sections,reasons:bound.reasons,now})});
 }
 for(const engine of [process.argv[2]||'chromium']){
  const browser=await launchBrowser({engine,...(engine==='chromium'?{executablePath:'/tmp/chromium'}:{})});
  try{
   for(const {ii,src,variant,artifact,tiles} of cases){
   const context=await browser.newContext({viewport:{width:1100,height:780}}),page=await context.newPage(),base=server.origin+(process.argv[3]==='root'?'/':'/atlas-project/'),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await context.addInitScript(()=>{window.__atlasFixtureBlobs=new Map();const create=URL.createObjectURL.bind(URL);URL.createObjectURL=b=>{const u=create(b);window.__atlasFixtureBlobs.set(u,b);return u;};});
   await installEmptyMapProviders(context,base,{firstParty:'network'});
   await context.route(`blob:${server.origin}/**`,async route=>{const body=await page.evaluate(async url=>window.__atlasFixtureBlobs.get(url)?.text()??null,route.request().url());assert.notEqual(body,null);await route.fulfill({body,contentType:'text/javascript'});});
   await context.route('**/data/service-routes/**',async route=>{
    const path=new URL(route.request().url()).pathname.split('/data/service-routes/')[1];
    if(path==='index.json')return route.fulfill({json:{tiles:[...tiles.keys()]}});
    if(path==='frequency-manifest.json')return route.fulfill({json:{profiles:['am','h08','overnight'],feeds:artifact.feeds}});
    const data=tiles.get(path.replace(/\.pbf\.gz$/,''));
    return data?route.fulfill({body:gzipSync(data),contentType:'application/octet-stream'}):route.fulfill({status:404});
   });

   await page.clock.install({time:new Date(now)});
   const profile='am',query='frequencyPeriod=peak&peakPhase=am';
   {
    await page.goto(base+`?mode=service&serviceWidth=${profile==='equal'?'equal':'frequency'}&${query}&relief=0&transport=0#12/35.68/139.715`,{waitUntil:'domcontentloaded'});
    await page.waitForSelector('body[data-map-ready="true"]',{timeout:60000});
    await page.evaluate(async()=>window.testMap=(await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src)).map);
    await page.waitForFunction(()=>testMap.areTilesLoaded()&&testMap.queryRenderedFeatures({layers:['service-routes']}).length>0,{},{timeout:60000});
    const actual=await page.evaluate(profile=>testMap.queryRenderedFeatures({layers:['service-routes']}).map(f=>({id:f.properties.id,binding:f.properties.frequency_operator_binding,rate:f.properties['frequency_'+profile],expected:profile==='equal'?3.5:f.properties['frequency_width_'+profile],width:f.layer.paint['line-width']})),profile);
    assert.ok(actual.every(f=>f.id==='relation-10'),'timetable adds no route identity');
    const {x,y}=await page.evaluate(()=>testMap.project([139.715,35.68]));
    await context.setOffline(true); assert.equal(await page.evaluate(()=>navigator.onLine), false); await page.mouse.click(x,y);
    const details=page.locator('#detail-content');
    await details.getByText('Frequency source',{exact:true}).first().waitFor({timeout:4500});
    const txt=await details.innerText();
    const links=await details.locator('a').evaluateAll(els=>els.map(a=>[a.textContent,a.href]));
    const direct=links.filter(l=>l[0]==='Frequency source and terms'), local=links.filter(l=>l[0]==='Service frequency credits (online)');
    const blocked=ii!==51;
    const fields=await details.evaluate(el=>Array.from(el.querySelectorAll('dt'),q=>[q.textContent,q.nextElementSibling?.textContent]));
    const credit=fields.filter(x=>x[0]==='Source credit').map(x=>x[1]);
    const norm=x=>String(x).replace(/\s+/g,' ').trim();
    const record={ii,engine,source:txt.includes(src.name),checked:txt.includes('checked 2026-10-10'),credit:credit.some(x=>norm(x)===norm(src.attribution)),creditLengths:[credit[0]?.length||0,src.attribution?.length||0],licence:!src.license||txt.includes(src.license),unavailable:txt.includes('Direct link unavailable'),direct:direct.length,local:local.length,masked:links.filter(x=>x[1].includes('redacted')).length,errors:errors.length};
    await page.locator('#about-open').click({timeout:2500});
    const help=page.locator('#help-service-frequency');
    await help.scrollIntoViewIfNeeded({timeout:3000}); record.gap=await help.isVisible() && (await help.innerText()).includes('An expired estimate is unknown, not zero.');
    const link=page.locator('#about a[href="frequency-credits.html"]');
    await link.scrollIntoViewIfNeeded({timeout:3000}); record.online=await link.isVisible() && (await link.innerText()).includes('(online)') && (await link.evaluate(a=>a.href))===base+'frequency-credits.html';
    record.same=ii===51?local.length===0:local.length===1&&local[0][1]===base+'frequency-credits.html';
    record.errors=errors.length;
    console.log(JSON.stringify(record)); assert(record.gap && record.online && record.same && record.source && record.credit && record.checked && record.licence && !record.masked && !record.errors);
    if(ii===51)assert.equal(direct[0][1],new URL(src.terms_url).href);
   }
   await context.close();
   }
  }finally{await browser.close();}
 }
}finally{await server.close();await rm(temp,{recursive:true,force:true});}
