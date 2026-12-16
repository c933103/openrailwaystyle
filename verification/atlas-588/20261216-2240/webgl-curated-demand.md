# #588: WebGL curated overview demand, 22:40 UTC slot

Exact main `0689d079c27b7d13c1b61e8f09c55327e0f439f9`; deployed entry module SHA-256 `637d030962bb052199e907aace26df83fe3c020ca1bde0a93fc2f05bee19fcec`; served MapLibre atlas.12 SHA-256 `2c31b14c4accedfdc629ca6b0dd3cf0139cf8c6167cd6fec79beef27369a781c`. Chromium 156.0.8078.79, software WebGL. The harness invokes the extracted production overview/inspector call sites with a real GeoJSON source, MapLibre worker and placement; camera and layer settings are scripted, source data and provider responses synthetic, inspector state injected. This is not full-app or physical GPU profiling. No ORM or external requests. Counts are adapter calls, not transferred bytes. This does not abort the active shared read or remove caching benefits; it stops the next neighbor lookup after demand is gone.

| Transition | Stock reads when first response settles | Guarded | Stock total | Guarded total |
|---|---:|---:|---:|---:|
| pan-away | 2 | 1 | 2 | 2 |
| detail-threshold | 2 | 1 | 2 | 2 |
| below-overview | 2 | 1 | 2 | 2 |
| hide-stations | 2 | 1 | 2 | 2 |
| language-switch | 3 | 2 | 3 | 2 |
| pan-return-before-reply | 2 | 2 | 2 | 2 |
| inspector-open | 2 | 2 | 2 | 2 |

The first settled frame in each case here means the first queried frame containing the dot; no translated name yet. All reactivated cases still show the right name. An inspector retained its dependency and renamed; a return before the first reply reused the existing read. For language switch, return is not performed, so the discarded old-language read never starts. For the other cancelled cases, reopening the original view restarts exactly the lookup it needs. The fixture isolates the cause: the stock generation guard checks after the async neighbor scan, not before the next read.

Not a shipping change. Need partial overlap (two typed station IDs, mixed old/new demand), source/lifetime change and failure/recovery controls in mounted WebGL, then unify with Canvas without conflating with source publishing or station duplicate identity. Time and byte savings are not yet measured.

Replay: in a scratch directory put exact main `styles/app.mjs` and `styles/station-fallback.mjs` as their basenames, the served `vendor/maplibre-gl-5.24.0-atlas.12.js` under its basename, and project fixture `tests/fixtures/browser-glyphs/0-255.pbf` as `glyph.pbf`. Install project Playwright; use `node probe.cjs` and `CANDIDATE=1 node probe.cjs`. Optionally set CHROMIUM_EXECUTABLE.

## probe.cjs

```js
const fs=require('fs'); const {chromium}=require('playwright');
const app=fs.readFileSync('app.mjs','utf8');
let excerpt=app.slice(app.indexOf('const MAJOR_NAME_ZOOMS'),app.indexOf('let previousTileMode;')).replace('import.meta.url','location.href');
if(process.env.CANDIDATE){
 excerpt=excerpt.replace('async function majorStationName(feature,language){', `let latestOverviewDemand=new Set();
