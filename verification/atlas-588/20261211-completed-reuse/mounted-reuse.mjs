import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {PMTiles,FileSource} from 'pmtiles';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const sourceRoot=process.env.ATLAS_MOUNT_SOURCE;
if(!sourceRoot)throw Error('set ATLAS_MOUNT_SOURCE to an exact 4f2e4803 checkout/snapshot');
const dir=new URL('.',import.meta.url).pathname;
const file=(await readFile(new URL('./packed-boundary.mjs',import.meta.url),'utf8')).match(/const manifest=(\{[^\n]+\});const rows=/)?.[1];
const arch=JSON.parse(file).archives;
const stores={};
for(const [name,a] of Object.entries(arch)){
 const b=await readFile(new URL(a.file,import.meta.url));
 if(b.length!==a.bytes||createHash('sha256').update(b).digest('hex')!==a.sha256)throw Error('archive identity');
 stores[name]=new PMTiles(new FileSource(new File([b],a.file)));
}
const bundle=await build({stdin:{contents:`
import {mountFlatMap} from ${JSON.stringify(resolve(sourceRoot,'styles/flat-mount.mjs'))};
window.probe=async function(startZ){
 const empty={type:'FeatureCollection',features:[]}, center=[139.76699672,35.68020429], out=[139.835,35.710];
 const mount=document.querySelector('#map'), trace=[];
 const colors={tracks:'#ee0011',stations:'#0033dd'};
 const tile=(kind)=>({type:'vector',tiles:[location.origin+'/tile/'+kind+'/{z}/{x}/{y}.mvt'],minzoom:7,maxzoom:16,tileSize:512});
 const style={version:8,sources:{tracks:tile('tracks'),stations:tile('stations')},layers:[
 {id:'background',type:'background',paint:{'background-color':'#fff'}},
 {id:'probe-rails',source:'tracks','source-layer':'railway_line_high',type:'line',paint:{'line-color':colors.tracks,'line-width':2}},
 {id:'probe-stations',source:'stations','source-layer':'standard_railway_text_stations',type:'circle',paint:{'circle-color':colors.stations,'circle-radius':3}}
 ]};
 let phase='cold', counts={tracks:0,stations:0}, currentStart=performance.now();
 const reads=[], nativeFetch=window.fetch;
 window.fetch=(resource,options)=>{
  const q={phase,resource:new URL(String(resource),location.href).pathname,start:performance.now()-currentStart};reads.push(q);
  return nativeFetch(resource,options).then(res=>{q.status=res.status;return res;},e=>{q.error=e.name;throw e;});
 };
 const P=CanvasRenderingContext2D.prototype;
 const methods={stroke:P.stroke,fill:P.fill};
 P.stroke=function(...a){if(this.strokeStyle===colors.tracks)counts.tracks++;return methods.stroke.apply(this,a);};
 P.fill=function(...a){if(this.fillStyle===colors.stations)counts.stations++;return methods.fill.apply(this,a);};
 window.tileWork={construct:0,decode:0};
 const map=mountFlatMap({mount,style,styleURL:location.href,protocols:{},requestedView:{center,zoom:startZ,bearing:0},
   onNavigate(){},interactiveLayer:()=>true,curatedStationData:empty,onStatus(status){
   trace.push({phase,t:+(performance.now()-currentStart).toFixed(2),...counts,loading:status.loading,errors:status.errors});
   counts={tracks:0,stations:0};
 }});
 const readPixels=async()=>{
   const canvas=mount.querySelector('canvas'),ctx=canvas.getContext('2d');
   let r=0,b=0;
   const p=ctx.getImageData(0,0,canvas.width,canvas.height).data;
   for(let j=0;j<p.length;j+=4){if(p[j]>200&&p[j+1]<45&&p[j+2]<55)r++;if(p[j]<45&&p[j+1]<85&&p[j+2]>170)b++;}
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',p))).map(b=>b.toString(16).padStart(2,'0')).join('');
   return {tracks:r,stations:b,hash};
 };
 const done=async (delay)=>{
   const intervals=[];let before=performance.now();const began=before;
   do{await new Promise(r=>requestAnimationFrame(r));const t=performance.now();intervals.push(+(t-before).toFixed(2));before=t;}while(before-began<delay);
   const px=await readPixels(), here=trace.filter(x=>x.phase===phase);
   return {z:map.getZoom(),tileZ:map.getPlannedTileZoom({...tile('tracks')}),frames:here.length,firstBothDrawCallsMs:here.find(x=>x.tracks&&x.stations)?.t??null,
     work:{...window.tileWork},httpReads:reads.filter(x=>x.phase===phase).length,largestRafIntervalMs:Math.max(...intervals),px,errors:here.flatMap(x=>x.errors)};
 };
 const step=(label,c,z)=>{window.tileWork={construct:0,decode:0};phase=label;currentStart=performance.now();map.moveTo({center:c,zoom:z});};
 try{
  const result={cold:await done(375)};
  step('unseen',out,startZ);result.unseen=await done(375);
  step('warmReturn',center,startZ);result.warmReturn=await done(375);
  step('fractional',center,startZ+0.62);result.fractional=await done(375);
  return {result,trace,reads};
 }finally{map.close();Object.assign(P,methods);window.fetch=nativeFetch;}
};
`,resolveDir:dir},nodePaths:[resolve(dir,'node_modules')],plugins:[{name:'local-query',setup(b){b.onResolve({filter:/\.mjs\?/},a=>({path:resolve(a.resolveDir,a.path.split('?')[0])}));}}],bundle:true,platform:'browser',write:false,format:'iife'});
let requests=[], served=0;
const server=createServer(async(req,res)=>{
 if(req.url==='/'){res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'");res.setHeader('content-type','text/html');res.end('<div id="map" style="width:720px;height:540px;position:relative"></div><script src="/run.js"></script>');return;}
 if(req.url==='/run.js'){res.setHeader('content-type','text/javascript');res.end(bundle.outputFiles[0].text);return;}
 const m=req.url?.match(/^\/tile\/(tracks|stations)\/(\d+)\/(\d+)\/(\d+)\.mvt$/);
 if(!m){res.statusCode=404;res.end();return;}
 try{
  const [,k,z,x,y]=m;const t=await stores[k].getZxy(+z,+x,+y);
  const data=t?.data?Buffer.from(t.data):Buffer.alloc(0);
  requests.push([k,+z,+x,+y,data.byteLength]);served+=data.byteLength;
  res.setHeader('cache-control',process.argv.includes('--http-cache')?'public,max-age=600':'no-store');res.setHeader('content-type','application/x-protobuf');res.end(data);
 }catch(e){res.statusCode=500;res.end(String(e));}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true});
 const viewport={width:820,height:620};
 const url='http://127.0.0.1:'+server.address().port;let outside=0;
 
 const runs=[];
 for(const z of Array.from({length:Number(process.env.ATLAS_RUNS||3)},()=>[13.8,15.1]).flat()){
  const page=await browser.newPage({viewport});
  page.on('request',r=>{if(!r.url().startsWith(url+'/'))outside++;});
  await page.goto(url);
  requests=[];served=0;
  const v=await page.evaluate(z=>window.probe(z),z);
  if(Object.values(v.result).some(r=>!r.px.tracks||!r.px.stations||r.errors.length))throw Error('no usable pixels '+JSON.stringify(v.result));
  runs.push({startZ:z,...v,requests,served});await page.close();
 }
 for(const run of runs){
  if(JSON.stringify(run.result.cold.px)!==JSON.stringify(run.result.warmReturn.px))
    throw Error('warm return pixels regressed: '+JSON.stringify(run.result));
 }
 if(outside)throw Error('outside fixture requests');
 console.log(JSON.stringify({version:browser.version(),httpCache:process.argv.includes('--http-cache'),outside,runs},null,2));
}finally{await browser?.close();server.close();}
