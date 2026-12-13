import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {instrument} from '../20261213-native-alias-paint/instrument.mjs';

const original = await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js');
const glyph = await readFile('tests/fixtures/browser-glyphs/0-255.pbf');
const html = '<!doctype html><meta charset=utf-8><style>body{margin:0}#map{width:100vw;height:100vh}</style><div id=map></div><script src=/RENDERER.js></script>';
const libs = [false, true].map(protect => instrument(original.toString(), true, false, protect));
const workingDir = process.env.ATLAS_RESULT_DIR ?? 'label-evidence';
await mkdir(workingDir,{recursive:true});
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const records = [];
const server = createServer((req,res)=>{
  const path = req.url.split('?')[0];
  if(path==='/renderer-old.js'||path==='/renderer-protected.js') return res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'}).end(libs[path.includes('protected')?1:0]);
  if(path.startsWith('/font/')) return res.writeHead(200,{'Content-Type':'application/x-protobuf'}).end(glyph);
  if(path==='/') return res.writeHead(200,{'Content-Type':'text/html'}).end(html.replace('RENDERER',req.url.endsWith('protected')?'renderer-protected':'renderer-old'));
  res.writeHead(404).end();
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser=await chromium.launch({args:['--disable-background-networking','--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  for (const protect of [false,true]) {
    const ctx=await browser.newContext({viewport:{width:1300,height:600},deviceScaleFactor:1,serviceWorkers:'block'});
    await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
    for (const scenario of ['partial']) {
      const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(origin+'/?guard='+(protect?'protected':'original'));
      const data=await page.evaluate(async scenario=>{
        const collection=(...features)=>({type:'FeatureCollection',features});
        const point=(role,id,name,coordinates,alias='')=>({type:'Feature',geometry:{type:'Point',coordinates},properties:{role,id,name,osm_ids:alias}});
        const where={old:[179,21],preferred:[179,-14],neighbour:[126,-35],oldWest:[-181,21],preferredWest:[-181,-14],neighbourWest:[-234,-35]};
        const old=point('old','node-22','Old label',where.old,'node-11');
        const preferred=point('preferred','node-11','Preferred',where.preferred);
        const neighbour=point('neighbour','way-22','Other stop',where.neighbour);
        const blocker=point('blocker','node-99','Blocker',where.preferred);
        const label=(id,color,tag=true)=>({id,type:'symbol',source:'labels',metadata:{'atlas:station-placement':tag},
          filter:['==',['get','role'],id],layout:{'text-field':['get','name'],'text-font':['DejaVu Sans Book'],'text-size':24,'text-variable-anchor':['center'],'text-padding':3},paint:{'text-color':color}});
        const map=new maplibregl.Map({container:'map',style:{version:8,glyphs:location.origin+'/font/{fontstack}/{range}.pbf',
          sources:{labels:{type:'geojson',data:collection(old,neighbour,...(scenario==='collision'?[blocker]:[]))}},
          layers:[{id:'bg',type:'background',paint:{'background-color':'white'}},label('old','#15284f'),label('preferred','#8d2028'),label('neighbour','#146224'),label('blocker','#633194',false)]},
          center:[0,0],zoom:.2,fadeDuration:300,renderWorldCopies:true});
        const idle=()=>new Promise((ok,no)=>{const timer=setTimeout(()=>no(Error('idle timeout')),8000);map.once('idle',()=>{clearTimeout(timer);ok();});map.once('error',e=>{clearTimeout(timer);no(e.error)});});
        await idle();
        const gl=map.getCanvas().getContext('webgl2');
        if(!gl)throw Error('No WebGL 2');
        const ink=coord=>{
          const p=map.project(coord),w=156,h=40, x=Math.floor(p.x-w/2), y=gl.drawingBufferHeight-Math.floor(p.y+h/2);
          if(x<0||y<0||x+w>=gl.drawingBufferWidth||y+h>=gl.drawingBufferHeight)throw Error('Ink sample outside canvas');
          const pixels=new Uint8Array(w*h*4);gl.readPixels(x,y,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
          let count=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i]<230&&pixels[i+1]<230&&pixels[i+2]<230&&pixels[i+3]>150)count++;
          return count;
        };
        const frames=[];let start;
        function frame(stage){
          const p=map.style.placement;
          frames.push({stage,dt:Math.round(performance.now()-start),commit:p?.commitTime??null,
            owners:[...p?.__atlasStationOwners??[]],ink:Object.fromEntries(Object.entries(where).map(([k,v])=>[k,ink(v)]))});
        }
        start=performance.now();
        await new Promise(ok=>{map.once('render',()=>{frame('before');ok()});map.triggerRepaint();});
        const listen=()=>frame('after');map.on('render',listen);
        const next=scenario==='full' ? [] : [{...old,properties:{...old.properties,osm_ids:scenario==='collision'?'node-11':''}}];
        map.getSource('labels').setData(collection(...next,preferred,neighbour,...(scenario==='collision'?[blocker]:[])));
        await new Promise(ok=>{const began=performance.now();function tick(){if(performance.now()-began>=850){ok();return;} map.triggerRepaint();requestAnimationFrame(tick);}tick();});
        const settled=idle();map.triggerRepaint();await settled;
        map.off('render',listen);
        await new Promise(ok=>{map.once('render',()=>{frame('settled');ok()});map.triggerRepaint();});
        const transitions=globalThis.__atlasOwnerTransitions??[];
        const rendered=map.queryRenderedFeatures({layers:['old','preferred','neighbour','blocker']}).map(f=>[f.layer.id,f.properties.id]);
        map.remove(); return {frames,transitions,rendered};
      },scenario);
      assert.deepEqual(errors,[]);
      records.push({protect,scenario,...data});await page.close();
    }
    await ctx.close();
  }
} finally {
  await writeFile(workingDir+'/world-copies.json',JSON.stringify({base:sha(original),variants:libs.map(sha),glyph:sha(glyph),browser:browser?.version(),records},null,2)+'\n');
  await browser?.close();server.close();
}

const owned = (entry, copy, key) => new Map(entry.owners).get(copy+'/'+key);
for (const r of records) {
  const first = r.frames[0], last = r.frames.at(-1);
  for (const [copy, suffix] of [[0,''],[-1,'West']]) {
    const old = owned(first,copy,'node-22');
    assert(old!==undefined && owned(first,copy,'node-11')===old,
      'native starting identity missing for world copy '+copy+': '+JSON.stringify(first));
    assert(first.ink['old'+suffix]>25 && last.ink['old'+suffix]>25 &&
      first.ink['neighbour'+suffix]>25 && last.ink['neighbour'+suffix]>25);
    const made = r.frames.filter(f=>owned(f,copy,'node-22')===old && owned(f,copy,'node-11')!==undefined && owned(f,copy,'node-11')!==old);
    assert(made.some(f=>f.ink['preferred'+suffix]>25),'no native split and preferred ink for copy '+copy);
    assert.equal(made.some(f=>f.ink['old'+suffix]===0),!r.protect,'retained glyph continuity disagrees for copy '+copy);
  }
}
