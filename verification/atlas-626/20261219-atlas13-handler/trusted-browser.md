# Atlas #626: trusted Chromium touch test on the saved atlas.13 asset

Fixture-only, one map per run, flat WebGL at z16, Chromium 156.0.8078.4 software GPU, loopback with external origins blocked. Stock uses vendor SHA-256 `eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8`. Probe changes only the isolated touch handler in that copy. Single and 1→2→1 gestures returned to the initial finger coordinates; the trusted DOM event log proves contact 1 stayed down during the mixed trace and contact 2 was the one released. Initial dry runs rejected a missing distro Chromium binary, browser-suppressed tap micro-moves, and a trace that actually released contact 1. The accepted run uses the existing headless-shell binary, validates the trusted contact sequence, and separately retains the handler-level tap detail in replay.md.

Both stock negative cases stayed 25 CSS px short before lift and after settling. Both probe cases returned within 0.001 CSS px; both tap arms were unchanged. Synthetic rail remained queryable in all six controls. This is an isolated renderer plus camera fixture, not the installed Atlas application, real tile ownership, paint-image, pinch/globe or physical-device validation. No production or PR change.

Run `CHROMIUM_EXECUTABLE=<absolute-path> node trusted-browser.cjs <vendor.js> <absolute-playwright-module-directory>`.

