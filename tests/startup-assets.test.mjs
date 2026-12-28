import {JSDOM} from 'jsdom';
import {test,assert,start,style,tick,html} from './startup-harness.mjs';

test('a silent entry stall shows a warning and a late successful module clears it', () => {
  const dom = new JSDOM(html, {runScripts:'outside-only'});
  const {window} = dom, {document} = window;
  try {
    const status = document.getElementById('map-status'), loading = status.textContent;
    let deadline;
    window.setTimeout = (fn, ms) => { assert.equal(ms, 20000); return deadline = fn; };
    window.clearTimeout = timer => { assert.equal(timer, deadline); deadline = null; };
    window.eval(document.getElementById('startup-load-status').textContent);
    const image = document.createElement('img');
    document.body.append(image);
    image.dispatchEvent(new window.Event('error'));
    assert.equal(status.textContent, loading);
    deadline();
    assert.ok(status.classList.contains('error'));
    assert.match(status.textContent, /reload/);
    document.body.dataset.appStarted = 'true';
    window.dispatchEvent(new window.Event('DOMContentLoaded'));
    assert.equal(deadline, null);
    assert.equal(status.textContent, loading);
    assert.equal(status.classList.contains('error'), false);
  } finally { window.close(); }
});

test('an explicit entry error is reported immediately and library errors belong to the running app', () => {
  const dom = new JSDOM(html, {runScripts:'outside-only'});
  const {window} = dom, {document} = window;
  try {
    const status = document.getElementById('map-status');
    const entry = document.querySelector('script[type="module"]');
    window.eval(document.getElementById('startup-load-status').textContent);
    entry.dispatchEvent(new window.Event('error'));
    assert.ok(status.classList.contains('error'));
    assert.match(status.textContent, /reload/);
    document.body.dataset.appStarted = 'true';
    status.textContent = 'Library status';
    entry.dispatchEvent(new window.Event('error'));
    window.dispatchEvent(new window.Event('DOMContentLoaded'));
    assert.equal(status.textContent, 'Library status');
  } finally { window.close(); }
});

const wait = async () => { for(let i=0;i<10;i++) await tick(); };
const close = async state => {
  state.loadLibraries();state.loadLabels();await wait();
  state.maps[0]?.handlers.remove?.();state.dom.window.close();
};
const fixture = (requests,{styleBody,imageryBody,styleStatus=200}={}) => async input => {
  const url=new URL(input);requests.push(url);
  if(url.pathname.endsWith('/world.style.json'))
    return {ok:styleStatus===200,status:styleStatus,json:async()=>styleBody?await styleBody:structuredClone(style)};
  if(url.pathname.endsWith('/imagery-config.json'))
    return {ok:true,json:async()=>imageryBody?await imageryBody:{}};
  throw new Error(`Unexpected startup fixture request: ${url}`);
};

for(const current of [false,true])
test(`heritage styles ${current?'with':'without'} close areas load during a shell transition`,async()=>{
  const styleBody=structuredClone(style);
  if(!current){
    delete styleBody.sources.heritageDetail;
    styleBody.layers=styleBody.layers.filter(layer=>layer.source!=='heritageDetail');
  }
  const app=await start({search:'?language=en',fetcher:fixture([],{styleBody})});
  try {
    assert.deepEqual(app.errors,[]);
    const {sources}=app.maps[0].getStyle();
    assert.equal(sources.heritageAreas.tiles[0],'heritagetiles://{z}/{x}/{y}?lang=en');
    if(current)assert.equal(sources.heritageDetail.tiles[0],sources.heritageAreas.tiles[0]);
    else assert.equal(sources.heritageDetail,undefined);
  } finally {await close(app);}
});

test('terrain worker startup can time out without holding or failing the railway map', async () => {
  const state = await start({delayLabels:true});
  const {window, maps} = state;
  try {
    const init = Promise.withResolvers();
    const warnings = [];
    window.console.warn = (...args) => warnings.push(args);
    const DemSource = window.mlcontour.DemSource;
    window.mlcontour.DemSource = class extends DemSource {
      constructor(options) {
        super(options);
        this.manager = {loaded:init.promise};
      }
    };
    state.loadLabels();
    await wait();
    assert.equal(maps.length, 1, 'the map opens while terrain initialization is pending');
    const map = maps[0];
    assert.ok(maps.protocols['atlas-terrain']);
    init.reject(new Error('timed out'));
    await wait();
    assert.deepEqual(warnings, [['Terrain worker initialization failed:', 'timed out']]);
    assert.deepEqual(state.errors, []);
    assert.equal(maps.length, 1);
    assert.equal(maps[0], map);
    assert.ok(!window.document.getElementById('map-status').classList.contains('error'));
  } finally { await close(state); }
});