function permitOverviewRead(feature,language,source){
 const selected=currentFeature?.source==='stationMajor'&&!$('details').hidden&&currentFeature.properties?.id===feature.properties.id;
 return ready&&language===settings.language&&source===map.getSource('stationMajor')&&
 (selected||(settings.stations&&settings.background!=='satellite'&&map.getZoom()>=3&&map.getZoom()<7&&latestOverviewDemand.has(feature.id)));
}
async function majorStationName(feature,language,isNeeded=()=>true){`)
 .replace('  const found=await majorNameTile', '  if(!isNeeded())return null;\n  const found=await majorNameTile')
 .replace('  for(const id of identities)', '  if(!isNeeded())return null;\n  for(const id of identities)')
 .replace('  // Publish locations immediately', '  latestOverviewDemand=new Set(wanted.map(f=>f.id));\n  // Publish locations immediately')
 .replace('wanted.map(f=>majorStationName(f,language).catch', 'wanted.map(f=>majorStationName(f,language,()=>permitOverviewRead(f,language,source)).catch');
}
const fallback=fs.readFileSync(process.env.ATLAS_FALLBACK || 'station-fallback.mjs','utf8').match(/export function shouldRefreshCuratedStationSource\([\s\S]*?\n\}/)[0].slice(7);
(async()=>{
const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--disable-dev-shm-usage','--disable-background-networking']});
try{
const p=await b.newPage({viewport:{width:660,height:470}});
let extra=[],errors=[];
p.on('pageerror',e=>errors.push(String(e)));
await p.route('**/*',r=>{
 const path=new URL(r.request().url()).pathname;
 if(path==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><div id="map" style="width:640px;height:450px"></div>'});
 if(path.endsWith('/0-255.pbf'))return r.fulfill({contentType:'application/x-protobuf',body:fs.readFileSync('glyph.pbf')});
 extra.push(r.request().url()); return r.abort();
});
await p.goto('http://127.0.0.1:38879/');
await p.addScriptTag({path:'maplibre-gl-5.24.0-atlas.12.js'});
const results=await p.evaluate(async ({excerpt,fallback,candidate})=>{
const check=(pass,ctx)=>{if(!pass)throw Error(JSON.stringify(ctx));};
const pause=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
const until=async (test,msg)=>{for(let i=0;i<90;i++){const r=test();if(r)return r; await pause();}throw Error(JSON.stringify(msg()));};
const g=(features)=>({type:'FeatureCollection',features});
const feature={type:'Feature',id:1,geometry:{type:'Point',coordinates:[0,0]},properties:{tier:3,id:'node-1',name:'Base'}};
const cases=[];
for(const kind of ['pan-away','detail-threshold','below-overview','hide-stations','language-switch','pan-return-before-reply','inspector-open']){
 const reads=[],details=[];
 const map=new maplibregl.Map({container:'map',attributionControl:false,center:[0,0],zoom:5.5,style:{version:8,glyphs:location.origin+'/{fontstack}/{range}.pbf',sources:{stationMajor:{type:'geojson',data:g([])}},layers:[
 {id:'dots',type:'circle',source:'stationMajor',paint:{'circle-radius':4}},
 {id:'names',minzoom:3,type:'symbol',source:'stationMajor',layout:{'text-field':['get','atlas_name'],'text-size':15,'text-offset':[0,1.2],'text-allow-overlap':true}}]}});
 await new Promise((resolve,reject)=>{map.once('load',resolve);map.once('error',e=>reject(e.error));});
 const settings={stations:true,background:'map',language:'en'};
 const snap=(layer)=>map.queryRenderedFeatures({layers:[layer]}).map(f=>f.properties.atlas_name);
 const lookup=Promise.resolve({readTile:items=>({layers:[{length:items.length,feature:i=>({properties:items[i]})}]})});
 const f=new Function('map','settings','labels','read','feature','details',fallback+'\n'+excerpt+
 "\nlet ready=true, currentFeature;const $=()=>({hidden:false}), rareHanBlocks=()=>{};const showDetails=o=>details.push(o.properties.atlas_name);"+
 "\nstationTileFor=read;stationTileURL='fixture/{z}/{x}/{y}';majorStationData={type:'FeatureCollection',features:[feature]};"+
 "\nreturn {updateMajorStations,inspect:()=>{currentFeature={source:'stationMajor',properties:{...feature.properties}};renameOpenMajorStation()}};")(
 map,settings,lookup,(url,language)=>new Promise(resolve=>reads.push({url,language,resolve,done:false})),feature,details);
 const move=(center,zoom)=>{map.jumpTo({center:[center,0],zoom});f.updateMajorStations();};
 const getlog=()=>reads.map(({url,language,done})=>({url,language,done}));
 const release=(lang,x,value)=>{
  const item=reads.find(r=>r.language===lang&&r.url===`fixture/8/${x}/128`&&!r.done);
  check(item,{kind,lang,x,reads:getlog()});item.done=true;
  item.resolve(value?[{id:'node-1',name:value,atlas_name:value}]:[]);
 };
 f.updateMajorStations();
 await until(()=>snap('dots').length>0,()=>({kind,stage:'first marker',reads:getlog()}));
 check(snap('names').length===0,{kind,stage:'first marker no name',names:snap('names')});
 if(kind==='pan-away')move(25,5.5);
 if(kind==='detail-threshold')move(0,7.05);
 if(kind==='below-overview')move(0,2.95);
 if(kind==='hide-stations'){settings.stations=false; map.setLayoutProperty('dots','visibility','none');map.setLayoutProperty('names','visibility','none'); f.updateMajorStations();}
 if(kind==='language-switch'){settings.language='ja';f.updateMajorStations();}
 if(kind==='pan-return-before-reply'){move(25,5.5);await pause();move(0,5.5);}
 if(kind==='inspector-open'){f.inspect();move(25,5.5);}
 await pause();
 release('en',128,null);await pause();
 const abandoned=candidate&&!['pan-return-before-reply','inspector-open'].includes(kind);
 const late=()=>reads.some(r=>r.language==='en'&&r.url==='fixture/8/129/128');
 check(late()!==abandoned,{kind,stage:'only demand can continue after miss',reads:getlog()});
 const afterFirst=getlog();
 if(!abandoned){release('en',129,'Alpha en');await pause();}
 if(kind==='language-switch'){
  check(!snap('names').includes('Alpha en'),{kind,stage:'no obsolete names',names:snap('names')});
  release('ja',128,'Alpha ja');
  await until(()=>snap('names').includes('Alpha ja'),()=>({kind,stage:'current language draw',names:snap('names')}));
 }else if(kind==='inspector-open') {
  await until(()=>details.includes('Alpha en'),()=>({kind,stage:'inspector updated',details}));
 }else if(kind==='pan-return-before-reply'){
  await until(()=>snap('names').includes('Alpha en'),()=>({kind,stage:'return draw',names:snap('names')}));
 }else{
  check(!snap('names').includes('Alpha en'),{kind,stage:'no obsolete draw',names:snap('names')});
  settings.stations=true;map.setLayoutProperty('dots','visibility','visible');map.setLayoutProperty('names','visibility','visible');
  move(0,5.5);
  if(abandoned){await until(late,()=>({kind,stage:'renewed demand',reads:getlog()}));release('en',129,'Alpha en');}
  await until(()=>snap('names').includes('Alpha en'),()=>({kind,stage:'return draw',names:snap('names')}));
 }
 cases.push({kind,firstFrame:{marker:true,translatedName:false},afterFirst,finalReads:getlog(),renderedNames:snap('names'),details});map.remove();
}
return cases;
},{excerpt,fallback,candidate:!!process.env.CANDIDATE});
if(extra.length||errors.length) throw Error(JSON.stringify({extra,errors}));
console.log(JSON.stringify({renderer:'MapLibre atlas.12; SwiftShader real WebGL',chromium:b.version(),unexpectedRequests:extra,results},null,2));
}finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
```

## stock.json

```json
{
  "renderer": "MapLibre atlas.12; SwiftShader real WebGL",
  "chromium": "156.0.8078.79",
  "unexpectedRequests": [],
  "results": [
    {
      "kind": "pan-away",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": false
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha en"
      ],
      "details": []
    },
    {
      "kind": "detail-threshold",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": false
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha en"
      ],
      "details": []
    },
    {
      "kind": "below-overview",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": false
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha en"
      ],
      "details": []
    },
    {
      "kind": "hide-stations",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": false
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha en"
      ],
      "details": []
    },
    {
      "kind": "language-switch",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/128/128",
          "language": "ja",
          "done": false
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": false
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/128/128",
          "language": "ja",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha ja"
      ],
      "details": []
    },
    {
      "kind": "pan-return-before-reply",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": false
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha en"
      ],
      "details": []
    },
    {
      "kind": "inspector-open",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": false
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [],
      "details": [
        "Alpha en"
      ]
    }
  ]
}
```

## candidate.json

```json
{
  "renderer": "MapLibre atlas.12; SwiftShader real WebGL",
  "chromium": "156.0.8078.79",
  "unexpectedRequests": [],
  "results": [
    {
      "kind": "pan-away",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha en"
      ],
      "details": []
    },
    {
      "kind": "detail-threshold",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha en"
      ],
      "details": []
    },
    {
      "kind": "below-overview",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha en"
      ],
      "details": []
    },
    {
      "kind": "hide-stations",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha en"
      ],
      "details": []
    },
    {
      "kind": "language-switch",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/128/128",
          "language": "ja",
          "done": false
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/128/128",
          "language": "ja",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha ja"
      ],
      "details": []
    },
    {
      "kind": "pan-return-before-reply",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": false
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [
        "Alpha en"
      ],
      "details": []
    },
    {
      "kind": "inspector-open",
      "firstFrame": {
        "marker": true,
        "translatedName": false
      },
      "afterFirst": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": false
        }
      ],
      "finalReads": [
        {
          "url": "fixture/8/128/128",
          "language": "en",
          "done": true
        },
        {
          "url": "fixture/8/129/128",
          "language": "en",
          "done": true
        }
      ],
      "renderedNames": [],
      "details": [
        "Alpha en"
      ]
    }
  ]
}
```

