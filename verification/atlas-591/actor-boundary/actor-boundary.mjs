import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from '../../../scripts/browser.mjs';

const script=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js');
const sha=createHash('sha256').update(script).digest('hex');
assert.equal(sha,'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
const first=process.env.ATLAS_RELEASE_FIRST??'east';
assert.ok(['east','west','batch','supersede'].includes(first));
const glyph=await readFile('tests/fixtures/browser-glyphs/0-255.pbf');
const html='<style>body{margin:0}#map{position:absolute;inset:0}</style><div id="map"></div><script src="/map.js"></script>';
const server=createServer((req,res)=>{
  if(req.url==='/map.js')res.writeHead(200,{'Content-Type':'text/javascript'}).end(script);
  else if(req.url?.startsWith('/glyph/'))res.writeHead(200,{'Content-Type':'application/x-protobuf'}).end(glyph);
  else if(req.url==='/')res.writeHead(200,{'Content-Type':'text/html'}).end(html);
  else res.writeHead(404).end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
  browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
  const page=await browser.newPage({viewport:{width:900,height:500},deviceScaleFactor:1});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.evaluate(()=>{
    const coords=[[-4,16],[4,16]];
    const moved=[[-4,18.5],[4,18.5]];
    function data(g){return {type:'FeatureCollection',features:[...coords.map((coordinates,i)=>({
      id:101+i,type:'Feature',properties:{side:i?'east':'west',generation:g,name:'Central'},
      geometry:{type:'Point',coordinates}
    })),{id:103,type:'Feature',properties:{typed:'node-103',side:g?'east':'west',generation:g,name:'Moving'},
      geometry:{type:'Point',coordinates:moved[g===0?0:1]}}]};}
    window.fixture={data,coords,moved,events:[],replies:[],hold:false,generation:0};
    const colors=['match',['get','generation'],0,'#ea1020',1,'#0cef40','#0040f0'];
    fixture.style={version:8,
      glyphs:location.origin+'/glyph/{fontstack}/{range}.pbf',
      sources:{station:{type:'geojson',buffer:0,data:data(0)}},
      layers:[{id:'back',type:'background',paint:{'background-color':'#050505'}},
        {id:'markers',type:'circle',source:'station',paint:{'circle-color':colors,'circle-radius':7}},
        {id:'labels',type:'symbol',source:'station',layout:{'text-field':['get','name'],
          'text-font':['DejaVu Sans Book'],'text-size':15,'text-offset':[0,1.5],
          'text-allow-overlap':true},paint:{'text-color':colors}}]
    };
    window.mapFixture=new maplibregl.Map({container:'map',center:[0,16],zoom:5,fadeDuration:0,
      canvasContextAttributes:{preserveDrawingBuffer:true},attributionControl:false,style:fixture.style});
    mapFixture.on('error',e=>fixture.events.push(String(e.error)));
  });
  const sorted=(x)=>[...x].sort((a,b)=>a[0].localeCompare(b[0]));
  const old=[['east',0],['west',0]],half=first==='east'?[['east',1],['west',0]]:[['east',0],['west',1]],end=[['east',1],['west',1]];
  const capture=async()=>page.evaluate(()=>{
    const m=mapFixture, gl=m.getCanvas().getContext('webgl2')??m.getCanvas().getContext('webgl');
    const asPairs=fs=>[...new Map(fs.filter(f=>!f.properties.typed).map(f=>[f.properties.side,f.properties.generation])).entries()].sort();
    const reads=coordsList=>coordsList.map(coords=>{
      const {x,y}=m.project(coords), rgba=new Uint8Array(4);
      gl.readPixels(Math.round(x),gl.drawingBufferHeight-1-Math.round(y),1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      return [...rgba];
    });
    const labelInk=fixture.moved.map(coords=>{
      const {x,y}=m.project(coords), w=80,h=24,pixels=new Uint8Array(w*h*4);
      gl.readPixels(Math.round(x)-40,gl.drawingBufferHeight-Math.round(y)-38,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      let red=0,green=0,blue=0;
      for(let i=0;i<pixels.length;i+=4){
        if(pixels[i]>100&&pixels[i+1]<65&&pixels[i]>pixels[i+2]+35)red++;
        if(pixels[i+1]>90&&pixels[i]<65&&pixels[i+1]>pixels[i+2]+35)green++;
        if(pixels[i+2]>110&&pixels[i]<55&&pixels[i+2]>pixels[i+1]+45)blue++;
      }
      return {red,green,blue};
    });
    const onlyMoving=fs=>fs.filter(f=>f.properties.typed==='node-103').map(f=>f.properties.side).sort();
    const source=m.querySourceFeatures('station'), markers=m.queryRenderedFeatures({layers:['markers']}), labels=m.queryRenderedFeatures({layers:['labels']});
    return {source:asPairs(source),markers:asPairs(markers),labels:asPairs(labels),pixels:reads(fixture.coords),
      sameName:labels.filter(f=>!f.properties.typed&&f.properties.name==='Central').map(f=>f.id).sort(),
      moving:{source:onlyMoving(source),markers:onlyMoving(markers),labels:onlyMoving(labels),pixels:reads(fixture.moved),labelInk}};

  });
  const render=async()=>page.evaluate(()=>new Promise((res,rej)=>{
    const timer=setTimeout(()=>rej(Error('no paint')),3000);
    mapFixture.once('render',()=>{clearTimeout(timer);res();});
    mapFixture.triggerRepaint();
  }));
  const waitForPairs=async expected=>page.waitForFunction(expected=>{
    const q=mapFixture.queryRenderedFeatures({layers:['labels']});
    const got=[...new Map(q.filter(f=>!f.properties.typed).map(f=>[f.properties.side,f.properties.generation])).entries()].sort();
    return JSON.stringify(expected)===JSON.stringify(got);
  },expected,{timeout:9000});
  function same(state,expected,pixelGenerations,moving,movingEast=1){
    for(const k of ['source','markers','labels'])assert.deepEqual(state.moving[k],moving,'moving '+k);
    for(const [i,p] of state.moving.pixels.entries()){
      const seen= i===0 ? p[0]>140&&p[1]<90 : movingEast===1 ? p[1]>140&&p[0]<90 : p[2]>140&&p[0]<90;
      const expected=moving.includes(i===0?'west':'east');
      assert.equal(seen,expected,JSON.stringify(p));
      assert.equal(state.moving.labelInk[i][i===0?'red':movingEast===1?'green':'blue']>0,expected,'actual label ink');
    }
    for(const k of ['source','markers','labels'])assert.deepEqual(sorted(state[k]),expected,k);
    assert.deepEqual(state.sameName,[101,102],'same text, different station IDs');
    for(const [i,p] of state.pixels.entries()){
      const wanted=pixelGenerations[i], channel=wanted===0?0:wanted===1?1:2;
      assert.ok(p[channel]>140&&p.every((n,j)=>j>2||j===channel||n<90),JSON.stringify(p));
    }
  }
  await waitForPairs(old);await render();const before=await capture();same(before,old,[0,0],['west']);
  await page.evaluate(()=>{
    const src=mapFixture.getSource('station'), native=src.actor.sendAsync.bind(src.actor);
    src.actor.sendAsync=async (message,abort)=>{
      const mark=fixture.generation;
      const c=message.data?.tileID?.canonical;
      const part=fixture.hold&&message.type==='RT'&&c?.z===5&&c.y===14&&[15,16].includes(c.x);
      const result=await native(message,abort);
      if(!part)return result;
      return new Promise(resolve=>fixture.replies.push({
        x:c.x,y:c.y,z:c.z,uid:message.data.uid,mark,count:result?.buckets?.length??0,
        release(){this.released=true;this.aborted=abort?.signal?.aborted??false;resolve(result);}
      }));
    };
    fixture.hold=true;fixture.generation=1;src.setData(fixture.data(1));
  });
  await page.waitForFunction(()=>new Set(fixture.replies.filter(r=>r.count>0).map(r=>r.x)).size===2,null,{timeout:9000});
  await render();const held=await capture();same(held,old,[0,0],['west']);
  let partial=null;
  const newest=[['east',2],['west',2]];
  if(first==='supersede'){
    await page.evaluate(()=>{
      const style=structuredClone(fixture.style);style.sources.station.data=fixture.data(2);
      mapFixture.setStyle(style,{diff:false});
    });
    await waitForPairs(newest);await render();partial=await capture();same(partial,newest,[2,2],['east'],2);
  }else if(first!=='batch'){
    await page.evaluate(x=>fixture.replies.find(r=>r.x===x&&r.count>0).release(),first==='east'?16:15);
    await waitForPairs(half);await render();partial=await capture();
    same(partial,half,first==='east'?[0,1]:[1,0],first==='east'?['east','west']:[]);
  }
  await page.evaluate(()=>{
    fixture.finishFrames=[];
    mapFixture.on('render',()=>{
      fixture.finishFrames.push(mapFixture.queryRenderedFeatures({layers:['labels']})
        .filter(f=>f.properties.typed==='node-103').map(f=>f.properties.side).sort());
    });
    fixture.hold=false;
    for(const r of fixture.replies)if(!r.released)r.release();
  });
  if(first==='supersede'){await render();await render();}else await waitForPairs(end);
  await render();const settled=await capture();
  if(first==='supersede')same(settled,newest,[2,2],['east'],2);
  else same(settled,end,[1,1],['east']);
  const browserResult=await page.evaluate(()=>({
    events:fixture.events,finishFrames:fixture.finishFrames,replies:fixture.replies.map(({release,...r})=>r),
    renderer:(()=>{const gl=mapFixture.getCanvas().getContext('webgl2');const e=gl.getExtension('WEBGL_debug_renderer_info');return e?gl.getParameter(e.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);})()
  }));
  assert.deepEqual(errors,[]);assert.deepEqual(browserResult.events,[]);
  assert.deepEqual(browserResult.replies.map(r=>r.x).sort(),[15,16]);
  assert.equal(new Set(browserResult.replies.map(r=>r.uid)).size,2);
  if(['batch','supersede'].includes(first))assert.ok(browserResult.finishFrames.length>0&&browserResult.finishFrames.every(f=>f.length===1));
  assert.ok(browserResult.replies.every(r=>r.released&&r.count>=2&&(first==='supersede'?r.aborted:!r.aborted)));
  console.log(JSON.stringify({chromium:browser.version(),sha,first,before,held,partial,settled,...browserResult},null,2));
}finally{try{await browser?.close();}finally{await new Promise(r=>server.close(r));}}
