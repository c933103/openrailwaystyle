// Fixture-only diagnostic. Retain the idle gate and original deadline.
export function createPolarFrameWitness(map, {snapshot,store,finish,timeoutMs=30000,
  now=()=>Date.now(),setTimer=(fn,ms)=>setTimeout(fn,ms),clearTimer=id=>clearTimeout(id)}){
  return label=>new Promise((resolve,reject)=>{
    const started=now(),events={render:0,sourcedata:0,styledata:0,idle:0,error:0};
    const safeSnapshot=()=>{try{return snapshot();}catch(error){return {error:String(error?.message??error).slice(0,500)};}};
    const before=safeSnapshot();
    let timer;
    const observer=Object.fromEntries(Object.keys(events).filter(k=>k!=='idle').map(name=>[name,()=>{events[name]++;}]));
    const cleanup=()=>{
      clearTimer(timer);map.off('idle',onIdle);
      for(const [name,fn] of Object.entries(observer))map.off(name,fn);
    };
    const report=(outcome)=>store({label,started,elapsedMs:now()-started,deadlineMs:timeoutMs,outcome,events,before,after:safeSnapshot()});
    const onIdle=()=>{
      events.idle++;cleanup();
      try{finish();report('idle');resolve();}
      catch(error){report('finish-failed');reject(error);}
    };
    timer=setTimer(()=>{
      cleanup();report('timeout');
      reject(new Error('Polar terrain frame did not settle within '+Math.round(timeoutMs/1000)+' seconds: '+label));
    },timeoutMs);
    for(const [name,fn] of Object.entries(observer))map.on(name,fn);
    map.on('idle',onIdle);
    map.triggerRepaint();
  });
}
