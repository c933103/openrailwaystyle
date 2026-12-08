// Boundary/overlap regression with the real renderer and production polar bundle.
// Ordinary-side GeoJSON and cap-side static tiles describe the same synthetic
// features. No provider requests, acquisition or geographic coverage claim.
import {readPackagedMapLibreAssets} from './packaged-maplibre-fixture.mjs';
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {png} from './polar-depth.mjs';
import {POLAR_SATELLITE} from './polar-satellite.mjs';
import {detailTiles} from './polar-features.mjs';
import {CAP_RADIUS, MERCATOR_LIMIT, encodeLine, toPolar} from '../styles/polar.mjs';

const world=JSON.parse(await readFile(new URL('../styles/world.style.json',import.meta.url),'utf8'));
const ids=['background','water','context-transport-airport-area','building-footprints','building-outlines','context-transport-airport-runways','waterway','road-local'];
const {script:mapLibreScript}=await readPackagedMapLibreAssets();
const browser=await launchBrowser();
const receipts=[];
try {
  for(const cap of ['north','south']) {
    const sign=cap==='north'?1:-1, edge=MERCATOR_LIMIT, cameraZoom=15+Math.log2(Math.cos(MERCATOR_LIMIT*Math.PI/180));
    const ring=(west,east,lo,hi)=>[[west,sign*lo],[east,sign*lo],[east,sign*hi],[west,sign*hi],[west,sign*lo]];
    const apron=ring(-0.08,0.08,edge-0.016,edge+0.016), building=ring(-0.04,0.04,edge-0.012,edge+0.012);
    const strip=lon=>[[lon,sign*(edge-0.016)],[lon,sign*(edge+0.016)]];
    const geo=points=>points.map(([lon,lat])=>({lon,lat}));
    const details=detailTiles(cap,[
      {type:'way',id:1,tags:{aeroway:'apron'},geometry:geo(apron)},
      {type:'way',id:2,tags:{building:'yes'},geometry:geo(building)},
      {type:'way',id:3,tags:{waterway:'stream'},geometry:geo(strip(0))},
      {type:'way',id:4,tags:{highway:'service'},geometry:geo(strip(0.02))},
      {type:'way',id:5,tags:{aeroway:'taxiway'},geometry:geo(strip(0))},
    ]);
    const clip=points=>points.map(([lon,lat])=>[lon,sign*Math.min(edge,Math.abs(lat))]);
    const features=[['apron',apron,'Polygon'],['building',building,'Polygon'],['runway',strip(0),'LineString'],['taxiway',strip(0),'LineString'],['waterway',strip(0),'LineString'],['road',strip(0.02),'LineString']]
      .map(([kind,points,type])=>({type:'Feature',properties:{kind,class:kind==='waterway'?'stream':kind==='road'?'service':kind},geometry:{type,coordinates:type==='Polygon'?[clip(points)]:clip(points)}}));
    const data=new Map([
      [`${cap}-index.json`,{cap,radius:CAP_RADIUS,units:{metric:[]},carto:{from:10,n:4,tiles:[...details.keys()]}}],
      [`${cap}-metric-0-0-0.json`,{lines:[[-100,1,...encodeLine(strip(0).map(point=>toPolar(cap,point)))],[100,1,...encodeLine(strip(0.04).map(point=>toPolar(cap,point)))]]}],
      [`${cap}-features.json`,{water:[],iceShelves:[],places:[],runways:[encodeLine(strip(0).map(point=>toPolar(cap,point)).map(([x,y])=>[x,sign===1?Math.max(y,-CAP_RADIUS):Math.min(y,CAP_RADIUS)]))]}],
      ...[...details].map(([key,value])=>[`${cap}-carto-${key}.json`,value]),
    ]);
    const layers=world.layers.filter(layer=>ids.includes(layer.id)).map(layer=>{
      const copy={id:layer.id,type:layer.type,paint:structuredClone(layer.paint),minzoom:layer.minzoom,maxzoom:layer.maxzoom,layout:structuredClone(layer.layout)};
      if(copy.type!=='background'){
        copy.source='fixture';
        // Roads keep the authored class filter: both renderers must decide it.
        if(copy.id==='road-local'){copy.filter=structuredClone(layer.filter);copy.metadata=structuredClone(layer.metadata);return copy;}
        const kinds={'water':[],'context-transport-airport-area':['apron'],'building-footprints':['building'],'building-outlines':['building'],'context-transport-airport-runways':['runway','taxiway'],'waterway':['waterway']};
        copy.filter=['in',['get','kind'],['literal',kinds[copy.id]]];
      }
      return copy;
    });
    const page=await browser.newPage({viewport:{width:1000,height:800}}), errors=[], warnings=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='warning')warnings.push(message.text());});
    const satellitePixels=new Uint8Array(1024*1024*3);for(let i=0;i<satellitePixels.length;i+=3)satellitePixels[i]=255;
    const satellitePng=png(1024,1024,satellitePixels);
    await page.route('**/parity-fixture/**',route=>{
      if(route.request().url().endsWith('-satellite.jpg'))return route.fulfill({contentType:'image/png',body:satellitePng});
      const value=data.get(new URL(route.request().url()).pathname.split('/').at(-1));
      return route.fulfill({status:value?200:404,contentType:'application/json',body:JSON.stringify(value||{})});
    });
    const style={version:8,transition:{duration:0,delay:0},projection:{type:'globe'},sources:{fixture:{type:'geojson',data:{type:'FeatureCollection',features},tolerance:0,maxzoom:22}},layers};
    await page.route('**/polar-parity.html',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><body style="margin:0"><div id="map" style="width:100vw;height:100vh"></div>
      <script src="${mapLibreScript}"></script><script type="module">
      import {PolarLayer} from './vendor/polar-layer.js';
      import {allowPolarCentres} from './globe-drag.mjs';
      window.background='map';window.terrain=false;
      const map=window.map=new maplibregl.Map({container:'map',center:[0,0],zoom:2,style:${JSON.stringify(style)},canvasContextAttributes:{preserveDrawingBuffer:true}});
      allowPolarCentres(map,maplibregl.LngLat,()=>1);
      map.on('load',()=>{const layer=window.layer=new PolarLayer({data:new URL('./parity-fixture/',location.href),units:()=> 'metric',relief:()=>window.terrain,palette:()=>window.background,imagery:()=>['satellite','hybrid'].includes(window.background)});map.addLayer(layer);map.jumpTo({center:[0,${sign*edge}],zoom:${cameraZoom}});});
      // Filters/data-driven paint rebuild ordinary source buckets in workers.
      // The first redraw can still contain the preceding filter's geometry;
      // require native source/style settlement before exact pixel sampling.
      window.frame=()=>new Promise(resolve=>{map.once('idle',()=>{map.getCanvas().getContext('webgl2').finish();resolve();});map.triggerRepaint();});
      window.pixel=point=>{const gl=map.getCanvas().getContext('webgl2'),at=map.project(point),out=new Uint8Array(4);gl.readPixels(Math.round(at.x),gl.drawingBufferHeight-1-Math.round(at.y),1,1,gl.RGBA,gl.UNSIGNED_BYTE,out);return [...out];};
      </script>`}));
    await page.goto('http://127.0.0.1:4173/polar-parity.html');
    await page.waitForFunction(()=>window.layer&&[...window.layer.tiles.values()].some(tile=>!tile.loading&&!tile.failed)&&window.map.isSourceLoaded('fixture')).catch(async error=>{
      console.log(await page.evaluate(()=>({zoom:window.map?.getZoom(),center:window.map?.getCenter(),projection:window.map?.getProjection(),broken:window.layer?.broken,keys:[...window.layer?.tiles?.keys()||[]],visible:window.layer?.visible()})));
      console.log(errors,warnings);throw error;
    });
    await page.evaluate(()=>new Promise(resolve=>{window.map.once('idle',resolve);window.map.triggerRepaint();}));
    await page.evaluate(()=>window.frame());
    await mkdir('browser-review',{recursive:true});
    await page.screenshot({path:`browser-review/polar-boundary-${cap}-authored.png`});
    // Preserve the actual authored zoom limits: a ground zoom near 15 at
    // the boundary is only camera zoom 11.46, below footprints/outlines.
    await page.evaluate(()=>{
      const layer=window.layer,fill=layer.fill.bind(layer),line=layer.line.bind(layer);
      window.buildingDraws=0;window.outlineDraws=0;
      layer.fill=(mesh,...args)=>{if([...layer.tiles.values()].some(tile=>tile.buildings===mesh))window.buildingDraws++;return fill(mesh,...args);};
      layer.line=(mesh,...args)=>{if([...layer.tiles.values()].some(tile=>tile.buildingOutlines===mesh))window.outlineDraws++;return line(mesh,...args);};
    });
    await page.evaluate(()=>window.frame());
    const visibility=await page.evaluate(()=>({building:window.buildingDraws,outline:window.outlineDraws,
      ordinary:window.map.queryRenderedFeatures({layers:['building-footprints','building-outlines']}).length,
      fine:[...window.layer.tiles.values()].some(tile=>tile.detailed)}));
    assert.deepEqual(visibility,{building:0,outline:0,ordinary:0,fine:true},`${cap}: camera thresholds hide both renderers while fine data remains available`);
    receipts.push({cap,label:'authored camera zoom thresholds',visibility});
    // MapLibre's default globe becomes Mercator before camera zoom 13.
    // After checking the unmodified authored thresholds above, lower the two
    // fixture layers through the public API to exercise genuine overlapping
    // globe geometry and propagation of in-session visibility changes.
    await page.evaluate(()=>{window.map.setLayerZoomRange('building-footprints',10);window.map.setLayerZoomRange('building-outlines',10);});
    await page.evaluate(()=>window.frame());
    // Opaque diagnostic colours isolate ordering from the authored palette's
    // subtle blends. Interior fill/line pixels must equal exact RGBA bytes.
    await page.evaluate(()=>{
      const paint=(id,values)=>{for(const [key,value]of Object.entries(values))window.map.setPaintProperty(id,key,value);};
      paint('background',{'background-color':'#f2f1e9'});paint('water',{'fill-color':'#f2f1e9'});
      paint('context-transport-airport-area',{'fill-color':'#00ff00','fill-opacity':1});
      paint('building-footprints',{'fill-color':'#ff0000','fill-opacity':1});
      paint('building-outlines',{'line-opacity':0});
      paint('context-transport-airport-runways',{'line-color':['case',['==',['get','class'],'runway'],'#0000ff','#00ffff'],'line-opacity':['case',['==',['get','class'],'taxiway'],0,1],'line-width':12});
      paint('waterway',{'line-color':'#ffff00','line-opacity':0,'line-width':12});
      // Near the centre the two projections differ by a few pixels; a wide
      // stroke keeps that pre-existing offset out of the comparison.
      paint('road-local',{'line-color':'#ff00ff','line-opacity':1,'line-width':120});
    });
    await page.evaluate(()=>window.frame());
    await page.screenshot({path:`browser-review/polar-boundary-${cap}-overlaps.png`});
    const check=async(lon,expected,label)=>{
      const pixels=await page.evaluate(({lon,sign,edge})=>[-0.004,0.004].map(delta=>window.pixel([lon,sign*(edge+delta)])),{lon,sign,edge});
      for(const [i,pixel] of pixels.entries())assert.deepEqual(pixel,expected,`${cap} ${label}: ${i?'cap':'ordinary'} side of ${sign*edge}, pixels ${JSON.stringify(pixels)}`);
      receipts.push({cap,label,pixels});
    };
    await check(0.055,[0,255,0,255],'apron');
    await check(0.02,[255,0,0,255],'building where the authored road range hides the service road');
    // A classified polar service road follows road-local exactly like the
    // ordinary basemap road: same filter, colour, width and order over aprons.
    await page.evaluate(()=>window.map.setLayerZoomRange('road-local',10));
    await page.evaluate(()=>window.frame());
    await check(0.015,[255,0,255,255],'service road over building');
    await page.evaluate(()=>window.map.setLayerZoomRange('road-local',12));
    await page.evaluate(()=>window.frame());
    await check(-0.02,[255,0,0,255],'building over apron');
    await check(0,[0,0,255,255],'runway over building and apron');
    await page.evaluate(()=>window.map.setPaintProperty('context-transport-airport-runways','line-opacity',['case',['==',['get','class'],'taxiway'],1,0]));
    await page.evaluate(()=>window.frame());
    await check(0,[0,255,255,255],'taxiway visible while runway is hidden by feature opacity');
    await page.evaluate(()=>{window.map.setPaintProperty('context-transport-airport-runways','line-opacity',1);window.map.setFilter('context-transport-airport-runways',['==',['get','class'],'runway']);});
    await page.evaluate(()=>window.frame());
    await check(0,[0,0,255,255],'runway-only class filter');
    await page.evaluate(()=>window.map.setFilter('context-transport-airport-runways',['==',['get','class'],'taxiway']));
    await page.evaluate(()=>window.frame());
    await check(0,[0,255,255,255],'taxiway-only class filter');
    await page.evaluate(()=>window.map.setFilter('context-transport-airport-runways',['==','class','runway']));
    await page.evaluate(()=>window.frame());
    await check(0,[0,0,255,255],'legacy runway-only property filter');
    await page.evaluate(()=>window.map.setFilter('context-transport-airport-runways',['==','class','taxiway']));
    await page.evaluate(()=>window.frame());
    await check(0,[0,255,255,255],'legacy taxiway-only property filter');
    await page.evaluate(()=>window.map.setFilter('context-transport-airport-runways',['in',['get','kind'],['literal',['runway','taxiway']]]));
    await page.evaluate(()=>{
      window.map.setPaintProperty('context-transport-airport-runways','line-opacity',0);
      window.map.setPaintProperty('building-outlines','line-color','#00ffff');
      window.map.setPaintProperty('building-outlines','line-width',8);
      window.map.setPaintProperty('building-outlines','line-opacity',1);
    });
    await page.evaluate(()=>window.frame());
    await check(0,[255,0,0,255],'tile cut inside building has no outline seam');
    await page.evaluate(()=>{window.map.setPaintProperty('building-outlines','line-opacity',0);window.map.setPaintProperty('context-transport-airport-runways','line-opacity',['case',['==',['get','class'],'taxiway'],0,1]);});
    await page.evaluate(()=>window.map.setPaintProperty('context-transport-airport-runways','line-color','#cc33ff'));
    await page.evaluate(()=>window.frame());
    await check(0,[204,51,255,255],'live runway paint change');
    await page.evaluate(()=>window.map.setPaintProperty('waterway','line-opacity',1));
    await page.evaluate(()=>window.frame());
    await check(0,[255,255,0,255],'waterway over building and runway');
    await page.evaluate(()=>{window.map.setLayoutProperty('context-transport-airport-runways','visibility','none');window.map.moveLayer('waterway','building-footprints');});
    await page.evaluate(()=>window.frame());
    await check(0,[255,0,0,255],'live layer order change');
    await page.evaluate(()=>{window.map.setLayoutProperty('context-transport-airport-runways','visibility','none');window.map.setLayoutProperty('context-transport-airport-area','visibility','none');});
    await page.evaluate(()=>window.frame());
    await check(0,[255,0,0,255],'transport off');
    await page.evaluate(()=>{window.map.removeLayer('building-footprints');window.map.removeLayer('building-outlines');});
    await page.evaluate(()=>window.frame());
    await check(0,[255,255,0,255],'removed buildings reveal waterway');
    await page.evaluate(()=>window.map.removeLayer('waterway'));
    await page.evaluate(()=>window.frame());
    await check(0,[242,241,233,255],'removed waterway stays hidden');
    await page.screenshot({path:`browser-review/polar-boundary-${cap}-diagnostic.png`});
    for(const mode of ['satellite','hybrid']){
      await page.evaluate(mode=>{window.background=mode;},mode);await page.evaluate(()=>window.frame());
      const pixel=await page.evaluate(({sign,edge})=>window.pixel([0,sign*(edge+0.004)]),{sign,edge});
      assert.deepEqual(pixel,cap==='north'?[5,22,43,255]:[230,238,245,255],`${cap} ${mode} terrain fallback`);
      if(mode==='hybrid')await page.waitForFunction(()=>[...window.layer.tiles.values()].some(tile=>tile.detailed&&!tile.loading&&!tile.failed));
      assert.equal(await page.evaluate(()=>[...window.layer.tiles.values()].some(tile=>tile.detailed)),mode==='hybrid');
    }
    await page.evaluate(({cap,info})=>{window.layer.caps[cap].index.satellite=info;window.background='satellite';window.map.triggerRepaint();},{cap,info:{...POLAR_SATELLITE,projection:cap==='north'?'EPSG:3413':'EPSG:3031'}});
    await page.waitForFunction(cap=>Boolean(window.layer.caps[cap].satellite),cap);
    await page.evaluate(()=>window.frame());
    assert.deepEqual(await page.evaluate(({sign,edge})=>window.pixel([0,sign*(edge+0.004)]),{sign,edge}),[255,0,0,255],`${cap} optional satellite texture renders`);
    // Real framebuffer deltas must show faint coarse seabed contours and
    // Antarctic surface contours; the north land pass remains absent.
    const samples=()=>page.evaluate(({sign,edge})=>[0,0.04].map(lon=>{
      const point=window.map.project([lon,sign*(edge+0.004)]),gl=window.map.getCanvas().getContext('webgl2'),pixels=new Uint8Array(5*5*4);
      gl.readPixels(Math.round(point.x)-2,gl.drawingBufferHeight-1-Math.round(point.y)-2,5,5,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return [...pixels];
    }),{sign,edge});
    await page.evaluate(()=>{window.terrain=false;});await page.evaluate(()=>window.frame());const plain=await samples();
    await page.evaluate(cap=>{window.layer.caps[cap].index.units.metric=[{n:1,tiles:['0-0']}];window.terrain=true;window.map.triggerRepaint();},cap);
    await page.waitForFunction(cap=>{const t=window.layer.tiles.get(cap+'-metric-0-0-0');return t&&!t.loading&&!t.failed;},cap);
    await page.evaluate(()=>window.frame());const outlined=await samples();
    for(let i=0;i<2;i++){
      const delta=outlined[i].map((v,j)=>Math.abs(v-plain[i][j]));
      if(i===0||cap==='south'){
        assert.ok(delta.some(v=>v>1),`${cap}: ${i?'surface':'seabed'} contour changes visible pixels`);
        assert.ok(Math.max(...delta)<=64,`${cap}: contour opacity stays at most 0.25`);
      }else assert.deepEqual(outlined[i],plain[i],'north land contour is absent in Satellite');
    }
    await page.evaluate(({sign,edge})=>{window.background='map';window.map.jumpTo({center:[0,sign*edge],zoom:4+Math.log2(Math.cos(edge*Math.PI/180))});},{sign,edge});
    await page.evaluate(()=>window.frame());
    assert.equal(await page.evaluate(()=>window.layer.broken||false),false);
    await page.screenshot({path:`browser-review/polar-boundary-${cap}-low.png`});
    assert.deepEqual(errors,[]);assert.ok(!warnings.some(w=>w.includes('Polar caps not drawn')),warnings.join('\n'));
    console.log(`PASS ${cap}: exact overlap pixels either side of 85.05°, live paint/order, transport, imagery, low/detail zoom`);
    await page.close();
  }
  await writeFile('browser-review/polar-boundary.json',JSON.stringify(receipts,null,2)+'\n');
} finally {await browser.close();}
