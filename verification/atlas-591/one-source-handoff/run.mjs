import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from '../../../scripts/browser.mjs';

const assets = {
  '/map.js': await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js'),
  '/glyphs': await readFile('tests/fixtures/browser-glyphs/0-255.pbf')
};
const sha = createHash('sha256').update(assets['/map.js']).digest('hex');
assert.equal(sha, 'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
// Experiment only: match the fixture's explicit stable symbol key, never
// arbitrary external feature IDs, and leave the baseline exact.
const candidate=process.argv.includes('--stable-key');
if(candidate){
  const from='O=ba(s.text);const t=l.layout.get("text-rotate")';
  const to='O=Number.isInteger(w.properties?.fixtureStationKey)?w.properties.fixtureStationKey:ba(s.text);const t=l.layout.get("text-rotate")';
  const stock=assets['/map.js'].toString();
  assert.equal(stock.split(from).length,2);
  assets['/map.js']=Buffer.from(stock.replace(from,to));
}
const tested=createHash('sha256').update(assets['/map.js']).digest('hex');
const server = createServer((q, r) => {
  const body = assets[q.url] ?? (q.url === '/' && '<!doctype html><div id="map" style="width:640px;height:384px"></div><script src="/map.js"></script>');
  if (!body) { r.writeHead(404).end(); return; }
  r.setHeader('Content-Type', q.url === '/map.js' ? 'text/javascript' : q.url === '/glyphs' ? 'application/x-protobuf' : 'text/html');
  r.end(body);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
  const page = await browser.newPage({viewport:{width:672,height:416},deviceScaleFactor:1});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const root = 'http://127.0.0.1:' + server.address().port;
  await page.route(root + '/fonts/**', r => r.fulfill({contentType:'application/x-protobuf',body:assets['/glyphs']}));
  await page.goto(root);
  const results = [];
  for (let repetition=0;repetition<5;repetition++) for (const scenario of ['same-text','renamed','moved-across-tile','empty']) {
    results.push({repetition,...await page.evaluate(async ({scenario,root}) => {
      const point = (id,lon,text,color) => ({type:'Feature',id,geometry:{type:'Point',coordinates:[lon,0]},properties:{text,color,fixtureStationKey:id,typed:'node/'+id}});
      const fc = features => ({type:'FeatureCollection',features});
      const peer = point(20,0.65,'Central','#ffff00');
      const map = new maplibregl.Map({container:'map',center:[0,0],zoom:8,attributionControl:false,
        canvasContextAttributes:{preserveDrawingBuffer:true},renderWorldCopies:false,
        style:{version:8,glyphs:root+'/fonts/{fontstack}/{range}.pbf',sources:{joint:{type:'geojson',data:fc([point(10,scenario==='moved-across-tile'?-0.035:0,'Central','#f57900'),peer])}},
          layers:[{id:'background',type:'background',paint:{'background-color':'#121212'}},
            {id:'owned',type:'symbol',source:'joint',layout:{'text-field':['get','text'],'text-font':['Fixture'],'text-size':26,'text-allow-overlap':false},
             paint:{'text-color':['to-color',['get','color']],'text-halo-width':0}}]}});
      const frames = [], mapErrors = [];
      let active = false;
      map.on('error', e => mapErrors.push(e.error?.message ?? String(e.error)));
      const idle = () => new Promise((resolve,reject) => {
        const t = setTimeout(() => reject(Error('map did not become idle: '+mapErrors.join(';'))), 15000);
        map.once('idle',()=>{clearTimeout(t);resolve();});
      });
      function sample(lon,type) {
        const gl=map.getCanvas().getContext('webgl2');
        const p=map.project([lon,0]), w=144, h=64, a=new Uint8Array(w*h*4);
        gl.readPixels(Math.round(p.x)-w/2,gl.drawingBufferHeight-Math.round(p.y)-h/2,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);
        let fallback=0,provider=0,peer=0;
        for(let i=0;i<a.length;i+=4){
          const [r,g,b]=[a[i],a[i+1],a[i+2]];
          if(r>135&&r>g+45&&b>115&&b>g+55)provider++;
          if(r>130&&g>62&&r>g+30&&b<45)fallback++;
          if(r>130&&g>125&&Math.abs(r-g)<20&&b<70)peer++;
        }
        return type==='peer'?peer:{fallback,provider};
      }
      function capture(){
        const rows=map.queryRenderedFeatures({layers:['owned']}).map(f=>[f.properties.typed,f.properties.text]).sort();
        return {...sample(0),peer:sample(0.65,'peer'),rows};
      }
      function symbolKeys() {
        const tileManager=map.style.tileManagers.joint, layer=map.style.getLayer('owned'), result=[];
        for(const id of tileManager.getRenderableIds(true)) {
          const tile=tileManager.getTileByID(id), symbols=tile.getBucket(layer)?.symbolInstances;
          const raw=tile.latestFeatureIndex?.loadVTLayers()?._geojsonTileLayer;
          if(!symbols?.length||!raw)continue;
          for(let i=0;i<symbols.length;i++) {
            const row=symbols.get(i);
            if(row.featureIndex>=raw.length) continue;
            const {typed}=raw.feature(row.featureIndex).properties;
            if(typed==='node/10')result.push({key:row.key,crossTileID:row.crossTileID,
              tile:tile.tileID.canonical.key,wrap:tile.tileID.wrap});
          }
        }
        return result;
      }
      try {
        map.on('render',()=>{
          if(!active)return;
          const row=capture(), previous=frames.at(-1);
          if(previous&&JSON.stringify(previous.row)===JSON.stringify(row))previous.count++;
          else frames.push({row,count:1});
        });
        await idle();
        const baseline={...capture(),symbols:symbolKeys()};
        const next=scenario==='empty'?[]:[point(10,scenario==='moved-across-tile'?0.035:0,scenario==='renamed'?'New Junction':'Central','#f900ec')];
        active=true;
        const settled=idle();
        map.getSource('joint').setData(fc([...next,peer]));
        await settled;
        return {scenario,baseline,frames,final:{...capture(),symbols:symbolKeys()},errors:mapErrors};
      } finally {map.remove();}
    },{scenario,root})});
  }
  assert.deepEqual(errors,[]);
  for(const r of results) {
    assert.deepEqual(r.errors,[]);
    assert.ok(r.baseline.fallback>0&&r.baseline.peer>0&&r.final.peer>0&&r.final.fallback===0);
    if(r.scenario==='empty') assert.equal(r.final.provider,0);
    else assert.ok(r.final.provider>0);
    assert.ok(r.frames.length>0);
  }
  console.log(JSON.stringify({base:sha,tested,candidate,engine:browser.version(),results},null,2));
} finally {
  try {await browser?.close();} finally {await new Promise(resolve=>server.close(resolve));}
}
