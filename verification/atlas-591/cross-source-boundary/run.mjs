import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {launchBrowser} from '../../../scripts/browser.mjs';
import {readPackagedMapLibreAssets} from '../../../scripts/packaged-maplibre-fixture.mjs';

const origin = await readPackagedMapLibreAssets();
const script = await readFile('styles/' + origin.script);
const glyph = await readFile('tests/fixtures/browser-glyphs/0-255.pbf');
const cases = ['vector-first', 'curated-first', 'curated-before-vector-failure'];
const first = process.argv[2] || cases[0];
assert.ok(cases.includes(first));
const positions = [[-4, 18], [4, 18], [-4, 21], [4, 14]];
const point=(i,position,name='Central')=>({type:'Feature',id:i,properties:{typed:'node-'+i,name},geometry:{type:'Point',coordinates:position}});
const data=(...features)=>({type:'FeatureCollection',features});
const provider=(phase)=>data(...(phase===0?[point(103,positions[0],'Moving')]:[]),
  point(101,positions[2]),point(102,positions[3]));
const curated=(phase)=>data(...(phase===1?[point(103,positions[1],'Moving')]:[]));
const indexes=[provider(0),provider(1)].map(d=>geojsonvt(d,{maxZoom:5,indexMaxZoom:5,buffer:0}));
const gates=[];
let open=false;
const h='<style>body{margin:0}#map{position:absolute;inset:0}</style><div id="map"></div><script src="/map.js"></script>';
const server=createServer((req,res)=>{
  if(req.url==='/map.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end(script);
  if(req.url?.startsWith('/glyph/'))return res.writeHead(200,{'Content-Type':'application/x-protobuf'}).end(glyph);
  if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end(h);
  const m=/^\/tiles\/(\d)\/(\d+)\/(\d+)\/(\d+)$/.exec(req.url);
  if(!m)return res.writeHead(404).end();
  const [phase,z,x,y]=m.slice(1).map(Number);
  const send=(fail=false)=>{
    if(fail)return res.writeHead(503).end('fixture: temporarily unavailable');
    const tile=indexes[phase].getTile(z,x,y);
    return res.writeHead(200,{'Content-Type':'application/vnd.mapbox-vector-tile','Cache-Control':'no-store'})
      .end(vtpbf.fromGeojsonVt(tile?{stations:tile}:{},{version:2,extent:4096}));
  };
  if(phase===1 && !open){gates.push({z,x,y,send});return;}
  send(open==='fail' && x===15 && y===14);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try {
  browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
  const page=await browser.newPage({viewport:{width:900,height:560},deviceScaleFactor:1});
  const uncaught=[];
  page.on('pageerror',e=>uncaught.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.evaluate(({positions,old,next})=>{
    const provider = {type:'vector',minzoom:5,maxzoom:5,tiles:[location.origin+'/tiles/0/{z}/{x}/{y}']};
    const layers=[{id:'bg',type:'background',paint:{'background-color':'#050505'}}];
    for(const [id,color] of [['provider','#ea1020'],['curated','#0cef40']]){
      const base={source:id,...(id==='provider'?{'source-layer':'stations'}:{})};
      layers.push({id:id+'-circle',...base,type:'circle',paint:{'circle-color':color,'circle-radius':7}});
      layers.push({id:id+'-name',...base,type:'symbol',layout:{'text-field':['get','name'],
        'text-font':['DejaVu Sans Book'],'text-size':15,'text-offset':[0,1.5],'text-allow-overlap':true},
        paint:{'text-color':color}});
    }
    window.mapFixture=new maplibregl.Map({container:'map',center:[0,16],zoom:5,fadeDuration:0,
      canvasContextAttributes:{preserveDrawingBuffer:true},attributionControl:false,
      style:{version:8,glyphs:location.origin+'/glyph/{fontstack}/{range}.pbf',
        sources:{provider,curated:{type:'geojson',buffer:0,data:old}},layers}});
    window.diag={positions,next,errors:[],holds:[]};
    mapFixture.on('error',e=>diag.errors.push(String(e.error)));
  },{positions,old:curated(0),next:curated(1)});
  const paint=async()=>page.evaluate(()=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('no paint')),4000);
    mapFixture.once('render',()=>{clearTimeout(timer);resolve();});mapFixture.triggerRepaint();
  }));
  const capture=()=>page.evaluate(()=>{
    const m=mapFixture, gl=m.getCanvas().getContext('webgl2')??m.getCanvas().getContext('webgl');
    const collect=(suffix)=>m.queryRenderedFeatures({layers:['provider-'+suffix,'curated-'+suffix]})
      .map(f=>[f.properties.typed,f.source].join(':')).sort();
    const boxes=diag.positions.map(at=>{
      const {x,y}=m.project(at), w=80,h=23,p=new Uint8Array(w*h*4), marker=new Uint8Array(4);
      gl.readPixels(Math.round(x),gl.drawingBufferHeight-1-Math.round(y),1,1,gl.RGBA,gl.UNSIGNED_BYTE,marker);
      gl.readPixels(Math.round(x)-40,gl.drawingBufferHeight-Math.round(y)-38,w,h,gl.RGBA,gl.UNSIGNED_BYTE,p);
      let red=0, green=0;
      for(let i=0;i<p.length;i+=4){
        if(p[i]>100&&p[i+1]<65&&p[i]>p[i+2]+35)red++;
        if(p[i+1]>90&&p[i]<65&&p[i+1]>p[i+2]+35)green++;
      }
      return {red,green,marker:[...marker]};
    });
    const source=[...m.querySourceFeatures('provider',{sourceLayer:'stations'}),...m.querySourceFeatures('curated')]
      .map(f=>f.properties.typed).sort();
    return {source:[...new Set(source)],labels:collect('name'),markers:collect('circle'),boxes,
      errors:[...diag.errors]};
  });
  const waitFor=async wanted=>{
    await page.waitForFunction(wanted=>{
      const a=mapFixture.queryRenderedFeatures({layers:['provider-name','curated-name']})
        .map(f=>[f.properties.typed,f.source].join(':')).sort();
      return JSON.stringify(a)===JSON.stringify(wanted);
    },wanted,{timeout:10000});
    await paint();return capture();
  };
  const identities=(provider=true,curated=false)=>['node-101:provider','node-102:provider',
    ...(provider?['node-103:provider']:[]),...(curated?['node-103:curated']:[])].sort();
  function verify(state,wanted,red,green) {
    assert.deepEqual(state.labels,wanted);
    assert.deepEqual(state.markers,wanted);
    assert.equal(state.boxes[0].red>0,red,'provider glyph ink');
    assert.equal(state.boxes[1].green>0,green,'curated glyph ink');
    assert.equal(state.boxes[0].marker[0]>140,red,'provider marker pixels');
    assert.equal(state.boxes[1].marker[1]>140,green,'curated marker pixels');
    assert.ok(state.boxes[2].red>0&&state.boxes[3].red>0,'two unrelated same-name labels');
  }
  const before=await waitFor(identities());verify(before,identities(),true,false);
  await page.evaluate(()=>{
    const s=mapFixture.getSource('curated'), native=s.actor.sendAsync.bind(s.actor);
    s.actor.sendAsync=async(m,abort)=>{const result=await native(m,abort);
      if(m.type!=='RT')return result;
      if(diag.releaseCurated)return result;
      return new Promise(resolve=>diag.holds.push(()=>resolve(result)));
    };
    mapFixture.getSource('provider').setTiles([location.origin+'/tiles/1/{z}/{x}/{y}']);
    s.setData(diag.next);
  });
  const deadline=Date.now()+4000;
  while(!gates.some(g=>g.x===15&&g.y===14)){
    if(Date.now()>deadline)throw Error('target vector tile did not reload');
    await new Promise(r=>setTimeout(r,20));
  }
  await page.waitForFunction(()=>diag.holds.length>0);
  await paint();
  const staged=await capture();
  const release=()=>page.evaluate(()=>{diag.releaseCurated=true;diag.holds.splice(0).forEach(f=>f());});
  const network=(fail=false)=>{open=fail?'fail':true;gates.splice(0).forEach(g=>g.send(fail && g.x===15 && g.y===14));};
  let partial, settled;
  if(first==='vector-first'){
    network();partial=await waitFor(identities(false,false));verify(partial,identities(false,false),false,false);
    await release();settled=await waitFor(identities(false,true));verify(settled,identities(false,true),false,true);
  } else {
    await release();partial=await waitFor(identities(true,true));verify(partial,identities(true,true),true,true);
    network(first.endsWith('failure'));
    if(first.endsWith('failure')){
      await page.waitForFunction(()=>diag.errors.some(e=>e.includes('503')));
      await page.waitForFunction(()=>mapFixture.areTilesLoaded());
      await paint();await paint();settled=await capture();
      assert.equal(settled.errors.length,1,'only the target MVT fails');
      assert.ok(settled.errors[0].endsWith('/tiles/1/5/15/14'),'west tile failure');
      assert.ok(settled.boxes[3].red>0,'the independent east station continues rendering');
      assert.ok(settled.boxes[1].green>0,'the ready curated station continues rendering');
    } else {
      settled=await waitFor(identities(false,true));verify(settled,identities(false,true),false,true);
    }
  }
  assert.deepEqual(uncaught,[]);
  console.log(JSON.stringify({first,vendor:origin.script,sha256:createHash('sha256').update(script).digest('hex'),
    before,staged,partial,settled},null,2));
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