test('first-party startup inputs begin before libraries and labels resolve, once per startup',async()=>{
  const requests=[];
  const state=await start({delayLibraries:true,delayLabels:true,assetQuery:'?v=overlap-fixture',fetcher:fixture(requests)});
  try{
    assert.equal(requests.filter(url=>url.pathname.endsWith('/world.style.json')).length,1);
    assert.equal(requests.filter(url=>url.pathname.endsWith('/imagery-config.json')).length,1);
    assert.ok(requests.every(url=>url.origin==='https://example.org'),'no provider request is needed');
    assert.equal(requests.find(url=>url.pathname.endsWith('/world.style.json')).searchParams.get('v'),'overlap-fixture');
    assert.equal(state.maps.length,0,'eager input fetches do not create a map without libraries');
    state.loadLibraries();await wait();
    assert.equal(state.maps.length,0,'labels remain a separate required input');
    state.loadLabels();await wait();
    assert.equal(state.maps.length,1);
    assert.equal(requests.filter(url=>url.pathname.endsWith('/world.style.json')).length,1,'no second style fetch after libraries resolve');
    assert.deepEqual(state.errors,[]);
  }finally{await close(state);}
});

test('an older browser without AbortSignal.timeout can still open the map and Service', async () => {
  let service = 0;
  const state = await start({styleLoaded:true, noAbortTimeout:true, fetcher:async (input, options) => {
    if (!String(input).endsWith('frequency-manifest.json')) return fixture([])(input);
    assert.ok(options.signal);
    service++;
    return {ok:true,json:async()=>({schema:3,profiles:[]})};
  }});
  try {
    assert.equal(state.window.AbortSignal.timeout, undefined);
    assert.equal(state.maps.length, 1);
    state.window.document.querySelector('[data-mode="service"]').click();
    await wait();
    assert.equal(service, 1);
    assert.deepEqual(state.errors, []);
  } finally {await close(state);}
});

test('map still waits for the required style body even when libraries are ready',async()=>{
  let release;const body=new Promise(resolve=>{release=resolve;});
  const requests=[],state=await start({fetcher:fixture(requests,{styleBody:body})});
  try{
    assert.equal(requests.filter(url=>url.pathname.endsWith('/world.style.json')).length,1);
    assert.equal(requests.filter(url=>url.pathname.endsWith('/imagery-config.json')).length,1);
    assert.equal(state.maps.length,0);
    release(structuredClone(style));await wait();
    assert.equal(state.maps.length,1);
    assert.deepEqual(state.errors,[]);
  }finally{release(structuredClone(style));await close(state);}
});

for (const delay of ['delayLabels', 'delayLibraries']) {
  test(`a stalled common startup file releases the UI and cannot mount late (${delay})`, async () => {
    const startupTimers = new Map();
    const state = await start({[delay]:true, startupTimers, noAbortTimeout:true});
    try {
      assert.equal(state.maps.length, 0);
      assert.ok(startupTimers.size > 0, 'an outstanding file needs a deadline');
      for (const expire of [...startupTimers.values()]) expire();
      await wait();
      assert.equal(startupTimers.size, 0);
      const status = state.window.document.getElementById('map-status');
      assert.equal(status.classList.contains('error'), true);
      assert.match(status.textContent, /too long.*reload/i);
      assert.equal(state.errors.length, 1);
      assert.equal(state.window.document.head.querySelectorAll('script[src]').length, 0);
      state.loadLabels(); state.loadLibraries();
      await wait();
      assert.equal(state.maps.length, 0);
      assert.equal(state.errors.length, 1);
      assert.equal(startupTimers.size, 0);
    } finally { await close(state); }
  });
}

