import {launchBrowser} from './scripts/browser.mjs';
import {BROWSER_LIBRARIES} from './scripts/browser-libraries.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const base='http://127.0.0.1:4173/';
const lib=BROWSER_LIBRARIES.find(x=>x.package==='maplibre-gl'&&x.target.endsWith('.js'));
const url=new URL(lib.target,base).href;
const bytes=Buffer.from(await (await fetch(url)).arrayBuffer());
assert.equal(createHash('sha256').update(bytes).digest('hex'),lib.sha256);
const out='browser-review/diagnostic-paired';await mkdir(out,{recursive:true});
const rows=[];
const save=()=>writeFile(out+'/mac-startup-controls.json',JSON.stringify({scope:'isolated local startup only; original actual renderer acceptance remains unchanged',vendor:lib.sha256,rows},null,2)+'\n');
async function scenario(mode,kind,preserve){
 const row={mode,kind,preserve};let browser,page;
 try{
  browser=await launchBrowser({engine:'webkit',headless:mode==='headless'});row.version=browser.version();
  page=await browser.newPage({viewport:{width:390,height:450}});row.events=[];
  const log=(kind,message)=>{if(row.events.length<40)row.events.push({kind,message:String(message).slice(0,500)})};
  page.on('console',m=>log('console-'+m.type(),m.text()));page.on('pageerror',e=>log('pageerror',e.message));
  page.on('requestfailed',r=>log('requestfailed',r.url()+' '+(r.failure()?.errorText??'')));
  await page.addInitScript(()=>{
    window.probe={contexts:[],events:[]};window.referenceBlobs=new Map();
    const oldURL=URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>{const url=oldURL(blob);referenceBlobs.set(url,blob);return url};
    const old=HTMLCanvasElement.prototype.getContext, seen=new WeakSet();
    HTMLCanvasElement.prototype.getContext=function(type,opts){
      const v=old.call(this,type,opts);
      if(/webgl/i.test(type)&&!seen.has(this)){
        seen.add(this);const record={type,width:this.width,height:this.height,at:performance.now(),options:opts??null,created:!!v,attributes:v?.getContextAttributes?.()??null};
        if(v){const ext=v.getExtension('WEBGL_debug_renderer_info');record.vendor=ext?v.getParameter(ext.UNMASKED_VENDOR_WEBGL):v.getParameter(v.VENDOR);record.renderer=ext?v.getParameter(ext.UNMASKED_RENDERER_WEBGL):v.getParameter(v.RENDERER)}
        probe.contexts.push(record);
        for(const e of ['webglcontextlost','webglcontextrestored','webglcontextcreationerror'])this.addEventListener(e,event=>probe.events.push({type:e,at:performance.now(),status:event.statusMessage??null}));
      }
      return v;
    };
  });
  await page.context().route('blob:'+new URL(base).origin+'/**',async route=>{
    const body=await page.evaluate(url=>referenceBlobs.get(url)?.text()??null,route.request().url());
    assert.notEqual(body,null,'unrecorded Blob worker');await route.fulfill({body,contentType:'text/javascript'});
  });
  await page.route(base+'gpu-startup.html',r=>r.fulfill({contentType:'text/html',body:'<html><body style="margin:0"><div id="map" style="width:390px;height:450px"></div></body></html>'}));
  await page.goto(base+'gpu-startup.html');
  if(kind==='bare'){
   row.result=await page.evaluate(async preserve=>{
     const c=document.createElement('canvas');c.width=390;c.height=450;document.body.append(c);
     const gl=c.getContext('webgl2',{preserveDrawingBuffer:preserve,antialias:false});if(!gl)return {created:false};
     const reads=[];
     for(let i=0;i<8;i++){
      const pixel=new Uint8Array(4);gl.clearColor(0.25,0.5,0.75,1);gl.clear(gl.COLOR_BUFFER_BIT);gl.readPixels(1,1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
      reads.push({pixel:Array.from(pixel),error:gl.getError(),lost:gl.isContextLost()});
      await new Promise(r=>setTimeout(r,100));
     }
     return {created:true,reads,pixelsExact:reads.every(r=>r.pixel.every((v,i)=>Math.abs(v-[64,128,191,255][i])<=1)&&!r.error&&!r.lost)};
   },preserve);
  }else{
   await page.addScriptTag({url});
   row.setup=await page.evaluate(preserve=>{
    window.renderCounts={loads:0,renders:0,errors:[],pixels:[]};
    window.testMap=new maplibregl.Map({container:'map',minZoom:-2,maxZoom:9,center:[139.75,35.68],zoom:6,fadeDuration:0,canvasContextAttributes:{preserveDrawingBuffer:preserve},style:{version:8,sources:{},layers:[{id:'bg',type:'background',paint:{'background-color':'#4080bf'}}]}});
    testMap.on('load',()=>renderCounts.loads++);
    testMap.on('error',e=>renderCounts.errors.push(String(e.error?.message??e)));
    testMap.on('render',()=>{
     renderCounts.renders++;const c=testMap.getCanvas(),gl=c.getContext('webgl2');if(gl&&renderCounts.pixels.length<8){
       const pixel=new Uint8Array(4);gl.readPixels(1,1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
       renderCounts.pixels.push({pixel:Array.from(pixel),error:gl.getError(),lost:gl.isContextLost()});
     }
    });
    return {version:maplibregl.version,workerCount:maplibregl.getWorkerCount()};
   },preserve);
   try{await page.waitForFunction(()=>testMap.isStyleLoaded()&&renderCounts.loads>0&&renderCounts.renders>0,null,{timeout:8000});row.styleLoaded=true;}catch(e){row.styleLoaded=false;row.waitError=e.message}
   row.result=await page.evaluate(()=>({loaded:testMap.isStyleLoaded(),...renderCounts}));
  }
  row.witness=await page.evaluate(()=>probe);
  row.screenshot=out+'/'+mode+'-'+kind+'-'+preserve+'.png';
  await page.screenshot({path:row.screenshot,timeout:5000}).catch(e=>{row.screenshotError=e.message});
 }catch(e){row.error=String(e.message).slice(0,1500);if(page)try{row.witness=await page.evaluate(()=>probe)}catch{}}
 finally{if(browser)try{await browser.close()}catch(e){row.closeError=e.message}rows.push(row);await save();console.log('MAC_STARTUP_RESULT',JSON.stringify(row));}
}
for(const mode of ['headless','headed'])for(const kind of ['bare','maplibre'])for(const preserve of [false,true])await scenario(mode,kind,preserve);
assert.equal(rows.length,8);
