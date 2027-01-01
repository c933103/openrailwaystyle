// Real Atlas and renderer with synthetic timetable responses. No provider
// requests leave the loopback-only browser transport guard.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {stationLocationFields} from '../styles/station-location.mjs';
import {serveAtlasAppFixture} from './atlas-app-browser-fixture.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';

const server = await serveAtlasAppFixture();
await mkdir('browser-review', {recursive:true});
try {
  for (const engine of ['chromium','webkit']) {
    const browser = await launchBrowser({engine});
    try {
      const context = await browser.newContext({viewport:{width:1100,height:920},serviceWorkers:'block'});
      const page = await context.newPage(), base = server.origin + '/atlas-project/';
      const errors=[],requests=[];
      page.on('pageerror', error=>errors.push(error.message));
      // WebKit routes the renderer's Blob worker reads through Playwright.
      // Replay the real Blob bytes, not the empty provider's JSON fallback.
      await context.addInitScript(()=>{
        window.__atlasFixtureBlobs=new Map();
        const create=URL.createObjectURL.bind(URL);
        URL.createObjectURL=blob=>{
          const url=create(blob);window.__atlasFixtureBlobs.set(url,blob);return url;
        };
      });
      await installEmptyMapProviders(context, base, {firstParty:'network'});
      await context.route(`blob:${server.origin}/**`,async route=>{
        const body=await page.evaluate(async url=>window.__atlasFixtureBlobs.get(url)?.text()??null,route.request().url());
        assert.notEqual(body,null,'the renderer worker must be an actual recorded Blob');
        await route.fulfill({body,contentType:'text/javascript'});
      });
      const at = new Date(Date.now()+600_000).toISOString();
      const stop=(name,stopId,extra={})=>({name,stopId,lat:35.7,lon:139.77,tz:'Asia/Tokyo',arrival:at,departure:at,...extra});
      const timetable = {legs:[{mode:'SUBWAY',realTime:false,from:stop('渋谷 Shibuya','origin'),
        intermediateStops:[stop('上野 Ueno','before'),stop('末廣町 Suehirocho','selected',{track:'1'})],
        to:stop('浅草 Asakusa','terminus')}]};
      let fail=true;
      await context.route('https://api.transitous.org/api/**',route=>{
        const url=new URL(route.request().url());requests.push(url.pathname);
        if(url.pathname.endsWith('/map/stops'))return route.fulfill({json:[{type:'STOP',name:'Suehirocho',stopId:'selected',lat:35.7,lon:139.77,modes:['SUBWAY']}]});
        if(url.pathname.endsWith('/stoptimes'))return route.fulfill({json:{stopTimes:[
          {mode:'SUBWAY',displayName:'G',headsign:'浅草 Asakusa',tripId:'fixture_train&one',realTime:false,place:stop('Suehirocho','selected')},
          {mode:'SUBWAY',displayName:'G',routeLongName:'東京メトロ銀座線 Ginza Line',tripShortName:'1201A',headsign:'渋谷 Shibuya',tripId:'fixture_retry',realTime:false,place:stop('Suehirocho','selected')},
          {mode:'SUBWAY',displayName:'G',headsign:'Unknown ID',realTime:false,place:stop('Suehirocho','selected')},
        ]}});
        assert.equal(url.pathname,'/api/v1/trip');
        assert.equal(url.searchParams.get('withScheduledSkippedStops'),'true');
        assert.equal(url.searchParams.get('one'),null,'opaque trip IDs cannot inject query parameters');
        if(url.searchParams.get('tripId')==='fixture_retry'&&fail)return route.fulfill({status:503,json:{error:'fixture outage'}});
        return route.fulfill({json:timetable});
      });
      await page.goto(base+'?language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0#13/35.7/139.77',{waitUntil:'domcontentloaded'});
      await page.waitForSelector('body[data-map-ready="true"]',{timeout:60000});
      // Supply one mapped station to the actual production click handler.
      // All station-detail and departure rendering remains production code.
      const openStation = async (name = 'Suehirocho', properties = {}, source = 'stationMajor') => page.evaluate(async ({name, properties, source})=>{
        const {map}=await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src);
        const original=map.queryRenderedFeatures;
        map.queryRenderedFeatures=()=>[{source,kind:'station',layer:{id:'station-major'},
          properties:{name,station:'subway',station_size:'small',...properties},
          geometry:{type:'Point',coordinates:[139.77,35.7]}}];
        try{map.fire('click',{point:{x:500,y:500},lngLat:{lng:139.77,lat:35.7}});}
        finally{map.queryRenderedFeatures=original;}
      }, {name, properties, source});
      await openStation();
      await page.locator('.departure-trip').first().waitFor();
      assert.equal(await page.locator('.departure-trip').count(),3);
      assert.equal(requests.filter(p=>p.endsWith('/trip')).length,0,'board does not prefetch complete schedules');
      const summary=page.locator('.departure-summary').filter({hasText:'浅草 Asakusa'});
      await summary.scrollIntoViewIfNeeded();
      await page.evaluate(()=>getSelection().removeAllRanges());
      const text=summary.locator('.departure-headsign'),rect=await text.boundingBox();
      await page.mouse.move(rect.x+2,rect.y+rect.height/2);
      await page.mouse.down();await page.mouse.move(rect.x+rect.width-2,rect.y+rect.height/2,{steps:12});await page.mouse.up();
      assert.ok((await page.evaluate(()=>getSelection().toString())).includes('Asakusa'),'mouse selects timetable text');
      assert.equal(await summary.evaluate(n=>n.parentElement.open),false,'selection must not expand the train');
      assert.equal(requests.filter(p=>p.endsWith('/trip')).length,0);
      await page.evaluate(()=>getSelection().removeAllRanges());
      await summary.click();await page.locator('.trip-stops').waitFor();
      assert.deepEqual(await page.locator('.trip-stops tbody th').allTextContents(),['渋谷 Shibuya','上野 Ueno','末廣町 SuehirochoPlatform 1','浅草 Asakusa']);
      assert.equal(await page.locator('.trip-current-stop').count(),1);
      await page.screenshot({path:`browser-review/train-schedule-${engine}.png`});
      const scheduleText=page.locator('.trip-stops tbody th').first(),scheduleRect=await scheduleText.boundingBox();
      await page.mouse.move(scheduleRect.x+3,scheduleRect.y+8);await page.mouse.down();
      await page.mouse.move(scheduleRect.x+scheduleRect.width-3,scheduleRect.y+8,{steps:10});await page.mouse.up();
      assert.ok((await page.evaluate(()=>getSelection().toString())).includes('Shibuya'),'full schedule text is selectable too');
      await page.evaluate(()=>getSelection().removeAllRanges());
      await summary.click();await summary.focus();await summary.press('Enter');
      assert.equal(await summary.evaluate(n=>n.parentElement.open),true,'keyboard opens schedule');
      assert.equal(requests.filter(p=>p.endsWith('/trip')).length,1,'repeat expansion reuses schedule');
      await summary.click();
      const retrySummary=page.locator('.departure-summary').filter({hasText:'渋谷 Shibuya'});
      assert.equal(await retrySummary.locator('.departure-line').innerText(),'G');
      assert.equal(await retrySummary.locator('.departure-train').innerText(),'Train 1201A');
      await retrySummary.click();await page.getByRole('button',{name:'Retry',exact:true}).waitFor();
      const fullName=page.locator('.departure-trip[open] .departure-route');
      assert.equal(await fullName.innerText(),'Route 東京メトロ銀座線 Ginza Line');
      fail=false;await page.getByRole('button',{name:'Retry',exact:true}).click();
      await page.locator('.departure-trip[open] .trip-stops').waitFor();
      assert.equal(await fullName.innerText(),'Route 東京メトロ銀座線 Ginza Line');
      assert.equal(requests.filter(p=>p.endsWith('/trip')).length,3,'retry reaches recovered provider');
      await retrySummary.click();
      await page.locator('.departure-summary').filter({hasText:'Unknown ID'}).click();
      await page.getByText('The source did not supply a trip ID, so its full schedule cannot be requested.').waitFor();
      assert.equal(requests.filter(p=>p.endsWith('/trip')).length,3);
      assert.deepEqual(errors,[]);
      await page.screenshot({path:`browser-review/departures-${engine}.png`});
      console.log(`${engine}: station board, mouse selection, full trip, keyboard, cache, retry, and missing identity passed; ${requests.length} fixture requests.`);
      // Partial board failures must survive the production cache and renderer.
      // All responses below are synthetic; the loopback transport guard remains.
      const boardRequests = [], boardStopIds = [];
      let lastStopRequest, boardName, boardOrder = ['a', 'b'], boardTimes = [], boardFailed = ['b'], lookupResponse, boardBodies = {}, blockedBoard, blockedLookup;
      await context.route('https://api.transitous.org/api/**', async route => {
        const url = new URL(route.request().url()); boardRequests.push(url.pathname);
        if (url.pathname.endsWith('/map/stops')) {
          lastStopRequest=url;
          if(blockedLookup)await blockedLookup;
          return route.fulfill({json: lookupResponse === undefined ? boardOrder.map(id =>
            ({type:'STOP', name:boardName, stopId:id, lat:35.7, lon:139.77, modes:['SUBWAY']})) : lookupResponse});
        }
        assert.equal(url.pathname, '/api/v1/stoptimes', 'board never prefetches schedules or retries');
        assert.equal(url.searchParams.get('n'), '30');
        const id = url.searchParams.get('stopId');
        boardStopIds.push(id);
        if (id === 'b' && blockedBoard) await blockedBoard;
        if (Object.hasOwn(boardBodies, id)) return route.fulfill({body:JSON.stringify(boardBodies[id]), contentType:'application/json'});
        return boardFailed.includes(id)
          ? route.fulfill({status:503, json:{error:'synthetic private provider response'}})
          : route.fulfill({json:{stopTimes:boardTimes}});
      });
      await page.evaluate(() => {
        window.__departureFixtureNow = Date.now();
        Date.now = () => window.__departureFixtureNow;
      });
      const waitBoard = () => page.waitForFunction(() =>
        document.querySelector('.departures') && !document.querySelector('.departure-progress') &&
        !document.querySelector('.departures').textContent.includes('Loading departures…'));
      const row = {mode:'SUBWAY', displayName:'G', headsign:'Fixture terminus', tripId:'fixture-partial',
        realTime:false, place:stop('Central','a',{arrival:'2099-01-01T12:00:00Z',departure:'2099-01-01T12:00:00Z'})};
      // A board older than 60 s must still refresh the trains. A verified
      // station match can skip an independently blocked location lookup;
      // after 15 minutes it must look up the stop again.
      {
        boardName='Cache identity fixture';boardOrder=['a'];boardFailed=[];boardBodies={a:{stopTimes:[row]}};
        const props={id:'cache-identity-fixture'}, start=boardRequests.length;
        await openStation(boardName,props); await waitBoard();
        assert.deepEqual(boardRequests.slice(start),['/api/v6/map/stops','/api/v1/stoptimes']);
        let releaseLookup;
        blockedLookup=new Promise(r=>{releaseLookup=r;});
        try {
          await page.evaluate(()=>{window.__departureFixtureNow+=60_001;});
          await openStation(boardName,props); await waitBoard();
          assert.equal(await page.locator('.departure-list > li').count(),1);
          assert.deepEqual(boardRequests.slice(start+2),['/api/v1/stoptimes']);
          await page.evaluate(()=>{window.__departureFixtureNow+=15*60_000-60_001;});
          await openStation(boardName,props);
          await page.locator('.departures').getByText('Loading departures…').waitFor();
          assert.equal(await page.locator('.departure-list').count(),0);
        } finally {releaseLookup();blockedLookup=undefined;}
        await waitBoard();
        assert.deepEqual(boardRequests.slice(start+3),['/api/v6/map/stops','/api/v1/stoptimes']);
        console.log(`${engine}: a warm confirmed station skips a blocked identity lookup while refreshing departures, and looks it up again at TTL expiry.`);
        boardOrder=['a','b'];boardFailed=['b'];boardBodies={};
      }
      // Hold the second board until the actual station panel renders the first;
      // a translated redraw must share the pending request and cached rows.
      for (const fails of [false, true]) {
        boardName = `Progressive fixture ${fails}`; boardFailed = fails ? ['b'] : [];
        boardBodies = {a:{stopTimes:[row]}};
        let release;
        blockedBoard = new Promise(resolve => {release = resolve;});
        const before = boardRequests.length;
        try {
          await openStation(boardName);
          await page.getByText('Departures from the first loaded timetable.', {exact:false}).waitFor();
          assert.equal(await page.locator('.departure-list > li').count(), 1);
          assert.equal(await page.locator('.departure-trip').count(), 0);
          await page.locator('#details-close').click();
          await openStation(boardName);
          await page.getByText('Departures from the first loaded timetable.', {exact:false}).waitFor();
          assert.equal(boardRequests.length - before, 3, 'in-flight reopen does not refetch');
          release(); await waitBoard();
          assert.equal(await page.locator('.departure-trip').count(), 1);
          assert.equal(await page.locator('.departure-warning').count(), Number(fails));
          assert.equal(boardRequests.length - before, 3);
          await page.locator('#details-close').click();
        } finally {release(); blockedBoard = undefined;}
      }
      boardBodies = {}; boardFailed = ['b'];
      // A scheduled cancellation can be old while another feed still predicts
      // the same train ahead. Exercise the production parser, board and cache.
      const expiredAt = new Date(await page.evaluate(() => Date.now() - 600_000)).toISOString();
      const delayedAt = new Date(Date.parse(expiredAt) + 840_000).toISOString();
      const scheduledClock = new Intl.DateTimeFormat('en-GB', {hour:'2-digit', minute:'2-digit', timeZone:'UTC'}).format(Date.parse(expiredAt));
      for (const order of [['a','b'], ['b','a']]) for (const flag of ['cancelled','tripCancelled','place.cancelled']) {
        boardName = `Expired cancellation ${order.join('')} ${flag}`; boardOrder = order; boardFailed = [];
        const expired = {...row, tripId:'expired-trip', routeId:'expired-route',
          ...(flag !== 'place.cancelled' ? {[flag]:true} : {}),
          place:{...row.place, stopId:'a', tz:'UTC', scheduledDeparture:expiredAt, departure:expiredAt,
            ...(flag === 'place.cancelled' ? {cancelled:true} : {})}};
        const delayed = {...row, tripId:'delayed-trip', routeId:'delayed-route', realTime:true,
          place:{...row.place, stopId:'b', tz:'UTC', scheduledDeparture:expiredAt, departure:delayedAt, track:'4'}};
        boardBodies = {a:{stopTimes:[expired]}, b:{stopTimes:[delayed]}};
        const before = boardRequests.length;
        for (let reopen = 0; reopen < 2; reopen++) {
          await openStation(boardName); await waitBoard();
          assert.equal(await page.locator('.departure-list > li').count(), 1);
          assert.equal(await page.locator('.departure-status').textContent(), 'Cancelled');
          assert.equal(await page.locator('.departure-time.cancelled').textContent(), scheduledClock);
          assert.equal(await page.locator('.departure-track').textContent(), 'Pl. 4');
          assert.match(await page.locator('.departures').textContent(), /Live times for 1 of 1 departures/);
          assert.equal(boardRequests.length - before, 3, 'reopening retains cancellation without another board or trip request');
          await page.locator('#details-close').click();
        }
        // A distinct expired service in the same feed remains a competitor.
        boardName += ' ambiguous';
        boardBodies.a.stopTimes.push({...expired, cancelled:false, tripCancelled:false,
          tripId:'competing-trip', routeId:'competing-route', place:{...expired.place, cancelled:false}});
        await openStation(boardName); await waitBoard();
        assert.equal(await page.locator('.departure-list > li').count(), 1);
        assert.equal(await page.locator('.departure-status').textContent(), '+14 min');
        assert.equal(await page.locator('.departure-time.cancelled').count(), 0);
        assert.equal(boardRequests.length - before, 6);
        await page.locator('#details-close').click();
      }
      boardBodies = {};
      console.log(`${engine}: all three expired cross-feed cancellation flags, live platform/time state, ambiguity and cached reopening passed in both board orders.`);
      // Distinct stop boards can contain trips from the same dataset. The
      // provider's dated trip-ID envelope, not the board index, identifies it.
      for (const order of [['a','b'], ['b','a']]) for (const identity of ['distinct', 'same', 'other-source']) {
        boardName = `Source identity ${order.join('')} ${identity}`; boardOrder = order; boardFailed = [];
        const firstId = '20990101_11:00_fixture_one';
        const secondId = identity === 'same' ? firstId : identity === 'other-source' ?
          '20990101_11:00_other_two' : '20990101_11:00_fixture_two';
        boardBodies = {a:{stopTimes:[{...row, tripId:firstId, place:{...row.place, track:'2'}}]},
          b:{stopTimes:[{...row, tripId:secondId, cancelled:true, realTime:true,
            place:{...row.place, stopId:'b', track:'9', scheduledDeparture:row.place.departure, departure:'2099-01-01T12:04:00Z'}}]}};
        const before = boardRequests.length;
        for (let reopen = 0; reopen < 2; reopen++) {
          await openStation(boardName); await waitBoard();
          assert.equal(await page.locator('.departure-list > li').count(), identity === 'distinct' ? 2 : 1);
          assert.equal(await page.locator('.departure-time.cancelled').count(), 1);
          const platforms = await page.locator('.departure-track').allTextContents();
          assert.deepEqual(platforms, identity === 'distinct' ? ['Pl. 2', 'Pl. 9'] : ['Pl. 9']);
          assert.equal(boardRequests.length - before, 3, 'source-aware rows survive cached reopening without additional requests');
          await page.locator('#details-close').click();
        }
      }
      for (const order of [['a','b'], ['b','a']]) {
        boardName = `Expired same-source conflict ${order.join('')}`; boardOrder = order;
        const date = expiredAt.slice(0, 10).replaceAll('-', '');
        boardBodies = {a:{stopTimes:[{...row, tripId:`${date}_11:00_fixture_one`, cancelled:true,
          place:{...row.place, scheduledDeparture:expiredAt, departure:expiredAt}}]},
          b:{stopTimes:[{...row, tripId:`${date}_11:00_fixture_two`, realTime:true,
            place:{...row.place, scheduledDeparture:expiredAt, departure:delayedAt, track:'4'}}]}};
        const before = boardRequests.length;
        for (let reopen = 0; reopen < 2; reopen++) {
          await openStation(boardName); await waitBoard();
          assert.equal(await page.locator('.departure-list > li').count(), 1);
          assert.equal(await page.locator('.departure-status').textContent(), '+14 min');
          assert.equal(await page.locator('.departure-time.cancelled').count(), 0);
          assert.equal(boardRequests.length - before, 3);
          await page.locator('#details-close').click();
        }
      }
      boardBodies = {};
      console.log(`${engine}: same-source trip conflicts, same-instance/cross-source duplicates, expired cancellation isolation and cached reopening passed in both board orders.`);
      // Identical line, destination and scheduled instant do not make an
      // arrival and departure the same observation across two feed boards.
      for (const order of [['a','b'], ['b','a']]) {
        boardName = `Board event identity ${order.join('')}`; boardOrder = order;
        const scheduled = row.place.departure;
        boardBodies = {a:{stopTimes:[{...row, tripId:'20990101_11:00_fixture_departure',
          place:{...row.place, scheduledDeparture:scheduled, track:'2'}}]},
          b:{stopTimes:[{...row, tripId:'20990101_11:00_other_arrival', realTime:true, cancelled:true,
            place:{stopId:'b', tz:row.place.tz, scheduledArrival:scheduled,
              arrival:new Date(Date.parse(scheduled)+240000).toISOString(), track:'9'}}]}};
        const before = boardRequests.length;
        for (let reopen = 0; reopen < 2; reopen++) {
          await openStation(boardName); await waitBoard();
          const rows = page.locator('.departure-list > li');
          assert.equal(await rows.count(), 2);
          assert.deepEqual(await page.locator('.departure-track').allTextContents(), ['Pl. 2', 'Pl. 9']);
          assert.equal(await rows.nth(0).locator('.departure-time.cancelled').count(), 0);
          assert.equal(await rows.nth(1).locator('.departure-time.cancelled').count(), 1);
          assert.equal(boardRequests.length - before, 3, 'cached reopen does not re-fetch either observation');
          await page.locator('#details-close').click();
        }
      }
      boardBodies = {};
      console.log(`${engine}: same-time arrivals and departures retain separate platforms and cancellation on cached reopening in both board orders.`);
      // A nearer substring name cannot take a board slot or supply the journey
      // origin/destination. Exercise the production click, matching and renderer.
      const permutations = items => items.length < 2 ? [items] : items.flatMap((item, i) =>
        permutations(items.filter((_, j) => j !== i)).map(rest => [item, ...rest]));
      for (const [name, other] of [['Terminal 1','Terminal 10'], ['Central','Central Park'], ['中央','中央公園']]) {
        const candidates = [
          {type:'STOP',name,stopId:'a',lat:35.701,lon:139.77,modes:['SUBWAY']},
          {type:'STOP',name,stopId:'b',lat:35.7011,lon:139.77,modes:['SUBWAY']},
          {type:'STOP',name:other,stopId:'wrong',lat:35.7001,lon:139.77,modes:['SUBWAY']},
        ];
        boardBodies = Object.fromEntries(['a','b','wrong'].map(id => [id, {stopTimes:[
          {...row,displayName:id === 'wrong' ? 'WRONG' : `RIGHT-${id}`,tripId:id},
        ]}]));
        for (const order of permutations(candidates)) {
          lookupResponse = order;
          const before = boardRequests.length, beforeIds = boardStopIds.length;
          const properties = {id:`name-match-${name}-${order.map(c => c.stopId).join('-')}`};
          await openStation(name, properties); await waitBoard();
          assert.equal(boardRequests.length - before, 3);
          assert.deepEqual(boardStopIds.slice(beforeIds), ['a','b']);
          assert.equal(await page.locator('.departure-list > li').count(), 2);
          assert.doesNotMatch(await page.locator('.departures').textContent(), /WRONG/);
          for (const [i, direction] of ['from','to'].entries()) {
            const url = new URL(await page.locator('.departure-links a').nth(i).getAttribute('href'));
            assert.equal(url.searchParams.get(`${direction}Place`), 'a');
            assert.equal(url.searchParams.get(`${direction}Name`), name);
          }
          await page.locator('#details-close').click();
          await openStation(name, properties); await waitBoard();
          assert.equal(boardRequests.length - before, 3, 'reopening keeps the name-compatible board cached');
        }
      }
      for (const composite of ['München Hbf / Munich','München (Munich)']) for (const supplied of [true,false]) {
        const candidates = [
          {type:'STOP',name:'München Hbf',stopId:'a',lat:35.701,lon:139.77,modes:['SUBWAY']},
          {type:'STOP',name:composite,stopId:'b',lat:35.7011,lon:139.77,modes:['SUBWAY']},
          {type:'STOP',name:'Munich Park',stopId:'wrong',lat:35.7001,lon:139.77,modes:['SUBWAY']},
        ];
        for (const order of permutations(candidates)) {
          lookupResponse = order;
          const before = boardRequests.length, beforeIds = boardStopIds.length;
          const properties = {id:`same-script-${composite}-${supplied}-${order.map(c => c.stopId).join('-')}`,
            ...(supplied ? {'name:en':'Munich'} : {})};
          await openStation('München Hbf', properties); await waitBoard();
          assert.deepEqual(boardStopIds.slice(beforeIds), supplied ? ['a','b'] : ['a']);
          assert.equal(boardRequests.length - before, supplied ? 3 : 2);
          assert.equal(await page.locator('.departure-list > li').count(), supplied ? 2 : 1);
          assert.doesNotMatch(await page.locator('.departures').textContent(), /WRONG/);
          for (const [i, direction] of ['from','to'].entries()) {
            const url = new URL(await page.locator('.departure-links a').nth(i).getAttribute('href'));
            assert.equal(url.searchParams.get(`${direction}Place`), 'a');
            assert.equal(url.searchParams.get(`${direction}Name`), supplied ? 'Munich' : 'München Hbf');
          }
          await page.locator('#details-close').click();
          await openStation('München Hbf', properties); await waitBoard();
          assert.equal(boardRequests.length - before, supplied ? 3 : 2);
        }
      }
      {
        const before = boardRequests.length;
        lookupResponse = ['a','a','b','c'].map((stopId,i) => ({
          name:'Central Park', stopId, lat:35.7 + i / 10000, lon:139.77, modes:['SUBWAY'],
        }));
        boardBodies = {a:{stopTimes:[row]},b:{stopTimes:[]}};
        await openStation('Central',{id:'distance-only'}); await waitBoard();
        assert.equal(await page.locator('.departures h3').textContent(),'Nearby departures');
        assert.match(await page.locator('.departures').textContent(),/2 of 3 nearby timetable stops/);
        assert.match(await page.locator('.departure-stops').textContent(),/Central Park \(22 m\)/);
        assert.equal(await page.locator('.departure-list > li').count(),1);
        for (const [i,direction] of ['from','to'].entries()) {
          const url = new URL(await page.locator('.departure-links a').nth(i).getAttribute('href'));
          assert.equal(url.searchParams.get(direction+'Place'),'35.7,139.77');
        }
        assert.equal(boardRequests.length-before,3);
        assert.deepEqual(boardStopIds.slice(-2), ['a','b']);
        await page.locator('#details-close').click();
      }
      {
        // An updated worldwide tile can supply evidence after an earlier
        // nearby-only match for exactly the same station in this tab.
        const id = 'node-920001', before = boardRequests.length;
        lookupResponse = ['Park Gate', 'East Park (DE)'].map((name, i) => ({
          name, stopId:['b','a'][i], lat:35.7+i/10000, lon:139.77, modes:['SUBWAY'],
        }));
        await openStation('East Gate',{id},'stationWorld'); await waitBoard();
        assert.equal(await page.locator('.departures h3').textContent(),'Nearby departures');
        assert.deepEqual(boardStopIds.slice(-2), ['b','a']);
        await page.locator('#details-close').click();
        const fields={id,uic_name:'East Park','addr:country':'DE'};
        await openStation('East Gate',fields,'stationWorld'); await waitBoard();
        assert.equal(await page.locator('.departures h3').textContent(),'Departures');
        assert.equal(boardRequests.length-before,5);
        assert.equal(boardStopIds.at(-1),'a');
        assert.equal(await page.locator('.departure-list > li').count(),1);
        await page.locator('#details-close').click();
        await openStation('East Gate',fields,'stationWorld'); await waitBoard();
        assert.equal(boardRequests.length-before,5,'same stop evidence reuses the board');
        await page.locator('#details-close').click();
      }
      lookupResponse = undefined; boardBodies = {};
      // Destination numbers and distinct words identify simultaneous trains. Exercise
      // the actual station handler, parser, renderer and cached reopening.
      for (const order of [['a','b'], ['b','a']]) for (const [a, b] of [
        ['Terminal 1','Terminal 10'], ['Central','Central 2'], ['中央1','中央10'],
        ['Central','Central Park'], ['York','New York'], ['中央','中央公園'],
        ['中央','(North) 中央'], ['Central','Central (北)'], ['Central','Central北'],
      ]) {
        boardName = `Destinations ${order.join('')} ${a} / ${b}`; boardOrder = order; boardFailed = [];
        boardBodies = {a:{stopTimes:[{...row, tripId:'trip-a', headsign:a, place:{...row.place, track:'2'}}]},
          b:{stopTimes:[{...row, tripId:'trip-b', headsign:b, cancelled:true, realTime:true,
            place:{...row.place, stopId:'b', track:'9', scheduledDeparture:row.place.departure, departure:'2099-01-01T12:04:00Z'}}]}};
        const before = boardRequests.length;
        for (let reopen = 0; reopen < 2; reopen++) {
          await openStation(boardName); await waitBoard();
          assert.deepEqual(new Set(await page.locator('.departure-headsign').allTextContents()), new Set([a,b]));
          assert.equal(await page.locator('.departure-status').count(), 1);
          assert.equal(await page.locator('.departure-list > li').filter({has:page.locator('.departure-status')}).locator('.departure-headsign').textContent(), b);
          assert.equal(await page.locator('.departure-warning').count(), 0);
          const platforms = await page.locator('.departure-summary').evaluateAll(items => Object.fromEntries(items.map(item =>
            [item.querySelector('.departure-headsign').textContent, item.querySelector('.departure-track').textContent])));
          assert.deepEqual(platforms, {[a]:'Pl. 2', [b]:'Pl. 9'});
          assert.equal(boardRequests.length - before, 3, 'cached reopening retains the two departures without extra requests');
          await page.locator('#details-close').click();
        }
      }
      boardBodies = {};
      console.log(`${engine}: distinct numbered and lexical destinations, isolated cancellations/platforms and cached reopening passed in both board orders.`);
      console.log(`${engine}: numeric, Latin and native-script substring collisions excluded in all 18 candidate orders, both journey links and cached reopening passed.`);
      console.log(`${engine}: same-script slash/parenthesized aliases, absent-alias negative controls, both journey links and cached reopening passed in all 24 candidate orders.`);
      for (const order of [['a','b'], ['b','a']]) for (const withRows of [false, true]) {
        boardName = `Partial ${order.join('')} ${withRows ? 'rows' : 'empty'}`;
        boardOrder = order; boardTimes = withRows ? [row] : []; boardFailed = ['b'];
        const translated = {id:`fixture-${boardName}`, 'name:en':`${boardName} English`, 'name:ja':`${boardName} 日本語`};
        const before = boardRequests.length;
        await openStation(boardName, translated); await waitBoard();
        assert.equal(boardRequests.length - before, 3);
        assert.equal(await page.locator('.departure-warning').textContent(), 'Some departures could not load. The board may be incomplete.');
        assert.equal(await page.locator('.departure-list > li').count(), Number(withRows));
        assert.doesNotMatch(await page.locator('.departures').textContent(), /No rail departures|No published timetable|No matching rail timetable stop|synthetic private/);
        assert.equal(await page.locator('.departures button').count(), 0, 'no board retry button');
        if (order[0] === 'a') await page.screenshot({path:`browser-review/departures-partial-${withRows ? 'rows' : 'empty'}-${engine}.png`});
        await page.locator('#details-close').click();
        boardFailed = [];
        await openStation(boardName, translated); await waitBoard();
        assert.equal(await page.locator('.departure-warning').count(), 1, 'reopening keeps cached partial status');
        assert.equal(boardRequests.length - before, 3, 'reopening does not add provider requests');
        const language = (await page.locator('#language').inputValue()) === 'ja' ? 'en' : 'ja';
        await page.locator('#language').selectOption(language);
        await page.waitForFunction(name => document.querySelector('#detail-content h2')?.textContent === name, translated[`name:${language}`]);
        await waitBoard();
        assert.equal(new URL(await page.locator('.departure-links a').first().getAttribute('href')).searchParams.get('fromName'), translated[`name:${language}`], 'journey labels still follow the selected language');
        assert.equal(await page.locator('.departure-warning').count(), 1, 'settings redraw retains the warning');
        assert.equal(boardRequests.length - before, 3);
        await page.evaluate(() => {window.__departureFixtureNow += 60_001;});
        assert.equal(boardRequests.length - before, 3, 'expiry alone never triggers an automatic retry');
        await openStation(boardName, translated); await waitBoard();
        assert.equal(boardRequests.length - before, 6);
        assert.equal(await page.locator('.departure-warning').count(), 0, 'normal expiry and opening establishes recovery');
        assert.equal(await page.locator('.departure-list > li').count(), Number(withRows));
        if (!withRows) assert.match(await page.locator('.departures').textContent(), /No rail departures in the published timetable soon/);
      }
      boardName = 'All boards unavailable'; boardFailed = ['a','b']; boardTimes = [];
      const beforeFailed = boardRequests.length;
      await openStation(boardName); await waitBoard();
      assert.match(await page.locator('.departures').textContent(), /Departures could not load. Try again later./);
      assert.equal(boardRequests.length - beforeFailed, 3);
      boardFailed = [];
      await openStation(boardName); await waitBoard();
      assert.equal(boardRequests.length - beforeFailed, 6, 'all-failed result is evicted for a normal reopening');
      assert.match(await page.locator('.departures').textContent(), /No rail departures in the published timetable soon/);
      const unmatchedMessage = 'No matching rail timetable stop was found within 400 m.';
      {
        const name='North Depot', id='node-920077', before=boardRequests.length;
        const lat=35.70479, lon=139.77017, fields={id,...stationLocationFields(lon,lat)};
        lookupResponse=[{name:'Riverside', stopId:'a', lat, lon, modes:['SUBWAY']}];
        boardBodies={a:{stopTimes:[row]}};
        await openStation(name,{id},'stationWorld'); await waitBoard();
        assert.ok((await page.locator('.departures').textContent()).includes(unmatchedMessage));
        await page.locator('#details-close').click();
        await openStation(name,fields,'stationWorld'); await waitBoard();
        assert.equal(boardRequests.length-before,3,'new position bypasses the rounded lookup');
        assert.equal(boardStopIds.at(-1),'a');
        assert.equal(await page.locator('.departures h3').textContent(),'Nearby departures');
        const centre=['min','max'].map(k=>lastStopRequest.searchParams.get(k).split(',').map(Number));
        for(const [i,wanted] of [lat,lon].entries())
          assert.ok(Math.abs((centre[0][i]+centre[1][i])/2-wanted)<1e-7);
        for(const [i,direction] of ['from','to'].entries()){
          const url=new URL(await page.locator('.departure-links a').nth(i).getAttribute('href'));
          assert.equal(url.searchParams.get(direction+'Place'),lat+','+lon);
        }
        await page.locator('#details-close').click();
        await openStation(name,fields,'stationWorld'); await waitBoard();
        assert.equal(boardRequests.length-before,3,'unchanged station position reuses the board');
        await page.locator('#details-close').click();
        boardBodies={};
      }
      for (const [label, candidates] of [
        ['empty', []],
        ['filtered', [
          {type:'STOP', name:'Nearby bus', stopId:'bus', lat:35.7, lon:139.77, modes:['BUS']},
          {type:'STOP', name:'Distant rail', stopId:'far', lat:35.71, lon:139.77, modes:['SUBWAY']},
        ]],
      ]) {
        boardName = `No matched stop ${label}`; lookupResponse = candidates;
        const translated = {id:`fixture-unmatched-${label}`, 'name:en':`${boardName} English`, 'name:ja':`${boardName} 日本語`};
        const before = boardRequests.length;
        await openStation(boardName, translated); await waitBoard();
        assert.ok((await page.locator('.departures').textContent()).includes(unmatchedMessage));
        assert.doesNotMatch(await page.locator('.departures').textContent(), /No published timetable|No rail departures|could not load/);
        assert.equal(boardRequests.length - before, 1, 'unmatched lookup never starts a stop board');
        await page.screenshot({path:`browser-review/departures-unmatched-${label}-${engine}.png`});
        await page.locator('#details-close').click();
        lookupResponse = undefined; boardOrder = ['a', 'b']; boardFailed = []; boardTimes = [row];
        await openStation(boardName, translated); await waitBoard();
        assert.ok((await page.locator('.departures').textContent()).includes(unmatchedMessage));
        const language = (await page.locator('#language').inputValue()) === 'ja' ? 'en' : 'ja';
        await page.locator('#language').selectOption(language);
        await page.waitForFunction(name => document.querySelector('#detail-content h2')?.textContent === name, translated[`name:${language}`]);
        await waitBoard();
        assert.ok((await page.locator('.departures').textContent()).includes(unmatchedMessage));
        const link = new URL(await page.locator('.departure-links a').first().getAttribute('href'));
        assert.equal(link.searchParams.get('fromName'), translated[`name:${language}`]);
        assert.equal(link.searchParams.get('fromPlace'), '35.7,139.77');
        assert.equal(boardRequests.length - before, 1, 'empty lookup stays cached across reopening and a translated redraw');
        await page.evaluate(() => {window.__departureFixtureNow += 60_001;});
        assert.equal(boardRequests.length - before, 1, 'expiry alone never triggers a lookup');
        await openStation(boardName, translated); await waitBoard();
        assert.equal(boardRequests.length - before, 4);
        assert.equal(await page.locator('.departure-list > li').count(), 1);
        assert.ok(!(await page.locator('.departures').textContent()).includes(unmatchedMessage));
      }
      for (const [label, candidates] of [['null', null], ['object', {error:'synthetic private provider response'}], ['string', 'synthetic private provider response']]) {
        boardName = `Malformed stop lookup ${label}`; lookupResponse = candidates;
        const before = boardRequests.length;
        await openStation(boardName); await waitBoard();
        assert.equal(await page.locator('.departures').textContent(), 'DeparturesDepartures could not load. Try again later.');
        assert.equal(boardRequests.length - before, 1);
        if (label === 'object') await page.screenshot({path:`browser-review/departures-malformed-lookup-${engine}.png`});
        await page.locator('#details-close').click();
        lookupResponse = [];
        await openStation(boardName); await waitBoard();
        assert.ok((await page.locator('.departures').textContent()).includes(unmatchedMessage));
        assert.equal(boardRequests.length - before, 2, 'malformed lookup is evicted so normal reopening retries once');
        await openStation(boardName); await waitBoard();
        assert.equal(boardRequests.length - before, 2, 'successful recovery is cached normally');
      }
      assert.deepEqual(errors, []);
      console.log(`${engine}: partial-empty and partial-rows in both source orders, close/reopen, translated redraw, expiry, all-failed eviction, empty/filtered no-match cache and malformed lookup recovery passed; ${boardRequests.length} intercepted board fixture requests.`);
      // Invalid consumed envelopes fail per board, without discarding a healthy
      // sibling or making a malformed response look like a complete empty list.
      const malformedBodies = [
        ['null', null], ['array', []], ['scalar', 'synthetic private provider response'],
        ['missing-list', {}], ['false-list', {stopTimes:false}],
        ['string-list', {stopTimes:'synthetic private provider response'}], ['object-list', {stopTimes:{}}],
        ['null-row', {stopTimes:[null]}], ['scalar-row', {stopTimes:[false]}],
        ['headsign-object', {stopTimes:[{...row, headsign:{private:'synthetic private'}}]}],
        ['place-array', {stopTimes:[{...row, place:[]}]}],
        ['track-object', {stopTimes:[{...row, place:{...row.place, track:{private:'synthetic private'}}}]}],
        ['mixed-rows', {stopTimes:[row, null]}],
      ];
      lookupResponse = undefined; boardFailed = [];
      const beforeMalformed = boardRequests.length;
      for (const [label, body] of malformedBodies) for (const order of [['a','b'], ['b','a']]) for (const withRows of [false, true]) {
        boardName = `Malformed board ${label} ${order.join('')} ${withRows ? 'rows' : 'empty'}`;
        boardOrder = order; boardTimes = withRows ? [row] : []; boardBodies = {b:body};
        const before = boardRequests.length;
        await openStation(boardName); await waitBoard();
        assert.equal(boardRequests.length - before, 3);
        assert.equal(await page.locator('.departure-warning').textContent(), 'Some departures could not load. The board may be incomplete.');
        assert.equal(await page.locator('.departure-list > li').count(), Number(withRows));
        assert.doesNotMatch(await page.locator('.departures').textContent(), /No rail departures|No published timetable|No matching rail timetable stop|synthetic private/);
        assert.equal(await page.locator('.departures button').count(), 0);
        if (label === 'missing-list' && order[0] === 'a') await page.screenshot({path:`browser-review/departures-malformed-${withRows ? 'rows' : 'empty'}-${engine}.png`});
        await page.locator('#details-close').click(); boardBodies = {};
        await openStation(boardName); await waitBoard();
        assert.equal(await page.locator('.departure-warning').count(), 1, 'malformed partial outcome stays cached');
        assert.equal(boardRequests.length - before, 3);
        await page.evaluate(() => {window.__departureFixtureNow += 60_001;});
        assert.equal(boardRequests.length - before, 3, 'expiry cannot start an automatic retry');
        await openStation(boardName); await waitBoard();
        assert.equal(boardRequests.length - before, 6);
        assert.equal(await page.locator('.departure-warning').count(), 0);
        assert.equal(await page.locator('.departure-list > li').count(), Number(withRows));
        if (!withRows) assert.match(await page.locator('.departures').textContent(), /No rail departures in the published timetable soon/);
      }
      for (const malformedRows of [false, true]) for (const order of [['a','b'], ['b','a']]) {
        boardName = `All boards malformed ${malformedRows ? 'rows' : 'envelopes'} ${order.join('')}`; boardOrder = order;
        boardBodies = malformedRows ? {a:{stopTimes:[null]}, b:{stopTimes:[{...row, headsign:{private:'synthetic private'}}]}} :
          {a:{}, b:{stopTimes:{error:'synthetic private provider response'}}};
        const before = boardRequests.length;
        await openStation(boardName); await waitBoard();
        assert.equal(await page.locator('.departures').textContent(), 'DeparturesDepartures could not load. Try again later.');
        assert.equal(boardRequests.length - before, 3);
        if (order[0] === 'a') await page.screenshot({path:`browser-review/departures-all-malformed-${engine}.png`});
        boardBodies = {}; boardTimes = [row];
        await openStation(boardName); await waitBoard();
        assert.equal(boardRequests.length - before, 6, 'all-malformed rejection is evicted');
        assert.equal(await page.locator('.departure-list > li').count(), 1);
        assert.equal(await page.locator('.departure-warning').count(), 0);
        await openStation(boardName); await waitBoard();
        assert.equal(boardRequests.length - before, 6, 'successful normal reopening is cached');
      }
      assert.deepEqual(errors, []);
      console.log(`${engine}: malformed-board envelopes with healthy empty/populated siblings in both orders, cached partial status, expiry, and all-malformed eviction/recovery passed; ${boardRequests.length - beforeMalformed} intercepted board fixture requests.`);
      for (const withRows of [false, true]) {
        let release, requested;
        const held = new Promise(resolve => {release = resolve;});
        const started = new Promise(resolve => {requested = resolve;});
        const closeRequests = [], name = `Close pending partial ${withRows ? 'rows' : 'empty'}`;
        await context.route('https://api.transitous.org/api/**', async route => {
          const url = new URL(route.request().url()); closeRequests.push(url.pathname);
          if (url.pathname.endsWith('/map/stops')) return route.fulfill({json:['a','b'].map(id =>
            ({type:'STOP', name, stopId:id, lat:35.7, lon:139.77, modes:['SUBWAY']}))});
          assert.equal(url.pathname, '/api/v1/stoptimes');
          if (url.searchParams.get('stopId') === 'b') {
            requested(); await held;
            return route.fulfill({status:503, json:{error:'synthetic private provider response'}});
          }
          return route.fulfill({json:{stopTimes:withRows ? [row] : []}});
        });
        await openStation(name); await started;
        const pending = page.locator('.departure-progress');
        await pending.waitFor();
        if (withRows) {
          await page.getByText('Departures from the first loaded timetable.', {exact:false}).waitFor();
        } else {
          assert.match(await pending.textContent(), /Loading .*stop timetable/);
        }
        assert.doesNotMatch(await page.locator('.departures').textContent(), /No rail departures|No matching rail timetable stop/);
        await page.locator('#details-close').click();
        assert.equal(await page.locator('#details').isHidden(), true);
        release(); await waitBoard();
        assert.equal(await page.locator('#details').isHidden(), true, 'late partial results cannot reopen the closed panel');
        assert.equal(await page.locator('.departure-warning').textContent(), 'Some departures could not load. The board may be incomplete.');
        assert.equal(closeRequests.length, 3);
        await openStation(name); await waitBoard();
        assert.equal(await page.locator('#details').isVisible(), true);
        assert.equal(await page.locator('.departure-warning').count(), 1);
        assert.equal(await page.locator('.departure-list > li').count(), Number(withRows));
        assert.doesNotMatch(await page.locator('.departures').textContent(), /No rail departures|No published timetable|No matching rail timetable stop|synthetic private/);
        assert.equal(closeRequests.length, 3, 'reopening after a pending Close retains the cached partial result');
      }
      assert.deepEqual(errors, []);
      console.log(`${engine}: Close during pending partial-empty and partial-rows, late settlement remaining hidden, and cached reopening passed; 6 intercepted fixture requests.`);
      await context.close();
    } finally {await browser.close();}
  }
} finally {await server.close();}