test('a fast startup clears the deadlines for every required map file', async () => {
  const startupTimers = new Map();
  const state = await start({delayLibraries:true, delayLabels:true, startupTimers});
  try {
    assert.ok(startupTimers.size > 0);
    state.loadLibraries(); state.loadLabels();
    await wait();
    assert.equal(state.maps.length, 1);
    assert.equal(startupTimers.size, 0);
    assert.deepEqual(state.errors, []);
  } finally { await close(state); }
});

test('Service metadata waits for demand, recovers on re-entry and stays shared on redraw',async()=>{
  let visits=0,release;
  const state=await start({styleLoaded:true,fetcher:async(input,init)=>{
    if (!String(input).includes('frequency-manifest.json')) return fixture([])(input,init);
    visits++;
    assert.ok(init.signal);
    if (visits===1) return {ok:false,status:503};
    return {ok:true,json:()=>new Promise(resolve=>{release=resolve;})};
  }});
  const doc=state.window.document;
  const switchTo=mode=>doc.querySelector('[data-mode="'+mode+'"]').click();
  try{
    assert.equal(visits,0);
    switchTo('speed');
    assert.equal(visits,0);
    switchTo('service');await wait();
    assert.match(doc.getElementById('service-data-status').textContent,/could not be loaded/);
    switchTo('service');await wait();
    assert.equal(visits,1,'failure does not loop on settings changes');
    switchTo('speed');switchTo('service');await wait();
    assert.match(doc.getElementById('service-data-status').textContent,/is loading/);
    switchTo('speed');switchTo('service');
    assert.equal(visits,2,'a pending request is reused');
    release({schema:3,profiles:['offpeak']});await wait();
    assert.equal(doc.querySelector('#frequency-period option[value="peak"]').hidden,true);
    switchTo('speed');switchTo('service');await wait();
    assert.equal(visits,2,'the successful manifest is shared for the page lifetime');
    assert.deepEqual(state.errors,[]);
  }finally{await close(state);}
});

test('branch and axle overlays share an index, including a recoverable first failure',async()=>{
  let requests=0;
  const state=await start({styleLoaded:true,fetcher:async input=>{
    if(!String(input).endsWith('/data/branch-lines/index.json'))return fixture([])(input);
    requests++;
    return requests===1?{ok:false,status:503}:{ok:true,json:async()=>({tiles:[]})};
  }});
  try{
    const read=scheme=>state.maps.protocols[scheme]({url:scheme+'://8/1/1'},new AbortController());
    await Promise.all(['branchtiles','axlebranch'].map(scheme=>assert.rejects(read(scheme),/503/)));
    assert.equal(requests,1);
    for(const scheme of ['axlebranch','branchtiles'])assert.equal((await read(scheme)).data.byteLength,0);
    assert.equal(requests,2);
  }finally{await close(state);}
});

for (const earlyStyle of [false,true]) for (const stage of ['headers','body'])
test(`${earlyStyle?'HTML':'Entry'}: a dropped style connection at ${stage} recovers once within the original deadline`,async()=>{
  const reads=[];
  const app=await start({earlyStyle,fetcher:async(input,options)=>{
    if (!String(input).includes('world.style.json')) return fixture([])(input);
    reads.push({url:String(input),...options});
    if (reads.length===1) {
      if (stage==='headers') throw new TypeError('Connection interrupted');
      return {ok:true,json:async()=>{throw new TypeError('Interrupted response stream');}};
    }
    return {ok:true,json:async()=>structuredClone(style)};
  }});
  try{
    assert.equal(reads.length,2);
    assert.equal(reads[1].url,reads[0].url);
    assert.ok(reads[0].signal);
    assert.equal(reads[1].signal,reads[0].signal);
    assert.equal(reads[1].cache,'reload');
    assert.equal(app.maps.length,1);
    assert.deepEqual(app.errors,[]);
  }finally{await close(app);}
});

test('a disconnect while the browser is offline does not trigger another style request', async () => {
  let reads=0, disconnect;
  const app=await start({fetcher:async input=>{
    if (!String(input).includes('world.style.json')) return fixture([])(input);
    reads++;
    return new Promise((_,reject)=>{disconnect=reject;});
  }});
  try {
    Object.defineProperty(app.window.navigator, 'onLine', {value:false});
    disconnect(new TypeError('Offline'));
    await wait();
    assert.equal(reads,1);
    assert.equal(app.maps.length,0);
    assert.equal(app.errors.length,1);
    assert.ok(app.window.document.getElementById('map-status').classList.contains('error'));
    assert.match(app.window.document.getElementById('map-status').textContent,/Check your connection and reload/);
  } finally { await close(app); }
});

