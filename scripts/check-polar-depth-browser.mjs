// First-party, fixture-only WebGL acceptance for polar bathymetry. Real
// production shader + polar depth PNG; zero public-provider requests.
// Both poles, four sea-depth palette anchors, missing/hidden style and Carto.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {DEPTH_COLOURS, depthColour} from '../styles/bathymetry.mjs';
import {CAP_RADIUS, POLAR_DEPTH_FORMAT} from '../styles/polar.mjs';
import {png, encodePolarDepth} from './polar-depth.mjs';
import {depthFixturePng} from './bathymetry-browser-fixture.mjs';
const demPng=depthFixturePng(10,0).toString('base64');

const stateProbe=process.env.ATLAS_POLAR_DEPTH_STATE_PROBE==='1';
const browser=await launchBrowser();
try {
  probe: for(const cap of stateProbe?['north']:['south','north']) for(const depth of stateProbe?[3000]:[20,3000]) {
    const page=await browser.newPage({viewport:{width:1000,height:700}});
    const errors=[],warnings=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='warning')warnings.push(m.text());});
    const size=9, x0=-CAP_RADIUS-20, step=(2*CAP_RADIUS+40)/(size-1);
    const relief={x0,step,size};
    const index={cap,radius:CAP_RADIUS,units:{metric:[]},relief,
      depth:{...relief,format:POLAR_DEPTH_FORMAT,maxDepth:DEPTH_COLOURS.at(-1)[0]}};
    const image=png(size,size,encodePolarDepth({cols:size,rows:size,values:new Float32Array(size*size).fill(-depth)}));
    await page.route('**/depth-fixture/**',route=>{
      const name=new URL(route.request().url()).pathname.split('/').at(-1);
      requests.push(name);
      if(name===cap+'-depth.png')return route.fulfill({status:200,contentType:'image/png',body:image});
      if(name===cap+'-index.json')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(index)});
      if(name===cap+'-features.json')return route.fulfill({status:200,contentType:'application/json',
        body:JSON.stringify({water:[],iceShelves:[],runways:[],places:[]})});
      return route.fulfill({status:404,body:'not available'});
    });
    const sign=cap==='north'?1:-1, latitude=sign*88.5;
    await page.route('**/polar-depth-check.html',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><body style="margin:0"><div id="map" style="height:100vh;width:100vw"></div>
      <script src="vendor/maplibre-gl-5.24.0-atlas.5.js"></script><script type="module">
      import {PolarLayer} from './vendor/polar-layer.js';
      import {allowPolarCentres,zoomForLatitude} from './globe-drag.mjs';
      import {syncTerrain3D,syncHighPitchTileBudget} from './terrain-3d.mjs';
      const dem=Uint8Array.from(atob('${demPng}'),c=>c.charCodeAt(0)).buffer;
      maplibregl.addProtocol('atlas-terrain',async()=>({data:dem.slice(0)}));
      window.zoomForLatitude=zoomForLatitude;
      window.background='map';window.draws=0;
      const map=window.map=new maplibregl.Map({container:'map',center:[0,0],zoom:2,maxPitch:85,maxTileCacheSize:96,
        projection:{type:'globe'},style:{version:8,projection:{type:'globe'},sources:{
          terrain3d:{type:'raster-dem',tiles:['atlas-terrain://{z}/{x}/{y}'],tileSize:256,encoding:'terrarium',maxzoom:14},
          empty:{type:'geojson',data:{type:'FeatureCollection',features:[]}}},
          layers:[{id:'background',type:'background',paint:{'background-color':'#f2f1e9'}},
            {id:'water',type:'fill',source:'empty',paint:{'fill-color':'#bfd8e0'}},
            // A visibility-only stand-in; the custom layer itself carries
            // the real bathymetry pixels and no raster tile is downloaded.
            {id:'terrain-bathymetry',type:'fill',source:'empty',paint:{'fill-color':'#ffffff'}}]},
          canvasContextAttributes:{preserveDrawingBuffer:true}});
      allowPolarCentres(map,maplibregl.LngLat,()=>1);
      // Record the natural painter order only in the opt-in probe, not in
      // the normal pixel acceptance checks. Avoid per-layer GPU readbacks:
      // samples are taken once per completed frame in the default framebuffer.
      if(${stateProbe}){
        const painter=map.painter, renderLayer=painter.renderLayer;
        const gl=map.getCanvas().getContext('webgl2');
        const selected=new Set(['background','water','terrain-bathymetry']);
        let capture=null;
        const depth=()=>({test:gl.isEnabled(gl.DEPTH_TEST),write:gl.getParameter(gl.DEPTH_WRITEMASK),
          func:gl.getParameter(gl.DEPTH_FUNC),defaultFramebuffer:gl.getParameter(gl.FRAMEBUFFER_BINDING)===null,
          terrain:Boolean(map.getTerrain()),rtt:Boolean(painter.renderToTexture),pass:painter.renderPass});
        const observe=(kind,layer)=>{if(capture&&capture.steps.length<42)capture.steps.push({kind,layer,...depth()});};
        painter.renderLayer=function(renderer,source,layer,...args){
          const track=capture&&(selected.has(layer?.id)||layer?.type==='custom');
          if(track)observe('enter',layer.id);
          try{return renderLayer.call(this,renderer,source,layer,...args);}
          finally{if(track)observe('leave',layer.id);}
        };
        const objects=new WeakMap();
        let nextId=0;
        const id=value=>{
          if(!value)return null;
          if(!objects.has(value))objects.set(value,++nextId);
          return objects.get(value);
        };
        const projectionSummary=p=>p?{
          transition:p.projectionTransition,clipPlane:Array.from(p.clippingPlane??[]),
          tile:Array.from(p.tileMercatorCoords??[]),matrix:Array.from(p.mainMatrix??[]),fallback:Array.from(p.fallbackMatrix??[])
        }:null;
        const capSummary=state=>state?{index:!!state.index?.depth,ready:!!state.depth,
          loading:!!state.depthLoading,failed:!!state.depthFailed,texture:id(state.depth),
          mesh:id(state.reliefMesh)}:null;
        const drawState=()=>({range:[...gl.getParameter(gl.DEPTH_RANGE)],
          stencil:gl.isEnabled(gl.STENCIL_TEST),scissor:gl.isEnabled(gl.SCISSOR_TEST),
          scissorBox:[...gl.getParameter(gl.SCISSOR_BOX)],colourMask:[...gl.getParameter(gl.COLOR_WRITEMASK)],
          viewport:[...gl.getParameter(gl.VIEWPORT)],program:id(gl.getParameter(gl.CURRENT_PROGRAM)),
          activeTexture:gl.getParameter(gl.ACTIVE_TEXTURE),boundTexture:id(gl.getParameter(gl.TEXTURE_BINDING_2D))});
        window.observePolarCallback=(kind,read)=>{
          if(capture&&capture.callbacks.length<24)capture.callbacks.push({kind,...depth(),...read()});
        };
        // Observe nested lazy terrain work only while the original visibility
        // sampler is on the stack. Count repeated queries without storing one
        // record per sample, and observe actual painter draws separately.
        let sampling=null;
        const dirty=()=>({depthDirty:painter.terrainFacilitator?.depthDirty??null,
          coordsDirty:painter.terrainFacilitator?.coordsDirty??null});
        for(const method of ['maybeDrawDepth','maybeDrawCoords']){
          const original=painter[method];
          if(typeof original!=='function')throw new Error('Missing terrain painter gate: '+method);
          painter[method]=function(...args){
            if(sampling)sampling.gates[method]++;
            return original.apply(this,args);
          };
        }
        for(const method of ['terrainDepth','terrainCoords']){
          const original=painter.drawFunctions?.[method];
          if(typeof original!=='function')throw new Error('Missing terrain painter draw: '+method);
          painter.drawFunctions[method]=function(...args){
            if(!sampling)return original.apply(this,args);
            const record=sampling.draws[method];
            record.count++;
            if(record.count!==1)return original.apply(this,args);
            const snapshot=()=>({...depth(),range:[...gl.getParameter(gl.DEPTH_RANGE)],...dirty()});
            record.before=snapshot();
            try{return original.apply(this,args);}
            finally{record.after=snapshot();}
          };
        }
        window.wrapPolarVisibility=layer=>{
          const visible=layer.visible;
          layer.visible=function(...args){
            if(!capture)return visible.apply(this,args);
            window.observePolarCallback('visibility-before',()=>({...drawState(),...dirty()}));
            const observation={gates:{maybeDrawDepth:0,maybeDrawCoords:0},
              draws:{terrainDepth:{count:0},terrainCoords:{count:0}}};
            const parent=sampling;
            sampling=observation;
            let bounds;
            try{return bounds=visible.apply(this,args);}
            finally{
              sampling=parent;
              window.observePolarCallback('visibility-after',()=>({...drawState(),...dirty(),...observation,bounds}));
            }
          };
        };
        window.polarCallbackState={projectionSummary,capSummary,drawState};
        const recordFrame=()=>{
          if(!capture||capture.frames.length>=12)return;
          const state=depth();
          capture.frames.push({...state,pitch:map.getPitch(),draws:window.draws,
            pixel:state.defaultFramebuffer?window.pixel():null,steps:capture.steps.splice(0),
            callbacks:capture.callbacks.splice(0)});
        };
        map.on('render',recordFrame);
        window.traceNaturalPolarTransition=async({pitch,lat,sign})=>{
          capture={frames:[],steps:[],callbacks:[]};
          try{
            const before={pitch:map.getPitch(),...depth()};
            map.jumpTo({center:[0,sign*lat],zoom:window.zoomForLatitude(12,0,sign*lat),pitch});
            await window.paintPolarState('native-first-frame');
            await window.frame();
            return {before,frames:capture.frames,settled:window.pixel(),settledState:depth()};
          }finally{capture=null;}
        };
      }
      window.rendererErrors=[];
      map.on('error',e=>window.rendererErrors.push(e.error?.message||String(e.error)));
      map.on('pitch',()=>{syncHighPitchTileBudget(map);syncTerrain3D(map,true,3);});
      map.on('load',()=>{
        const layer=window.layer=new PolarLayer({data:new URL('./depth-fixture/',location.href),units:()=> 'metric',
          relief:()=>false,palette:()=>window.background,imagery:()=>['satellite','hybrid'].includes(window.background)});
        if(${stateProbe}){
          const {capSummary,projectionSummary}=window.polarCallbackState;
          window.wrapPolarVisibility(layer);
          const caps=layer.renderCaps;
          layer.renderCaps=function(gl,options){
            window.observePolarCallback('caps-enter',()=>({projection:projectionSummary(options.defaultProjectionData),
              type:map.getProjection()?.type,shaderVariant:options.shaderData?.variantName,palette:window.background,
              state:capSummary(this.caps[map.getCenter().lat>0?'north':'south'])}));
            try{return caps.call(this,gl,options);}
            finally{window.observePolarCallback('caps-leave',()=>({broken:!!this.broken,generation:this.generation,
              state:capSummary(this.caps[map.getCenter().lat>0?'north':'south'])}));}
          };
          const ensure=layer.ensureDepth;
          layer.ensureDepth=function(cap,state){
            window.observePolarCallback('ensure-before',()=>({cap,state:capSummary(state)}));
            try{return ensure.call(this,cap,state);}
            finally{window.observePolarCallback('ensure-after',()=>({cap,state:capSummary(state)}));}
          };
        }
        const draw=layer.drawDepth.bind(layer);
        layer.drawDepth=(...args)=>{
          if(${stateProbe})window.observePolarCallback('draw-before',()=>{
            const {capSummary,projectionSummary,drawState}=window.polarCallbackState;
            return {...drawState(),state:capSummary(args[0]),projection:projectionSummary(args[2]),
              opacity:args[3],satellite:!!args[4]};
          });
          window.draws++;const result=draw(...args),gl=map.getCanvas().getContext('webgl2');
          if(${stateProbe}) window.maplibreDepth={enabled:gl.isEnabled(gl.DEPTH_TEST),range:[...gl.getParameter(gl.DEPTH_RANGE)],func:gl.getParameter(gl.DEPTH_FUNC),mask:gl.getParameter(gl.DEPTH_WRITEMASK),opaqueCutoff:map.painter.opaquePassCutoff,layer:map.painter.currentLayer,rtt:!!map.painter.renderToTexture};
          const point=map.transform.locationToScreenPoint(map.getCenter()),pixel=new Uint8Array(4);
          gl.readPixels(Math.round(point.x),gl.drawingBufferHeight-1-Math.round(point.y),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
          window.depthDraw={pixel:[...pixel],depthTest:gl.isEnabled(gl.DEPTH_TEST),stencilTest:gl.isEnabled(gl.STENCIL_TEST),scissorTest:gl.isEnabled(gl.SCISSOR_TEST),scissor:[...gl.getParameter(gl.SCISSOR_BOX)],colourMask:gl.getParameter(gl.COLOR_WRITEMASK),viewport:[...gl.getParameter(gl.VIEWPORT)],
            projection:{...args[2],mainMatrix:[...args[2].mainMatrix],fallbackMatrix:[...args[2].fallbackMatrix]},
            opacity:args[3],glError:gl.getError()};
          if(${stateProbe})window.observePolarCallback('draw-after',()=>({...window.polarCallbackState.drawState(),
            pixel:window.depthDraw.pixel,error:window.depthDraw.glError}));
          // On-demand diagnostics only, after the original framebuffer was
          // recorded. Never feed diagnostic redraws into the acceptance gate.
          window.probeDepth=()=>{
            const read=()=>{gl.readPixels(Math.round(point.x),gl.drawingBufferHeight-1-Math.round(point.y),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);return [...pixel];};
            layer.fill(args[0].disc,args[1],args[2],[1,0,1,1]);
            const solid=read();
            draw(...args);const repaint=read();
            const fb=gl.createFramebuffer(),previous=gl.getParameter(gl.FRAMEBUFFER_BINDING);
            gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,args[0].depth,0);
            const texture=new Uint8Array(4);gl.readPixels(4,4,1,1,gl.RGBA,gl.UNSIGNED_BYTE,texture);
            gl.bindFramebuffer(gl.FRAMEBUFFER,previous);gl.deleteFramebuffer(fb);
            const sourceProgram=layer.program('depth',args[1]).program;
            const program=gl.createProgram();
            for(const old of gl.getAttachedShaders(sourceProgram)){
              const shader=gl.createShader(gl.getShaderParameter(old,gl.SHADER_TYPE));
              gl.shaderSource(shader,gl.getShaderSource(old));gl.compileShader(shader);gl.attachShader(program,shader);gl.deleteShader(shader);
            }
            gl.transformFeedbackVaryings(program,['gl_Position'],gl.INTERLEAVED_ATTRIBS);gl.linkProgram(program);gl.useProgram(program);
            for(const name of ['u_projection_matrix','u_projection_fallback_matrix'])gl.uniformMatrix4fv(gl.getUniformLocation(program,name),false,args[2][name==='u_projection_matrix'?'mainMatrix':'fallbackMatrix']);
            gl.uniform4fv(gl.getUniformLocation(program,'u_projection_tile_mercator_coords'),args[2].tileMercatorCoords);
            gl.uniform4fv(gl.getUniformLocation(program,'u_projection_clipping_plane'),args[2].clippingPlane);
            gl.uniform1f(gl.getUniformLocation(program,'u_projection_transition'),args[2].projectionTransition);
            const feedback=gl.createBuffer();gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,feedback);gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,3457*16,gl.STREAM_READ);gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,feedback);
            const location=gl.getAttribLocation(program,'a_pos');gl.bindBuffer(gl.ARRAY_BUFFER,args[0].reliefMesh.buffers[0]);gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,2,gl.FLOAT,false,16,0);
            gl.enable(gl.RASTERIZER_DISCARD);gl.beginTransformFeedback(gl.POINTS);gl.drawArrays(gl.POINTS,0,3457);gl.endTransformFeedback();gl.disable(gl.RASTERIZER_DISCARD);
            const positions=new Float32Array(3457*4);gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,positions);
            gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,null);gl.deleteBuffer(feedback);gl.deleteProgram(program);
            return {solid,repaint,texture:[...texture],vertices:[3204,3349,3205].map(index=>({index,clip:[...positions.slice(index*4,index*4+4)]})),glError:gl.getError()};
          };return result;
        };
        map.addLayer(layer);map.jumpTo({center:[0,${latitude}],zoom:15+Math.log2(Math.cos(${latitude}*Math.PI/180))});
      });
      window.frame=()=>new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Polar terrain frame did not settle within 30 seconds')),30000);map.once('idle',()=>{clearTimeout(timeout);map.getCanvas().getContext('webgl2').finish();resolve();});map.triggerRepaint();});
      // The following fixture-only state changes do not mutate the camera,
      // style or sources. They need a fresh GPU frame, not a new global
      // source-idle transition. The render event is emitted after map paint.
      // Camera and style operations still go through frame() above.
      window.paintPolarState=label=>new Promise((resolve,reject)=>{
        const onRender=()=>{
          clearTimeout(timer);
          map.off('render',onRender);
          try {map.getCanvas().getContext('webgl2').finish();resolve();}
          catch(error){reject(error);}
        };
        const timer=setTimeout(()=>{
          map.off('render',onRender);
          reject(new Error('Polar paint did not render in 30 seconds: '+label+
            '; loaded='+map.loaded()+'; tilesLoaded='+map.areTilesLoaded()+'; draws='+window.draws));
        },30000);
        map.on('render',onRender);
        map.triggerRepaint();
      });
      // The polar shader draws the zero-altitude globe surface. map.project
      // includes terrain elevation and can point at a different (synthetic
      // seabed) surface at high pitch. Sample the actual cap coordinate,
      // retaining both projections as diagnostics; terrain stays enabled.
      window.capPoint=()=>map.transform.locationToScreenPoint(map.getCenter());
      window.pixel=()=>{const point=window.capPoint(),gl=map.getCanvas().getContext('webgl2'),out=new Uint8Array(4);
        gl.readPixels(Math.round(point.x),gl.drawingBufferHeight-1-Math.round(point.y),1,1,gl.RGBA,gl.UNSIGNED_BYTE,out);return [...out];};
      </script>`}));
    await page.goto('http://127.0.0.1:4173/polar-depth-check.html');
    await page.waitForFunction(()=>window.layer?.caps?.[window.map.getCenter().lat>0?'north':'south']?.depth && window.draws>0,null,{timeout:60000});
    await page.evaluate(()=>window.frame());
    const actual=await page.evaluate(()=>window.pixel());
    const expected=depthColour(-depth);
    for(let i=0;i<3;i++)assert.ok(Math.abs(actual[i]-expected[i])<=5,
      `${cap} -${depth} m: channel ${i} ${actual} differs from depthColour ${expected}`);
    assert.equal(actual[3],255);
    assert.equal(requests.filter(n=>n===cap+'-depth.png').length,1,'depth fetched only once per visible cap');
    await mkdir('browser-review',{recursive:true});
    await page.screenshot({path:`browser-review/polar-depth-${cap}-${depth}.png`});
    // A draw callback and a non-broken shader do not establish visible caps.
    // Check actual shared-palette framebuffer pixels with the real terrain
    // renderer enabled, at both sides of the former Mercator cutoff and pole.
    for (const lat of stateProbe?[88.5]:[85.10,88.5,89.9,89.99999,90]) for (const pitch of stateProbe?[85]:[60,82,85]) {
      const before=await page.evaluate(()=>window.draws);
      const result=await page.evaluate(async ({lat,pitch,sign})=>{
        const map=window.map;
        map.jumpTo({center:[0,sign*lat],zoom:window.zoomForLatitude(12,0,sign*lat),pitch});
        await window.frame();
        return {pixel:window.pixel(),draws:window.draws,terrain:map.getTerrain(),
          pitch:map.getPitch(),center:map.getCenter().toArray(),
          capPoint:window.capPoint(),terrainPoint:map.project(map.getCenter()),
          terrainElevation:map.queryTerrainElevation(map.getCenter()),depthDraw:window.depthDraw,errors:window.rendererErrors};
      },{lat,pitch,sign});
      // Opt-in diagnostic. Never substitute it for the acceptance suite.
      if(stateProbe) {
        const report=await page.evaluate(async()=>{
          await window.frame();
          const gl=map.getCanvas().getContext('webgl2');
          const samples=[];
          for (const force of ['native','force-read-only-fixed','force-disabled']) {
            const previous=window.layer.drawDepth;
            let entry;
            window.layer.drawDepth=(...args)=>{
              const current={enabled:gl.isEnabled(gl.DEPTH_TEST),range:[...gl.getParameter(gl.DEPTH_RANGE)],func:gl.getParameter(gl.DEPTH_FUNC),mask:gl.getParameter(gl.DEPTH_WRITEMASK)};
              entry=current;
              if(force==='force-read-only-fixed'){
                gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);const z=1-(1+map.painter.currentLayer)*map.painter.numSublayers*map.painter.depthEpsilon; gl.depthRange(z,z);gl.depthMask(false);
              } else if(force==='force-disabled')gl.disable(gl.DEPTH_TEST);
              try{return previous(...args);}
              finally{
                gl.depthFunc(current.func);gl.depthRange(...current.range);gl.depthMask(current.mask);if(current.enabled)gl.enable(gl.DEPTH_TEST);else gl.disable(gl.DEPTH_TEST);
              }
            };
            try{await window.paintPolarState(force);samples.push({force,entry,pixel:window.pixel(),state:window.maplibreDepth,terrain:!!map.getTerrain()});}
            finally{window.layer.drawDepth=previous;}
          }
          return samples;
        });
        const naturalTransitions=[];
        // Same fixed polar centre throughout. Compare the first and settled
        // frames after a normal terrain re-entry with an already-3D change.
        for(const samplePitch of [0,85,82,85]){
          const trace=await page.evaluate(({samplePitch,lat,sign})=>
            window.traceNaturalPolarTransition({pitch:samplePitch,lat,sign}),{samplePitch,lat,sign});
          assert.ok(trace.frames.length > 0, 'natural transition emitted no recorded frame');
          assert.equal(trace.settledState.terrain,samplePitch>0,'natural transition lost requested terrain state');
          const callbacks=trace.frames.flatMap(frame=>frame.callbacks);
          assert.ok(callbacks.some(step=>step.kind==='caps-enter'),'did not observe the custom cap callback');
          assert.ok(callbacks.some(step=>step.kind==='visibility-after'&&step.bounds
            && Object.values(step.gates).every(Number.isSafeInteger)
            && Object.values(step.draws).every(draw=>Number.isSafeInteger(draw.count))),
          'did not observe the real polar visibility sampler and terrain draw counters');
          assert.ok(callbacks.some(step=>step.kind==='draw-after'),'did not observe the cap depth draw on any recorded frame');
          naturalTransitions.push({pitch:samplePitch,...trace});
        }
        await writeFile('browser-review/polar-depth-state-probe.json',JSON.stringify({firstFrame:result,expected,report,naturalTransitions},null,2)+'\n');
        console.log(JSON.stringify({firstFrame:result.pixel,expected,report}));
        break probe;
      }
      await page.screenshot({path:`browser-review/polar-depth-${cap}-${depth}-lat${lat}-pitch${pitch}.png`});
      if(result.pixel.slice(0,3).some((value,i)=>Math.abs(value-expected[i])>5))result.probe=await page.evaluate(()=>window.probeDepth());
      await writeFile(`browser-review/polar-depth-${cap}-${depth}-lat${lat}-pitch${pitch}.json`,JSON.stringify(result,null,2)+'\n');
      assert.ok(result.draws>before,`${cap} ${lat}/${pitch}: current frame must draw cap depth`);
      assert.equal(result.terrain?.source,'terrain3d','terrain must remain enabled, not masked to pass');
      assert.ok(Math.abs(result.pitch-pitch)<0.01);
      assert.deepEqual(result.errors,[]);
      for(let i=0;i<3;i++)assert.ok(Math.abs(result.pixel[i]-expected[i])<=5,
        `${cap} -${depth} m ${lat}/${pitch}: visible cap pixel ${result.pixel} != ${expected}`);
      assert.equal(result.pixel[3],255);
      // Negative control at the same tilted camera: retained pixels or a
      // hidden/absent cap must not satisfy the positive palette assertion.
      const hidden=await page.evaluate(async()=>{
        window.map.setLayoutProperty('terrain-bathymetry','visibility','none');
        await window.frame();const pixel=window.pixel();
        window.map.setLayoutProperty('terrain-bathymetry','visibility','visible');
        await window.frame();return pixel;
      });
      assert.ok(hidden.slice(0,3).some((value,i)=>Math.abs(value-expected[i])>5),
        `${cap} ${lat}/${pitch}: hiding depth must change actual framebuffer pixels`);
    }
    await page.evaluate(async ({latitude})=>{
      window.map.jumpTo({center:[0,latitude],zoom:window.zoomForLatitude(15,0,latitude),pitch:0});
      await window.frame();
    },{latitude});
    const withoutDepth=await page.evaluate(async()=>{
      window.map.setLayoutProperty('terrain-bathymetry','visibility','none');
      await window.frame();return window.pixel();
    });
    const under=cap==='north'?[191,216,224]:[242,241,233]; // water / land of this style
    for(let i=0;i<3;i++)assert.ok(Math.abs(withoutDepth[i]-under[i])<=5,
      `${cap}: hidden bathymetry should revert to the plain cap, got ${withoutDepth}`);
    await page.evaluate(async()=>{window.map.removeLayer('terrain-bathymetry');await window.frame();});
    const removed=await page.evaluate(()=>window.pixel());
    assert.deepEqual(removed,withoutDepth,'removing the style layer must hide depth instead of reverting to fallback depth paint');
    await page.evaluate(async label=>{window.background='carto';await window.paintPolarState(label);},`${cap} Carto at ${depth}m`);
    const carto=await page.evaluate(()=>window.pixel());
    const cartoFill=cap==='north'?[170,211,223]:[242,239,233];
    for(let i=0;i<3;i++)assert.ok(Math.abs(carto[i]-cartoFill[i])<=5,
      `${cap}: Carto must retain its independent flat cap palette, got ${carto}`);
    // Satellite and Hybrid retain real bathymetry using their own ocean
    // palette, even when the ordinary Map bathymetry style layer is absent.
    // Independent expected values: shallow shelf #194a7a, and the midpoint
    // between 1500 m #0d2d52 and 4500 m #05162b at 3000 m.
    const imageryExpected=depth===20?[25,74,122]:[9,34,63];
    for(const mode of ['satellite','hybrid']) {
      const before=await page.evaluate(()=>window.draws);
      await page.evaluate(async ({mode,label})=>{window.background=mode;await window.paintPolarState(label);},
        {mode,label:`${cap} ${mode} at ${depth}m`});
      const imagery=await page.evaluate(()=>({pixel:window.pixel(),draws:window.draws}));
      assert.ok(imagery.draws>before,`${cap} ${mode}: current frame must draw depth`);
      for(let i=0;i<3;i++)assert.ok(Math.abs(imagery.pixel[i]-imageryExpected[i])<=5,
        `${cap} ${mode} -${depth} m: visible pixel ${imagery.pixel} != ${imageryExpected}`);
      assert.equal(imagery.pixel[3],255);
      // Disabling only the depth texture must reveal the underlying cap,
      // proving that a retained framebuffer or a flat fill cannot pass.
      const fallback=await page.evaluate(async ({cap,label})=>{
        window.layer.caps[cap].depthFailed=true;
        await window.paintPolarState(label+' without depth');const pixel=window.pixel();
        window.layer.caps[cap].depthFailed=false;
        await window.paintPolarState(label+' restored');return pixel;
      },{cap,label:`${cap} ${mode} at ${depth}m`});
      const fallbackExpected=cap==='north'?[5,22,43]:[230,238,245];
      for(let i=0;i<3;i++)assert.ok(Math.abs(fallback[i]-fallbackExpected[i])<=5,
        `${cap} ${mode}: missing depth must reveal terrain fallback, got ${fallback}`);
      assert.ok(fallback.slice(0,3).some((v,i)=>Math.abs(v-imageryExpected[i])>5),
        `${cap} ${mode}: suppressed depth must change framebuffer pixels`);
    }
    assert.equal(requests.filter(n=>n===cap+'-depth.png').length,1,'mode changes reuse the cap depth texture');
    assert.deepEqual(errors,[]);
    assert.ok(!warnings.some(x=>/Polar depth|Polar caps not drawn/.test(x)),warnings.join('\n'));
    console.log(`PASS ${cap}: depth ${depth} m, exact shared palette, toggle/removed layers, Carto isolation and Satellite/Hybrid depth palette`);
    await page.close();
  }
} finally {await browser.close();}
