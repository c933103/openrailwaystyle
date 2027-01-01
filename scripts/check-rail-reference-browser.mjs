import {installStyleFixture} from './checks/style-fixture.mjs';
// Real renderer, synthetic Shanghai geometry; all external traffic is fixtured.
import assert from 'node:assert/strict';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {waitUntil} from './wait-until.mjs';
import {railReferenceSettled} from './rail-reference-settlement.mjs';
import {readMapRenderState} from './map-render-state.mjs';
import {MODES} from '../styles/map-model.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {RAIL_COMPOSITE_PATHS} from '../styles/rail-source-catalog.mjs';

const base='http://127.0.0.1:4173/';
const center=[121.42631,31.18992];
const coordinates=[[121.41,31.12],[121.43,31.20],[121.45,31.28]];
const rail={type:'Feature',properties:{id:'fixture-shanghai-mainline',class:'rail',subclass:'rail'},geometry:{type:'LineString',coordinates}};
const metro={type:'Feature',properties:{id:'fixture-shanghai-metro',class:'transit',subclass:'subway'},geometry:{type:'LineString',coordinates:coordinates.map(([x,y])=>[x+.025,y])}};
const road={...rail,properties:{id:'fixture-road',class:'primary'}};
const detailed=[rail,metro].map((f,i)=>({...f,properties:{id:f.properties.id,feature:i?'subway':'rail',state:'present',usage:'main',maxspeed:120,gaugeint0:1435}}));
const station={type:'Feature',properties:{id:'fixture-station',feature:'station',station:'train',state:'present',station_size:'large',name:'Shanghai fixture'},geometry:{type:'Point',coordinates:center}};
const index=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:16,indexMaxZoom:7,extent:4096,buffer:64});
const basemap=index([rail,metro,road]),tracks=index(detailed),stations=index([station]);
const urban=['light_rail','monorail','tram','funicular'].map((kind,i)=>({...rail,
 properties:{id:`fixture-${kind}`,class:kind==='funicular'?'rail':'transit',subclass:kind},
 geometry:{type:'LineString',coordinates:coordinates.map(([x,y])=>[x+(i-1.5)*.005,y])}}));
const areas={mixed:{basemap,tracks},urban:{basemap:index([...urban,road]),tracks:index(urban.map(f=>({...f,
 properties:{id:f.properties.id,feature:f.properties.subclass,state:'present',usage:'main',maxspeed:60,gaugeint0:1435}})))}};