for(const earlyStyle of [false,true]) for(const [problem,attempts,message] of [
  ['HTTP',1,/HTTP 503/],['invalid JSON',1,/style is invalid/],['missing layers',1,/style is invalid/],
  ['persistent disconnect',2,/Check your connection and reload/],
])
test(`${earlyStyle?'HTML':'Entry'}: style error stays visible on ${problem} with bounded attempts`,async()=>{
  let count=0;
  const app=await start({earlyStyle,fetcher:async input=>{
    if (!String(input).includes('world.style.json'))return fixture([])(input);
    count++;
    if(problem==='HTTP')return {ok:false,status:503};
    if(problem==='invalid JSON')return {ok:true,json:async()=>{throw new SyntaxError('Malformed style');}};
    if(problem==='missing layers')return {ok:true,json:async()=>({sources:{}})};
    throw new TypeError('Connection interrupted');
  }});
  try{
    assert.equal(count,attempts);
    assert.equal(app.maps.length,0);
    assert.equal(app.errors.length,1);
    assert.ok(app.window.document.getElementById('map-status').classList.contains('error'));
    assert.match(app.window.document.getElementById('map-status').textContent,message);
  }finally{await close(app);}
});

for(const failure of ['http','json'])test(`early style ${failure} failure reaches the startup error handler while libraries are pending`,async()=>{
  const requests=[],state=await start({delayLibraries:true,delayLabels:true,fetcher:failure==='http'
    ?fixture(requests,{styleStatus:503})
    :async input=>{
      if(String(input).includes('imagery-config'))return {ok:true,json:async()=>({})};
      return {ok:true,json:async()=>{throw new Error('Synthetic invalid style JSON');}};
    }});
  try{
    assert.equal(state.maps.length,0);
    assert.equal(state.errors.length,1,'no unhandled rejection or silent pending failure');
    assert.match(state.window.document.getElementById('map-status').textContent,
      failure==='http'?/The map style could not load/:/Synthetic invalid style JSON/);
    state.loadLibraries();state.loadLabels();await wait();
    assert.equal(state.maps.length,0,'failed startup cannot later create a map');
    assert.equal(state.errors.length,1);
  }finally{await close(state);}
});

test('early imagery configuration failure retains keyless imagery',async()=>{
  const state=await start({delayLibraries:true,fetcher:async input=>{
    if(String(input).includes('imagery-config'))throw new Error('Synthetic config outage');
    return {ok:true,json:async()=>structuredClone(style)};
  }});
  try{
    assert.equal(state.maps.length,0);state.loadLibraries();await wait();
    assert.equal(state.maps.length,1);
    assert.equal(typeof state.maps.protocols.atlasimagery,'function');
    assert.deepEqual(state.errors,[]);
  }finally{await close(state);}
});

test('held imagery config never gates the map, only a still-needed imagery request',async()=>{
  let release; const body=new Promise(resolve=>{release=resolve;});
  const requests=[];
  const app=await start({styleLoaded:true,fetcher:async(input,options)=>{
    const url=new URL(input);
    if(url.hostname==='ibasemaps-api.arcgis.com'){
      requests.push(url);
      return new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'image/png'}});
    }
    return fixture(requests,{imageryBody:body})(input,options);
  }});
  try{
    assert.equal(app.maps.length,1,'A held optional response must not prevent construction');
    const provider=app.maps.protocols.atlasimagery;
    const cancelled=new AbortController(),live=new AbortController();
    const first=provider({url:'atlasimagery://17/65536/65536'},cancelled);
    const rejection=assert.rejects(first,{name:'AbortError'});
    const active=provider({url:'atlasimagery://17/65537/65536'},live);
    assert.equal(requests.filter(u=>u.hostname==='ibasemaps-api.arcgis.com').length,0);
    cancelled.abort();
    await rejection;
    release({esriKey:'synthetic-test-key-00000'});
    assert.deepEqual(new Uint8Array((await active).data),new Uint8Array([1,2,3]));
    const esri=requests.filter(u=>u.hostname==='ibasemaps-api.arcgis.com');
    assert.equal(esri.length,1,'departure while waiting never reaches the provider');
    assert.equal(esri[0].searchParams.get('token'),'synthetic-test-key-00000');
    assert.equal(requests.filter(u=>u.pathname.endsWith('/imagery-config.json')).length,1);
    assert.equal(app.maps.length,1);
  }finally{release({}); await close(app);}
});

