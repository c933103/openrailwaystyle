import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {launchBrowser} from './browser.mjs';
import {MAPLIBRE_BACKPORT} from '../styles/map-controls.mjs';
import {restoreOwnershipOnly} from '../tests/fixtures/maplibre-historical.mjs';

const negative = process.argv.includes('--ownership-only-negative-control');
const engine = process.env.ATLAS_BROWSER_ENGINE ?? 'chromium';
const installed = await readFile(new URL('../styles/' + MAPLIBRE_BACKPORT.target, import.meta.url));
assert.equal(createHash('sha256').update(installed).digest('hex'), MAPLIBRE_BACKPORT.sha256);
const bytes = negative ? restoreOwnershipOnly(installed) : installed;
const server=createServer((req,res)=>{
 if(req.url==='/maplibre.js'){res.setHeader('Content-Type','application/javascript');return res.end(bytes)}
 if(req.url!=='/'){res.statusCode=404;return res.end()}
 res.setHeader('Content-Type','text/html');res.end('<style>html,body,#map{margin:0;width:100%;height:100%}</style><div id="map"></div><script src="/maplibre.js"></script>');
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try{
  browser=await launchBrowser({engine,...(engine==='chromium'&&process.env.ATLAS_CHROMIUM?{executablePath:process.env.ATLAS_CHROMIUM}:{})});
  const context=await browser.newContext({viewport:{width:400,height:320},serviceWorkers:'block'}), page=await context.newPage();
  const base='http://127.0.0.1:'+server.address().port, outbound=[];
  await context.route('**/*',r=>{if(r.request().url().startsWith(base+'/'))return r.continue();outbound.push(r.request().url());return r.abort();});
  if(engine==='webkit'){
   await context.addInitScript(()=>{window.blobs=new Map();const orig=URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>{const url=orig(blob);window.blobs.set(url,blob);return url};});
   await context.route('blob:'+base+'/**',async r=>{const body=await page.evaluate(u=>window.blobs.get(u)?.text(),r.request().url());return body?r.fulfill({body,contentType:'text/javascript'}):r.abort();});
  }
  await page.goto(base);
  const trace=await page.evaluate(async()=>{
   const point=(id,dy=0)=>({type:'Feature',id,properties:{marker:'source-'+id},geometry:{type:'Point',coordinates:[8.4375,8+dy]}});
   const fc=(...features)=>({type:'FeatureCollection',features});const source='probes', layer='markers';
   const state={messages:[],checkpoints:[],errors:[]};
   const gate=()=>{let release;const ready=new Promise(r=>{release=r});return {ready,release}};
   const map=new maplibregl.Map({container:'map',center:[8.4375,8],zoom:6.16,attributionControl:false,style:{version:8,sources:{},layers:[]}});
   const wait=async (label,f)=>{const until=performance.now()+6500;while(performance.now()<until){if(f())return;await new Promise(r=>setTimeout(r,13));}throw Error(label+' '+JSON.stringify(snapshot()));};
   const event=(name)=>new Promise(r=>map.once(name,r));
   const first=gate(),releaseOld=gate();let hold=true,released=false,baseUid;
   const added=(data)=>{
    map.addSource(source,{type:'geojson',data});
    const current=map.getSource(source),actor=current.actor, invoke=actor.sendAsync.bind(actor);
    actor.sendAsync=async(msg,signal)=>{
     const r=await invoke(msg,signal);
     if(msg.data.source===source&&['LT','RT'].includes(msg.type)){
      const n=r?.rawTileData?.byteLength??0;
      const row={type:msg.type,uid:msg.data.uid,ack:msg.data.atlasRawToken??null,token:r?.atlasRawToken??null,bytes:n};state.messages.push(row);
      if(hold&&msg.type==='LT'&&n>0&&msg.data.tileID.canonical.x===33&&msg.data.tileID.canonical.y===30){hold=false;baseUid=msg.data.uid;first.release();await releaseOld.ready;released=true;}
     }
     return r;
    };
    map.addLayer({id:layer,type:'circle',source,paint:{'circle-radius':7,'circle-color':'#e92a36'}});
   };
   function snapshot(){const m=map.style?.tileManagers[source];const tile=m?.getIds().map(i=>m.getTileByID(i)).find(t=>t.tileID.canonical.x===33&&t.tileID.canonical.y===30);return {uid:tile?.uid??null,bytes:tile?.latestRawTileData?.byteLength??0,data:tile?.state??null,paint:[...new Set(map.getLayer(layer)?map.queryRenderedFeatures({layers:[layer]}).map(f=>f.id):[])].sort(),raw:[...new Set(map.getSource(source)?map.querySourceFeatures(source).map(f=>f.id):[])].sort()};}
   const record=name=>state.checkpoints.push({name,...snapshot()});
   const observe=async(name,desired)=>{await wait(name,()=>{const s=snapshot();return s.data==='loaded'&&JSON.stringify(s.paint)===JSON.stringify(desired)&&JSON.stringify(s.raw)===JSON.stringify(desired);});record(name);};
   try{
    map.on('error',e=>state.errors.push(String(e.error)));
    await event('load');added(fc(point(11)));
    await Promise.race([first.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('initial data not held')),6500))]);
    // Directly invoke the same tile reload used by an ordinary style change.
    // Holding the reply via this gate makes arrival order deterministic.
    map.style.tileManagers[source].reload();
    await wait('winning reload',()=>state.messages.some(x=>x.uid===baseUid&&x.type==='RT'));
    await wait('winning reload installed',()=>snapshot().data==='loaded');
    record('winning render before losing reply');
    releaseOld.release();
    await wait('losing reply released',()=>released);
    await event('render');
    const settled=new Promise(resolve=>map.once('idle',resolve));map.triggerRepaint();await settled;
    record('after losing reply or catch');
    const preceding=state.messages.length;
    map.style.tileManagers[source].reload();
    await wait('steady reply',()=>state.messages.slice(preceding).some(x=>x.uid===baseUid&&x.type==='RT')&&snapshot().data==='loaded');
    state.steady=state.messages.slice(preceding).find(x=>x.uid===baseUid&&x.type==='RT');
    record('steady relayout');
    map.getSource(source).setData(fc(point(21)));
    await observe('first new data',[21]);
    map.getSource(source).setData(fc(point(31)));
    await observe('second new data',[31]);
    map.getSource(source).setData(fc());
    await observe('empty',[]);
    map.getSource(source).setData(fc(point(41)));
    await observe('repopulated',[41]);
    map.removeLayer(layer);map.removeSource(source);
    added(fc(point(51)));
    await observe('recreated',[51]);
    map.jumpTo({zoom:6.45});await observe('fractional zoom',[51]);
    map.jumpTo({center:[45,8]});await event('idle');
    map.jumpTo({center:[8.4375,8]});await observe('pan return',[51]);
   }catch(e){state.errors.push(String(e));}finally{releaseOld.release();map.remove();}
   return state;
  });
  if(process.env.ATLAS_BROWSER_EVIDENCE) await writeFile(process.env.ATLAS_BROWSER_EVIDENCE,JSON.stringify({trace,outbound},null,2)+'\n');
  assert.deepEqual(outbound,[]);assert.deepEqual(trace.errors,[]);
  const rows=trace.checkpoints;
  assert.deepEqual(rows.map(r=>r.paint),[[11],[11],[11],[21],[31],[],[41],[51],[51],[51]]);
  assert.equal(rows[5].bytes,0);
  const uid=rows[0].uid;
  const transfers=trace.messages.filter(m=>m.uid===uid&&m.type==='RT');
  assert.ok(transfers[0].bytes>0);assert.equal(transfers[0].ack,null);
  assert.equal(trace.steady.bytes,0);assert.equal(trace.steady.ack,transfers[0].token);
  console.log(JSON.stringify({browser:browser.version(),engine,checkpoints:rows,winning:transfers[0],steady:trace.steady}));
 }finally{if(browser)await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
