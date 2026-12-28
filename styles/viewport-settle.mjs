// Delay optional fan-out while a viewport is moving. Primary tiles never use
// this gate. Recheck every 120 ms: cancelled intermediate views do no work.
export function waitForViewport(signal, isMoving = () => false) {
  signal.throwIfAborted();
  if (!isMoving()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timer;
    const finish = error => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      error ? reject(error) : resolve();
    };
    const abort = () => finish(signal.reason || new DOMException('Aborted', 'AbortError'));
    const check = () => {
      try {
        signal.throwIfAborted();
        if (isMoving()) timer = setTimeout(check, 120);
        else finish();
      } catch (error) { finish(error); }
    };
    signal.addEventListener('abort', abort, {once: true});
    timer = setTimeout(check, 120);
  });
}

// The pinned contour manager exposes its worker through actor.dest. Send a
// separate message type so movement never consumes an RPC slot or tile budget.
export function bindTerrainViewport(map, dem) {
  const manager = dem?.manager, worker = manager?.actor?.dest;
  if (!Number.isInteger(manager?.managerId) || typeof worker?.postMessage !== 'function') return () => {};
  let previous;
  const send = moving => {
    if (moving === previous) return;
    previous = moving;
    worker.postMessage({type:'atlas-viewport', managerId:manager.managerId, moving});
  };
  const sync = () => send(Boolean(map.isMoving() || map.isZooming()));
  const events = ['movestart','moveend','zoomstart','zoomend'];
  const dispose = () => {
    for (const event of events) map.off(event, sync);
    map.off('remove', dispose);
    send(false);
  };
  for (const event of events) map.on(event, sync);
  map.on('remove', dispose);
  sync();
  return dispose;
}

// The pinned contour library 0.1.0 sorts option and threshold keys lexically
// before encoding. Retain identical URLs whilst its optional worker arrives.
export function deferredContourURL({thresholds,...rest}) {
  const encoded=Object.keys(thresholds).sort().map(key=>[key,...(Array.isArray(thresholds[key])?thresholds[key]:[thresholds[key]])].join('*')).join('~');
  const values={...rest,thresholds:encoded};
  return 'atlas-contour://{z}/{x}/{y}?'+Object.keys(values).sort().map(key=>encodeURIComponent(key)+'='+encodeURIComponent(values[key])).join('&');
}

// One shared initialization across relief, contours, bathymetry and the
// terrain mesh. The optional script cannot gate primary railway map mounting.
export function createDeferredDem({load,protocols,onError=()=>{}}) {
  let pending, source, handlers, viewport;
  const ensure=()=>{
    if(source)return Promise.resolve(source);
    if(!pending) {
      pending=Promise.resolve().then(load).then(real=>{
        const registrations=new Map();
        real.setupMaplibre({addProtocol:(scheme,handler)=>registrations.set(scheme,handler)});
        if(real.sharedDemProtocolUrl!=='atlas-shared://{z}/{x}/{y}' ||
          !['atlas-shared','atlas-contour'].every(s=>typeof registrations.get(s)==='function'))
          throw new Error('Unexpected terrain protocol registration');
        handlers=registrations;
        viewport?.connect(real);
        source=real;
        return source;
      }).catch(error=>{pending=undefined;throw error;});
    }
    return pending;
  };
  const wait=signal=>{
    signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
      const abort=()=>{signal.removeEventListener('abort',abort);reject(signal.reason);};
      const finish=(callback,value)=>{signal.removeEventListener('abort',abort);callback(value);};
      signal.addEventListener('abort',abort,{once:true});
      // A first library outage must not leave a stationary visible tile
      // with a permanently failed renderer entry. Only live demand retries
      // initialization once; all live callers share that same second attempt.
      // A permanent outage still rejects and an abandoned view never retries.
      ensure().catch(error=>{
        signal.throwIfAborted();
        return ensure();
      }).then(real=>finish(resolve,real),error=>finish(reject,error));
    });
  };
  for(const scheme of ['atlas-shared','atlas-contour']) protocols.addProtocol(scheme,async(params,controller)=>{
    controller.signal.throwIfAborted();
    await wait(controller.signal);
    controller.signal.throwIfAborted();
    return handlers.get(scheme)(params,controller);
  });
  return {
    // Warm in parallel, but don't turn absence of optional terrain into a
    // fatal map-start error. A subsequent real tile request can retry.
    start:()=>ensure().catch(onError),
    sharedDemProtocolUrl:'atlas-shared://{z}/{x}/{y}',
    contourProtocolUrl:deferredContourURL,
    async getDemTile(z,x,y,controller=new AbortController()){
      controller.signal.throwIfAborted();
      const real=await wait(controller.signal);
      controller.signal.throwIfAborted();
      return real.getDemTile(z,x,y,controller);
    },
    bindViewport(map){
      let removed=false, dispose;
      const end=()=>{removed=true;map.off('remove',end);dispose?.();if(viewport===binding)viewport=undefined;};
      const binding={connect:real=>{if(!removed)dispose=bindTerrainViewport(map,real);}};
      viewport=binding;
      map.on('remove',end);
      if(source)binding.connect(source);
      return end;
    }
  };
}

// Retry failed script loads under a distinct URL, preserving their exact
// asset-generation pin. Some engines retain a failed same-URL script load
// for the document lifetime even when the response was marked no-store.
export function createRetryingAssetLoad(url,load) {
  let attempt=0,pending;
  return () => {
    if(!pending) {
      const target=new URL(url);
      if(attempt)target.searchParams.set('retry',String(attempt));
      pending=Promise.resolve().then(()=>load(target.href)).catch(error=>{
        attempt++;pending=undefined;throw error;
      });
    }
    return pending;
  };
}