test('unclaimed HTML style reads expire without an entry or a late unhandled rejection', async () => {
  const dom = new JSDOM(html, {url:'https://atlas.example/map/',runScripts:'outside-only'});
  const {window} = dom;
  const tag = window.document.getElementById('startup-style');
  try {
    let expire, observed;
    window.setTimeout = (fn,ms) => {assert.equal(ms,20000);expire=fn;};
    window.fetch = async (url,{signal}) => {
      observed=signal;
      assert.equal(url.href,new URL(tag.dataset.styleUrl,window.document.baseURI).href);
      return new Promise((_,reject) => signal.addEventListener('abort',()=>reject(signal.reason)));
    };
    window.eval(tag.textContent);
    await tick();
    assert.equal(observed.aborted,false);
    expire();
    await tick();
    assert.equal(observed.aborted,true);
    assert.equal(tag.takeStyle,undefined);
  } finally {window.close();}
});

test('a late entry can start the map after the abandoned HTML request expires', async () => {
  const startupTimers = new Map(), signals = [];
  const state = await start({startupTimers,earlyStyle:async window => {
    await tick();
    assert.equal(startupTimers.size,1);
    const [[id,expire]] = startupTimers;
    startupTimers.delete(id);
    expire();
    assert.equal(signals[0].aborted,true);
    assert.equal(window.document.getElementById('startup-style').takeStyle,undefined);
  },fetcher:async (input,options) => {
    if (!String(input).includes('world.style.json')) return fixture([])(input);
    signals.push(options.signal);
    if (signals.length === 1) return new Promise((_,reject) => {
      options.signal.addEventListener('abort',()=>reject(options.signal.reason));
    });
    return fixture([])(input);
  }});
  try {
    assert.equal(signals.length,2);
    assert.equal(signals[1].aborted,false);
    assert.equal(startupTimers.size,0);
    assert.equal(state.maps.length,1);
    assert.deepEqual(state.errors,[]);
  } finally {await close(state);}
});

test('a different entry pin abandons the HTML style and uses its own version', async () => {
  const reads=[];
  const state=await start({earlyStyle:true,assetQuery:'?v=other-entry',fetcher:async (input,options)=>{
    if(!String(input).includes('world.style.json'))return fixture([])(input);
    reads.push({url:new URL(input),signal:options.signal});
    if(reads.length===1)return new Promise(()=>{});
    return fixture([])(input);
  }});
  try {
    assert.equal(reads.length,2);
    assert.notEqual(reads[0].url.search,reads[1].url.search);
    assert.equal(reads[0].signal.aborted,true);
    assert.equal(reads[1].url.search,'?v=other-entry');
    assert.equal(reads[1].signal.aborted,false);
    assert.equal(state.maps.length,1);
    assert.deepEqual(state.errors,[]);
  } finally {await close(state);}
});

for(const stage of ['headers','body']) test(`a claimed HTML style releases stalled ${stage} under the entry deadline`, async () => {
  const startupTimers=new Map(), reads=[];
  const state=await start({earlyStyle:true,startupTimers,fetcher:async(input,{signal}={})=>{
    if(!String(input).includes('world.style.json'))return fixture([])(input);
    reads.push(signal);
    const stalled = new Promise(()=>{});
    return stage==='headers'?stalled:{ok:true,json:()=>stalled};
  }});
  try {
    assert.equal(state.window.document.getElementById('startup-style').takeStyle,undefined);
    assert.equal(reads.length,1);
    assert.equal(reads[0].aborted,false);
    assert.equal(startupTimers.size,1);
    for(const expire of [...startupTimers.values()])expire();
    await wait();
    assert.equal(reads[0].aborted,true);
    assert.equal(reads.length,1);
    assert.equal(state.maps.length,0);
    assert.equal(state.errors.length,1);
    assert.match(state.window.document.getElementById('map-status').textContent,/style timed out/i);
    assert.equal(startupTimers.size,0);
  } finally {await close(state);}
});
