import {createServer} from 'node:http';
import {mkdir,writeFile,appendFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
const root=process.argv[2], engine=process.env.CHROMIUM_EXECUTABLE;
const markup=`<!DOCTYPE html><title>Local compositor control</title><style>body{margin:0;background:#f3f7f9}canvas{width:960px;height:640px}</style><canvas width="960" height="640"></canvas><script>
const a=location.search.includes('webgl');
const g=a?document.querySelector('canvas').getContext('webgl2'):null;
if(g){g.clearColor(.2,.4,.7,1);g.clear(g.COLOR_BUFFER_BIT);}
performance.mark(a?'atlas-control:webgl-ready':'atlas-control:static-ready');
window.control={hasWebGL:!!g,origin:performance.timeOrigin};
</script>`;
const server=createServer((req,res)=>{if(req.url==='/favicon.ico')return res.writeHead(204).end();res.writeHead(200,{'content-type':'text/html'}).end(markup);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port+'/';
try {
 for(const [i,sample] of ['static','webgl-once','webgl-once','static'].entries()){
  const b=await launchBrowser({executablePath:engine,args:['--disable-background-networking']});
  try {
   const c=await b.newContext({viewport:{width:960,height:640}});
   const p=await c.newPage();
   const t=await c.newCDPSession(p);
   const version=await t.send('Browser.getVersion');
   await t.send('Tracing.start',{categories:'devtools.timeline,disabled-by-default-devtools.timeline.frame,blink.user_timing,toplevel,loading,v8.execute,viz,cc',options:'record-until-full',transferMode:'ReturnAsStream'});
   await p.goto(url+'?'+sample,{waitUntil:'domcontentloaded'});
   const obs=await p.evaluate(()=>({state:window.control,marks:performance.getEntriesByType('mark').map(m=>[m.name,m.startTime])}));
   if(obs.state.hasWebGL!==(sample==='webgl-once'))throw new Error('unexpected context state');
   await p.waitForTimeout(2200);
   const done=new Promise(r=>t.once('Tracing.tracingComplete',r));
   await t.send('Tracing.end');
   const {stream}=await done;
   const dir=root+'/control-'+i+'-'+sample;
   await mkdir(dir,{recursive:true});
   await writeFile(dir+'/sample.json',JSON.stringify({version,obs}));
   await writeFile(dir+'/trace.json','');
   for(;;){
    const x=await t.send('IO.read',{handle:stream,size:1048576});
    await appendFile(dir+'/trace.json',x.base64Encoded?Buffer.from(x.data,'base64'):x.data);
    if(x.eof)break;
   }
   await t.send('IO.close',{handle:stream});
   await c.close();
  }finally{await b.close();}
 }
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
