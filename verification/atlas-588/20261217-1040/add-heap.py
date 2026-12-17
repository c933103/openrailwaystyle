from pathlib import Path
def update(file, pairs):
 p=Path(file);s=p.read_text()
 for old,new in pairs:
  assert s.count(old)==1,(file,old,s.count(old))
  s=s.replace(old,new)
 p.write_text(s)
update('check.mjs',[
 ('globalThis.frameRecord=x=>frames.push(x);', 'globalThis.frameRecord=x=>{x.heapBytes=performance.memory?.usedJSHeapSize??null;frames.push(x);};'),
 ('stage:v.stage,coarse:v.coarse,cache:v.cacheDiag,intervalMs','stage:v.stage,coarse:v.coarse,cache:v.cacheDiag,heapBytes:v.heapBytes,intervalMs'),
 (' renderer.close();\n return {results,motion};',' globalThis.finishAtlas=()=>renderer.close();\n return {results,motion};')
])
update('run.cjs',[
 ("args:['--disable-dev-shm-usage']","args:['--disable-dev-shm-usage','--enable-precise-memory-info']"),
 ("   if(process.env.THROTTLE==='1'&&width===390){const cdp=await p.context().newCDPSession(p);await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});}", "   const cdp=await p.context().newCDPSession(p);\n   if(process.env.THROTTLE==='1'&&width===390)await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});\n   await cdp.send('HeapProfiler.collectGarbage');\n   const before=await cdp.send('Runtime.getHeapUsage');"),
 ("   results.cases.push({width,height,dpr,area,arm,external,stages});","""   const natural=await cdp.send('Runtime.getHeapUsage');
   await cdp.send('HeapProfiler.collectGarbage');
   const mounted=await cdp.send('Runtime.getHeapUsage');
   await p.evaluate(()=>window.finishAtlas());
   await cdp.send('HeapProfiler.collectGarbage');
   const unmounted=await cdp.send('Runtime.getHeapUsage');
   results.cases.push({width,height,dpr,area,arm,external,stages,before,natural,mounted,unmounted});""")
])