const tile=(index,layer,z,x,y)=>{const data=index.getTile(+z,+x,+y);return data?.features.length?Buffer.from(vtpbf.fromGeojsonVt({[layer]:data},{version:2})):Buffer.alloc(0)};
const browser=await launchBrowser({headless:true});
const context=await browser.newContext({viewport:{width:360,height:760}});
const reports=[],errors=[];let provider='empty',area='mixed';
let page,currentCase;
await mkdir('browser-review',{recursive:true});
try{
 await installEmptyMapProviders(context,base);
 const basemapTiles={mixed:{},urban:{}};
 for(const [name,indices] of Object.entries(areas))for(let z=8;z<=14;z++){
  const n=2**z,xt=lon=>Math.floor((lon+180)/360*n),yt=lat=>Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
  for(let x=xt(121.39);x<=xt(121.50);x++)for(let y=yt(31.30);y<=yt(31.10);y++){
   const data=tile(indices.basemap,'transportation',z,x,y);if(data.length)basemapTiles[name][`${z}/${x}/${y}`]=[...data];
  }
 }
 // Extend the existing synthetic PMTiles transport with basemap rail bytes;
 // the production basemap source and atlasbase localization path stay intact.
 await context.addInitScript(tiles=>{
  const selected=tiles[new URL(location.href).searchParams.get('fixture')||'mixed'];
  let pmtiles;
  const patch=value=>{if(!value)return value;const Protocol=value.Protocol;
   return {...value,Protocol:class extends Protocol{
    tile=async params=>({data:params.type==='json'?{tilejson:'3.0.0',minzoom:0,maxzoom:14,tiles:['pmtiles://fixture/{z}/{x}/{y}']}:
     new Uint8Array(selected[/\/(\d+\/\d+\/\d+)$/.exec(params.url)?.[1]]||[]).buffer});
   }};
  };
  pmtiles=patch(window.pmtiles);
  Object.defineProperty(window,'pmtiles',{configurable:true,get:()=>pmtiles,set:value=>{pmtiles=patch(value)}});
 },basemapTiles);
 page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 const style=JSON.parse(await readFile('styles/world.style.json','utf8'));
 style.sources.stationMajor.data={type:'FeatureCollection',features:[]};
 await installStyleFixture(page,base,style);
 await page.route('https://openrailwaymap.app/**',route=>{
  const m=/^\/([^/]+)\/(\d+)\/(\d+)\/(\d+)$/.exec(new URL(route.request().url()).pathname);
  if(!m)return route.fallback();
  const [,group]=m,layers=group.split(',');
  for(const layer of ['railway_line_high','standard_railway_text_stations'])if(layers.includes(layer))
   assert.equal(group,RAIL_COMPOSITE_PATHS[layer],'the fixture must exercise the public composite contract');
  if(layers.includes('railway_line_high')&&provider==='error')return route.fulfill({status:403,body:'synthetic access error'});
  return route.fulfill(ormVectorFixture(new URL(route.request().url()).pathname,{
   standard_railway_text_stations:stations,
   ...(provider==='healthy'?{railway_line_high:areas[area].tracks}:{}),
  }));
 });
 const open=async(mode,background='map',zoom=10.9)=>{
  currentCase={area,provider,mode,background,zoom};
  await page.goto(`${base}?fixture=${area}&mode=${mode}&background=${background}&language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0#${zoom}/${center[1]}/${center[0]}`);
  await page.waitForSelector('body[data-map-ready="true"]',{timeout:60000});
  await page.evaluate(async()=>{window.referenceMap=(await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src)).map});
  await waitUntil(page,railReferenceSettled,undefined,{timeout:60000});
  const report=await page.evaluate(mode=>{
   const map=window.referenceMap,referenceLayer=mode==='infrastructure'?'infrastructure-basemap-reference':'rail-basemap-reference';
   const hasReference=Boolean(map.getLayer(referenceLayer)),referenceVisible=hasReference&&map.getLayoutProperty(referenceLayer,'visibility')!=='none';
   return {mode,zoom:map.getZoom(),hasReference,referenceLayer,referenceVisible,reference:referenceVisible?map.queryRenderedFeatures({layers:[referenceLayer]}).map(f=>f.properties.id):[],
    tracks:map.queryRenderedFeatures({layers:[`${mode}-tracks`]}).map(f=>f.properties.id),stations:map.queryRenderedFeatures({layers:['station-provider-dots']}).length,
    status:document.querySelector('#map-status').textContent,error:document.querySelector('#map-status').classList.contains('error')};
  },mode);reports.push({area,provider,background,...report});return report;
 };
 for(const mode of MODES){
  const report=await open(mode);
  assert.ok(report.hasReference,'Detailed zooms need a railway reference independent of the detailed provider');
  if(mode==='infrastructure')for(const id of ['fixture-shanghai-mainline','fixture-shanghai-metro'])assert.ok(report.reference.includes(id),`${mode}: missing ${id}`);
  else assert.equal(report.reference.length,0,`${mode}: verified empty detail does not activate neutral fallback`);
  assert.ok(!report.reference.includes('fixture-road'),'Road geometry must never become rail');
  assert.equal(report.tracks.length,0);assert.ok(report.stations>0,'Station loading alone cannot prove railway loading');
  if(mode==='infrastructure')assert.match(report.status,/reference.*detailed railway data/i);
  else assert.doesNotMatch(report.status,/Only.*reference/i);
 }
 for(const background of ['carto','hybrid'])assert.ok((await open('infrastructure',background)).reference.length>0,`${background} keeps reference rails`);
 assert.equal((await open('infrastructure','satellite')).reference.length,0,'Satellite-only hides railway overlays');
 provider='healthy';
 for(const mode of MODES){const report=await open(mode);assert.ok(report.tracks.length>0,`${mode}: detailed rails must remain above the reference`);assert.doesNotMatch(report.status,/Only.*reference/i);if(mode!=='infrastructure')assert.equal(report.reference.length,0,'healthy provider keeps neutral reference hidden')}
 provider='error';
 for(const mode of MODES){const failed=await open(mode);assert.ok(failed.reference.length>0,`${mode}:403 activates the selected reference`);assert.equal(failed.tracks.length,0);assert.ok(failed.error,'Reference must not conceal a real provider error');}
 area='urban';
 for(const state of ['healthy','empty']) {
  provider=state;
  for(const mode of MODES) {
   for(const zoom of [8,9]) {
    const report=await open(mode,'map',zoom);
    if(mode==='infrastructure')for(const kind of ['light_rail','monorail','tram','funicular'])assert.ok(report.reference.includes(`fixture-${kind}`),`${mode} z${zoom}: ${kind} reference remains visible`);
    else assert.equal(report.reference.length,0,'intentional zoom suppression is not an outage');
    assert.equal(report.tracks.length,0,'Urban detail is intentionally suppressed below z10');
    assert.equal(report.error,false);assert.doesNotMatch(report.status,/unavailable|Only.*reference/i);
   }
   const report=await open(mode,'map',10);
   if(provider==='healthy') {
    for(const kind of ['light_rail','monorail','tram','funicular'])assert.ok(report.tracks.includes(`fixture-${kind}`),`${mode} z10: eligible ${kind} detail`);
    assert.doesNotMatch(report.status,/unavailable|Only.*reference/i);
   }else {assert.equal(report.tracks.length,0);if(mode==='infrastructure')assert.match(report.status,/reference.*detailed railway data/i);else assert.doesNotMatch(report.status,/Only.*reference/i)}
  }
 }
 provider='error';
 for(const zoom of [8,9,10]) {
  const report=await open('infrastructure','map',zoom);
  assert.ok(report.reference.length>0);assert.equal(report.error,true,'Zoom suppression must not hide HTTP 403');
 }
 assert.deepEqual(errors,[]);
 await mkdir('browser-review',{recursive:true});
 await page.screenshot({path:'browser-review/shanghai-rail-reference.png'});
 console.log('Shanghai rail reference:',reports.length,'real-renderer cases passed');
}catch(error){
 const state=page?await readMapRenderState(page):{unavailable:['page not created']};
 await writeFile('browser-review/shanghai-rail-reference-failure.json',JSON.stringify({currentCase,reports,errors,state},null,2));
 throw error;
}finally{
 try{await writeFile('browser-review/shanghai-rail-reference.json',JSON.stringify(reports,null,2));}
 finally{await browser.close()}
}
