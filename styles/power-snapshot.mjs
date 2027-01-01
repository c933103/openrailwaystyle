import {coversView,decodePowerBytes,padView,powerIndex,powerView} from './power-window.mjs?v=20270101-canvas-range-snapshots';
import {withAssetDeadline} from './asset-request.mjs?v=20270101-canvas-range-snapshots';

// The snapshots are published gzip-compressed only (*.geojson.gz). GitHub
// Pages serves them as gzip bytes, while a server that decodes them over HTTP
// may hand over plain JSON. Support both responses.
export async function readGzipJson(response) {
  return decodePowerBytes(await response.arrayBuffer());
}

function createPowerWorker() {
  if(typeof Worker==='function')return new Worker(new URL('./power-window-worker.mjs?v=20270101-canvas-range-snapshots',import.meta.url),{type:'module'});
}

// A missing or blocked module worker must not lose the snapshot. Retain
// the compressed bytes for local fallback, without another download.
async function openPowerSnapshot(buffer,signal,createWorker) {
  let worker,local,id=0;
  const requests=new Map();
  const close=()=>{
    worker?.terminate();
    worker=undefined;
    for(const {fail} of [...requests.values()])fail(new Error('Power worker unavailable'));
  };
  const request=(payload,signal)=>new Promise((resolve,reject)=>{
    const key=++id;
    const clear=()=>{requests.delete(key);signal.removeEventListener('abort',abort);};
    const fail=error=>{clear();reject(error);};
    const abort=()=>fail(signal.reason);
    if(signal.aborted)return abort();
    signal.addEventListener('abort',abort,{once:true});
    requests.set(key,{fail,done:value=>{clear();resolve(value);}});
    try {worker.postMessage({...payload,id:key});} catch(error){fail(error);}
  });
  const fallback=()=>local??=decodePowerBytes(buffer).then(powerIndex);
  const call=async(payload,signal)=>{
    if(worker) {
      let result;
      try {result=await request(payload,signal);}
      catch(error) {
        close();
        if(signal.aborted)throw error;
      }
      if(result) {
        if(result.error)throw new Error(result.error);
        return result.data;
      }
    }
    const select=await fallback();
    return payload.buffer?undefined:structuredClone(select(payload.area));
  };
  try {
    try {worker=createWorker();} catch {}
    if(worker) {
      worker.onmessage=({data})=>requests.get(data.id)?.done(data);
      worker.onerror=worker.onmessageerror=close;
    }
    await call({buffer},signal);
    return {select:(area,signal)=>call({area},signal),close};
  } catch(error){close();throw error;}
}

// The dataset is downloaded only once the Power view needs it. A move
// inside the same padded window needs neither a download nor another
// source update. Keep whole geometries and their original feature order.
export function createPowerFacilityLoader(map, {
  url,active=()=>true,fetcher=fetch,onError=()=>{},language=()=>'',localize=data=>data,
  glyphs=async()=>{},sourceId='electricFacilities',createWorker=createPowerWorker
}={}) {
  let pending,snapshot,shown,showing,retryAfter=0;
  const lifetime=new AbortController();
  const timed=read=>withAssetDeadline(20000,read,undefined,lifetime.signal);
  const show=async()=>{
    const lang=language(),source=map.getSource(sourceId);
    if(!source||!active()||lifetime.signal.aborted)return;
    const view=powerView(map);
    // A transient zero-size browser view must not send the world to setData.
    if(!view&&(map.platformProjection||map.getBounds))return;
    if(shown?.source===source&&shown.lang===lang&&coversView(shown.area,view)) {
      showing=undefined;
      return;
    }
    // While a query is pending, let it check the latest camera before
    // applying the result. Rapid pans cannot queue a query per frame.
    if(showing&&showing.lang===lang)return;
    const job=showing={lang,area:padView(view)};
    try {
      const raw=await timed(signal=>snapshot.select(job.area,signal));
      if(showing!==job||lifetime.signal.aborted)return;
      const data=localize(raw,lang);
      try {await glyphs(data);} catch {}
      if(showing!==job||lifetime.signal.aborted)return;
      showing=undefined;
      if(!active())return;
      if(language()!==lang||!coversView(job.area,powerView(map)))return show();
      const latest=map.getSource(sourceId);
      if(!latest)return;
      latest.setData(data);
      shown={...job,source:latest};
    } catch(error) {
      if(showing===job){showing=undefined;throw error;}
    }
  };
  const refresh=async()=>{
    if(lifetime.signal.aborted||!active()||!map.getSource(sourceId)||Date.now()<retryAfter)return;
    try {
      if(!snapshot) {
        if(pending)return pending.catch(()=>{});
        pending=timed(async signal=>{
          const response=await fetcher(url,{cache:'no-cache',signal});
          if(!response.ok)throw new Error('Railway energy supplies returned '+response.status);
          return openPowerSnapshot(await response.arrayBuffer(),signal,createWorker);
        }).then(data=>{
          if(lifetime.signal.aborted){data.close();return;}
          snapshot=data;
          return show();
        }).finally(()=>{pending=undefined;});
        await pending;
      } else await show();
    } catch(error) {
      if(lifetime.signal.aborted)return;
      retryAfter=Date.now()+60000;
      onError(error);
    }
  };
  refresh.close=()=>{
    lifetime.abort();
    snapshot?.close();
    snapshot=showing=shown=undefined;
  };
  return refresh;
}
