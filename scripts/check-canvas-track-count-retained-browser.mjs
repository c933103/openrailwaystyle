// Exercise the real Canvas decoded tile queue, Atlas protocol and production worker.
// All reads are from a local fixture; this check never contacts OpenRailwayMap.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import encode from 'vt-pbf';
import {launchBrowser} from './browser.mjs';

const digest=body=>createHash('sha256').update(body).digest('hex');
const packed=layers=>Buffer.from(encode.fromGeojsonVt(Object.fromEntries(
  Object.entries(layers).map(([name,features])=>[name,{features}])),{version:2,extent:4096}));
const track={type:2,tags:{id:'a',feature:'rail'},geometry:[[[-64,2000],[2048,2000],[4160,2000]]]};
const rails=packed({railway_line_high:[track,{...track,tags:{...track.tags,id:'b'},geometry:[[[-64,2008],[2048,2008],[4160,2008]]]}]});
// Keep the whole station footprint in the visible part of the 512 px tile.
// Track counting may place its label at the widest point, not the station point.
const stations=packed({
  standard_railway_text_stations:[{type:1,tags:{id:'node-1',name:'Alpha',feature:'station',station:'train'},geometry:[[2048,2000]]}],
  standard_railway_grouped_station_areas:[{type:3,tags:{id:'relation-1'},geometry:[[[1600,1900],[2600,1900],[2600,2100],[1600,2100],[1600,1900]]]}],
});
const labelBundle=process.env.ATLAS_TRACK_TEST_LABEL_BUNDLE||'styles/vendor/tile-labels.js';
const files=new Map(await Promise.all([
  ['/tile-labels.js',labelBundle],['/track-worker.js','styles/vendor/track-worker.js'],
  ['/flat-browser.js',process.env.ATLAS_TRACK_TEST_FLAT_BUNDLE||'styles/vendor/flat-browser.js'],['/registry.js','styles/shared-tile-protocols.mjs'],
].map(async ([url,path])=>[url,await readFile(path)])));
const server=createServer((req,res)=>{
  if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end(
    '<!doctype html><canvas width="320" height="260"></canvas>');
  if(files.has(req.url))return res.writeHead(200,{'Content-Type':'text/javascript'}).end(files.get(req.url));
  return res.writeHead(404).end();
});
let browser;
await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
try {
  browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
  const context=await browser.newContext({viewport:{width:320,height:260},deviceScaleFactor:1});
  const page=await context.newPage(), errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  const views=await page.evaluate(async ({rails,stations})=>{
    const {installLabelProtocols}=await import('/tile-labels.js');
    const {createSharedTileProtocols}=await import('/registry.js');
    const {flatCamera,planFlatSourceTiles,createFlatSourceLoader,createFlatTileRequests,compileFlatFrame}=await import('/flat-browser.js');
    const protocols=createSharedTileProtocols(), demands=[], stationRequests=[], retained=[];
    let providerCalls=0, now=0;
    const canonical='14/8192/8192';let phase='cold',changed;
    const rawFetch=async (url,{signal})=>{
      signal.throwIfAborted();providerCalls++;
      const {hostname,pathname}=new URL(url);
      const fields=/^\/([a-z_,]+)\/14\/\d+\/\d+$/.exec(pathname);
      if(hostname!=='openrailwaymap.app'||!fields)throw new Error('Unexpected provider fixture: '+url);
      const rail=fields[1].split(',').includes('railway_line_high');
      if(!rail&&!fields[1].split(',').includes('standard_railway_text_stations'))throw new Error('Unexpected layers: '+fields[1]);
      const target=pathname.endsWith('/'+canonical);
      const status=!rail&&target&&phase==='cold'?503:200;
      if(!rail&&target)stationRequests.push([phase,status]);
      return new Response(status===200&&target?new Uint8Array(rail?rails:stations):null,{status});
    };
    installLabelProtocols(protocols,{},rawFetch,{tileRetries:[]});
    const source={type:'vector',tiles:['atlastracks://14/{x}/{y}'],minzoom:14,maxzoom:14};
    const reads=createFlatSourceLoader({protocols,fetcher:rawFetch});
    const jobs=createFlatTileRequests({now:()=>now,changed:()=>changed?.(),load({canonical:xyz,controller}){
      demands.push([phase,[xyz.z,xyz.x,xyz.y].join('/')]);
      return reads.load(source,xyz,{controller,pixelRatio:1});
    }});
    const paint=compileFlatFrame([{type:'circle',id:'derived',source:'counts','source-layer':'atlas_track_counts',
      paint:{'circle-color':['case',['has','station'],'#008800','#0000dd'],'circle-radius':6}}]);
    const ctx=document.querySelector('canvas').getContext('2d');
    const indexToLng=x=>(x+.5)/16384*360-180;
    const lat=Math.atan(Math.sinh(Math.PI*(1-2*(8192.5/16384))))*180/Math.PI;
    async function show(label,x,z=14){
      phase=label;
      const camera=flatCamera({center:[indexToLng(x),lat],zoom:z,width:320,height:260});
      const tiles=planFlatSourceTiles(camera,source);
      await new Promise((ok,reject)=>{
        const timer=setTimeout(()=>reject(Error('No settled Canvas viewport: '+phase)),10000);
        changed=()=>{
          const state=jobs.snapshot();
          if((state.frame.get('counts')?.length||0)+(state.errors.get('counts')?.length||0)===tiles.length){
            clearTimeout(timer);changed=undefined;ok();
          }
        };
        jobs.update(new Map([['counts',{tiles,revision:1}]]));changed?.();
      });
      let refreshed=0;
      const due=jobs.nextRetry();
      if(label==='fractional-overlap'&&Number.isFinite(due)){
        now=due;
        jobs.retryFailed();
        await new Promise((ok,reject)=>{
          const timeout=setTimeout(()=>reject(Error('No complete active Canvas tile')),6000);
          changed=()=>{
            if(!jobs.snapshot().frame.get('counts').some(value=>value.atlasCoverage==='complete'))return;
            if(stationRequests.at(-1)?.[1]!==200)return;
            // Wait for the draw-ready answer, not merely a provider response.
            const target=jobs.snapshot().frame.get('counts').find(value=>value.tile.x===8192&&value.tile.y===8192);
            if(target?.atlasCoverage!=='complete')return;
            clearTimeout(timeout);changed=undefined;ok();
          };
        });
        refreshed=1;
      }
      const snap=jobs.snapshot();
      paint(ctx,camera,snap.frame);
      const rgba=ctx.getImageData(0,0,320,260).data;
      let blue=0,green=0;
      for(let i=0;i<rgba.length;i+=4){
        if(rgba[i]===0&&rgba[i+1]===0&&rgba[i+2]===221&&rgba[i+3]>=240)blue++;
        if(rgba[i]===0&&rgba[i+1]===136&&rgba[i+2]===0&&rgba[i+3]>=240)green++;
      }
      return {label,refreshed,active:tiles.map(t=>t.key),blue,green,errors:[...snap.errors.values()].flat().map(x=>String(x.error)),
        providerCalls,demands:demands.filter(([,key])=>key===canonical),stationRequests:stationRequests.slice()};
    }
    retained.push(await show('cold',8192));
    retained.push(await show('fractional-overlap',8192.1,14.2));
    retained.push(await show('overlap-return',8192));
    retained.push(await show('away',8196));
    retained.push(await show('returned',8192));
    retained.push(await show('healthy-overlap',8192.1,14.2));
    retained.push(await show('healthy-away',8196));
    retained.push(await show('healthy-return',8192));
    jobs.close();
    return retained;
  },{rails:[...rails],stations:[...stations]});
  const info={chrome:browser.version(),hashes:Object.fromEntries([...files].map(([url,body])=>[url,digest(body)])),errors,views};
  await mkdir('browser-review',{recursive:true});
  await writeFile('browser-review/canvas-track-count-retained.json',JSON.stringify(info,null,2)+'\n');
  const [cold,overlap,back,away,returned,healthyOverlap,healthyAway,healthyReturn]=views;
  assert.deepEqual(errors,[]);
  assert.ok(cold.blue>0&&!cold.green);
  assert.ok(overlap.green>0&&back.green>0&&returned.green>0,'the station must be visible while the derived tile stays in demand');
  assert.equal(overlap.refreshed,1);
  assert.deepEqual(overlap.stationRequests,[['cold',503],['fractional-overlap',200]]);
  assert.equal(overlap.providerCalls,cold.providerCalls+1,'only the missing provider input is requested');
  assert.equal(back.providerCalls,overlap.providerCalls);
  assert.ok(views.slice(2).every(v=>v.refreshed===0));
  assert.ok(!away.green&&!healthyAway.green&&healthyReturn.green>0);
  assert.equal(healthyReturn.providerCalls,returned.providerCalls);
  assert.ok(views.every(v=>v.errors.length===0));
  await context.close();
}finally{try{await browser?.close();}finally{server.close();}}
