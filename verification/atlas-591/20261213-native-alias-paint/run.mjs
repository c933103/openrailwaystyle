import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {instrument} from './instrument.mjs';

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
    const ctx=await browser.newContext({viewport:{width:880,height:600},deviceScaleFactor:1,serviceWorkers:'block'});
    await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
    for (const scenario of ['partial','full','collision']) {
      const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(origin+'/?guard='+(protect?'protected':'original'));
      const data=await page.evaluate(async scenario=>{
        const collection=(...features)=>({type:'FeatureCollection',features});
        const point=(role,id,name,coordinates,alias='')=>({type:'Feature',geometry:{type:'Point',coordinates},properties:{role,id,name,osm_ids:alias}});
        const where={old:[.72,1.30],preferred:[1.55,1.30],neighbour:[1.15,.63]};
        const old=point('old','node-22','Old label',where.old,'node-11');
        const preferred=point('preferred','node-11','Preferred',where.preferred);
        const neighbour=point('neighbour','way-22','Other stop',where.neighbour);
        const blocker=point('blocker','node-99','Blocker',where.preferred);
        const label=(id,color,tag=true)=>({id,type:'symbol',source:'labels',metadata:{'atlas:station-placement':tag},
          filter:['==',['get','role'],id],layout:{'text-field':['get','name'],'text-font':['DejaVu Sans Book'],'text-size':24,'text-variable-anchor':['center'],'text-padding':3},paint:{'text-color':color}});
        const map=new maplibregl.Map({container:'map',style:{version:8,glyphs:location.origin+'/font/{fontstack}/{range}.pbf',
          sources:{labels:{type:'geojson',data:collection(old,neighbour,...(scenario==='collision'?[blocker]:[]))}},
          layers:[{id:'bg',type:'background',paint:{'background-color':'white'}},label('old','#15284f'),label('preferred','#8d2028'),label('neighbour','#146224'),label('blocker','#633194',false)]},
          center:[1.15,1.04],zoom:7,fadeDuration:300});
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
  await writeFile(workingDir+'/result.json',JSON.stringify({base:sha(original),variants:libs.map(sha),glyph:sha(glyph),browser:browser?.version(),records},null,2)+'\n');
  await browser?.close();server.close();
}
const own=(entry,key)=>entry.owners.find(([k])=>k.endsWith('/'+key))?.[1];
for(const run of records){
  const first=run.frames[0], last=run.frames.at(-1);
  assert(first.ink.old>25&&first.ink.neighbour>25&&last.ink.neighbour>25, 'original and neighbouring labels must visibly paint');
  const old=own(first,'node-22');assert(old!==undefined&&own(first,'node-11')===old,'both keys must begin under one painted label');
  if(run.scenario==='partial'){
    const qualifying=run.transitions.find(t=>t.hide.includes(old)&&t.retained.includes(old));
    assert(qualifying,'native placement did not produce a retained-owner transfer; no reproduction claimed');
    const made=run.frames.filter(f=>own(f,'node-22')===old&&own(f,'node-11')!==undefined&&own(f,'node-11')!==old);
    assert(made.length&&made.some(f=>f.ink.preferred>25),'new owner never painted');
    assert.equal(made.some(f=>f.ink.old===0),!run.protect,'retained label continuity did not match candidate prediction');
    assert(last.ink.old>25&&last.ink.preferred>25);
  } else if(run.scenario==='full'){
    assert(last.ink.old===0&&last.ink.preferred>25,'full transfer must remove the old glyph');
  } else {
    assert.equal(own(last,'node-11'),old,'colliding preferred label must not take ownership');
    assert(last.ink.old>25&&!run.rendered.some(([l])=>l==='preferred'),'collision must preserve previous owner');
  }
}
console.log(JSON.stringify(records.map(r=>({protect:r.protect,scenario:r.scenario,frames:r.frames.length,rendered:r.rendered}))));
