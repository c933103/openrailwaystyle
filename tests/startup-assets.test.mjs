import {test,assert,start,style,tick} from './startup-harness.mjs';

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