```javascript
const {chromium}=require(process.argv[3]);
const assert=require('node:assert/strict'), http=require('node:http'), fs=require('node:fs');
const delay=(ms)=>new Promise(r=>setTimeout(r,ms));
const stock=fs.readFileSync(process.argv[2],'utf8');
const marker='_shouldBePrevented(e){return e<(this._map.cooperativeGestures.isEnabled()?2:1)}';
assert.equal(stock.split(marker).length,2);
const pos=stock.indexOf(marker), start=stock.lastIndexOf('class ',pos), end=stock.indexOf('class ',pos);
const handler=stock.slice(start,end);
const orig='this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}',reset='this._active=!1,this._touches={}';
assert.equal(handler.split(orig).length,2);assert.equal(handler.split(reset).length,2);
const probe=stock.slice(0,start)+handler.replace(reset,'this._atlasAcceptedSingle=!1,'+reset).replace(orig,'this._sum._add(l),this._sum.mag()<this._clickTolerance&&!(o.length===1&&n===1&&this._atlasAcceptedSingle)?void 0:(o.length===1&&n===1&&(this._atlasAcceptedSingle=!0),{around:r.div(n),panDelta:l})')+stock.slice(end);
const html=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0} #map{width:100vw;height:100vh;position:relative}canvas{position:absolute;left:0;top:0}#map,.maplibregl-canvas{touch-action:none}</style><div id="map"></div><script src="/map.js"></script><script>
window.events=[]; for(const t of ['touchstart','touchmove','touchend','touchcancel'])document.addEventListener(t,e=>events.push([e.type,e.isTrusted,Array.from(e.touches,t=>[t.identifier,t.clientX,t.clientY])]),true);
window.map=new maplibregl.Map({container:'map',clickTolerance:3, zoom:16,center:[139.77,35.68],renderWorldCopies:false,attributionControl:false,style:{version:8,sources:{r:{type:'geojson',data:{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[[139.765,35.68],[139.775,35.68]]}}}},layers:[{id:'bg',type:'background',paint:{'background-color':'#171717'}},{id:'rail',type:'line',source:'r',paint:{'line-color':'#ff2020','line-width':5}}]}});
window.ready=false;map.once('idle',()=>{window.ready=true;});</script>`;
const server=http.createServer((req,res)=>{res.setHeader('Content-Security-Policy',"default-src 'self' blob: data: 'unsafe-inline'; connect-src 'self' blob:; worker-src 'self' blob:"); if(req.url.startsWith('/map.js')){res.setHeader('Content-Type','application/javascript');res.end(req.headers.referer?.endsWith('/probe')?probe:stock)}else if(req.url==='/stock'||req.url==='/probe'){res.setHeader('Content-Type','text/html');res.end(html)}else{res.statusCode=404;res.end()}});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r)); const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const rows=[];
try{for(const arm of ['stock','probe']) for(const trace of ['single','mixed','tap']){
 const cx=await browser.newContext({viewport:{width:390,height:600},hasTouch:true,isMobile:true});
 try {
 const pg=await cx.newPage(), cd=await cx.newCDPSession(pg); const errors=[]; pg.on('pageerror',x=>errors.push(x.message));await pg.route('**/*',rt=>new URL(rt.request().url()).origin===origin?rt.continue():rt.abort());
 await pg.goto(origin+'/'+arm);await pg.waitForFunction(()=>window.ready,{timeout:15000});const learn=()=>pg.evaluate(()=>({x:map.project([139.77,35.68]).x,rail:map.queryRenderedFeatures(undefined,{layers:['rail']}).length,events:events.slice(),zoom:map.getZoom()}));
 const first=await learn();assert.ok(first.rail>0); const a=x=>({x,y:282,id:1}), b=x=>({x,y:333,id:2}); const send=async(type,...touchPoints)=>{await cd.send('Input.dispatchTouchEvent',{type,touchPoints});await delay(105)};
 await send('touchStart',a(190));if(trace==='tap') await send('touchMove',a(191));else {
 await send('touchMove',a(165));
 if(trace==='mixed'){
  await send('touchStart',a(165),b(124));await send('touchMove',a(155),b(114));await send('touchMove',a(165),b(124));await send('touchEnd',b(124));}
 }await send('touchMove',a(190));const beforeLift=await learn();await delay(310);await send('touchEnd');await delay(350);const final=await learn();
 assert.ok(final.rail>0);assert.ok(!errors.length,errors.join('\n'));console.error(JSON.stringify({arm,trace,final}));assert.ok(final.events.filter(x=>x[1]).length>=(trace==='tap'?2:3),JSON.stringify(final.events));if(trace==='mixed')assert.ok(final.events.some(x=>x[2].length===2)&&final.events.filter(x=>x[0]==='touchend').some(x=>x[2].length===1&&x[2][0][0]===1)&&final.events.filter(x=>x[0]==='touchstart').length===2,JSON.stringify(final.events));
 rows.push({arm,trace,beforeLift:Number((beforeLift.x-first.x).toFixed(4)),final:Number((final.x-first.x).toFixed(4)),rail:final.rail,zoom:final.zoom,events:final.events});
 }finally{await cx.close()}
 }
 console.log(JSON.stringify({browser:browser.version(),rows},null,2));
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
```

Accepted run (stdout SHA-256 `68b6ecf710da85622b4a8dbd5f2b3399af56528385ccc59f8482c666c5a66810`):

```json
{
  "browser": "156.0.8078.4",
  "rows": [
    {
      "arm": "stock",
      "trace": "single",
      "beforeLift": -25,
      "final": -25,
      "rail": 1,
      "zoom": 16,
      "events": [
        [
          "touchstart",
          true,
          [
            [
              1,
              190,
              282
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              165,
              282
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              190,
              282
            ]
          ]
        ],
        [
          "touchend",
          true,
          []
        ]
      ]
    },
    {
      "arm": "stock",
      "trace": "mixed",
      "beforeLift": -25,
      "final": -25,
      "rail": 1,
      "zoom": 16,
      "events": [
        [
          "touchstart",
          true,
          [
            [
              1,
              190,
              282
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              165,
              282
            ]
          ]
        ],
        [
          "touchstart",
          true,
          [
            [
              1,
              165,
              282
            ],
            [
              2,
              124,
              333
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              155,
              282
            ],
            [
              2,
              114,
              333
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              165,
              282
            ],
            [
              2,
              124,
              333
            ]
          ]
        ],
        [
          "touchend",
          true,
          [
            [
              1,
              165,
              282
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              190,
              282
            ]
          ]
        ],
        [
          "touchend",
          true,
          []
        ]
      ]
    },
    {
      "arm": "stock",
      "trace": "tap",
      "beforeLift": 0,
      "final": 0,
      "rail": 2,
      "zoom": 16,
      "events": [
        [
          "touchstart",
          true,
          [
            [
              1,
              190,
              282
            ]
          ]
        ],
        [
          "touchend",
          true,
          []
        ]
      ]
    },
    {
      "arm": "probe",
      "trace": "single",
      "beforeLift": 0,
      "final": 0,
      "rail": 2,
      "zoom": 16,
      "events": [
        [
          "touchstart",
          true,
          [
            [
              1,
              190,
              282
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              165,
              282
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              190,
              282
            ]
          ]
        ],
        [
          "touchend",
          true,
          []
        ]
      ]
    },
    {
      "arm": "probe",
      "trace": "mixed",
      "beforeLift": 0,
      "final": 0,
      "rail": 2,
      "zoom": 16,
      "events": [
        [
          "touchstart",
          true,
          [
            [
              1,
              190,
              282
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              165,
              282
            ]
          ]
        ],
        [
          "touchstart",
          true,
          [
            [
              1,
              165,
              282
            ],
            [
              2,
              124,
              333
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              155,
              282
            ],
            [
              2,
              114,
              333
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              165,
              282
            ],
            [
              2,
              124,
              333
            ]
          ]
        ],
        [
          "touchend",
          true,
          [
            [
              1,
              165,
              282
            ]
          ]
        ],
        [
          "touchmove",
          true,
          [
            [
              1,
              190,
              282
            ]
          ]
        ],
        [
          "touchend",
          true,
          []
        ]
      ]
    },
    {
      "arm": "probe",
      "trace": "tap",
      "beforeLift": 0,
      "final": 0,
      "rail": 2,
      "zoom": 16,
      "events": [
        [
          "touchstart",
          true,
          [
            [
              1,
              190,
              282
            ]
          ]
        ],
        [
          "touchend",
          true,
          []
        ]
      ]
    }
  ]
}
```
