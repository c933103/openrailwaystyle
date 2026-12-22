// Shared only by the existing polar elevation and OSM maintenance reads.
// A provider pause belongs to its origin, not only the query that received it.
import {retryAfterMs} from './retry-after.mjs';
// The lifecycle snapshot job (build-snapshot.mjs) uses the same limit.
export const MAX_PROVIDER_WAIT_MS=15*60_000;
export function createPolarTextFetcher({userAgent,fetcher=fetch,now=()=>Date.now(),clock=()=>performance.now(),
 wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),warn=console.warn}={}){
 const providers=new Map();
 return async function fetchText(url,options={}){
  const origin=new URL(url).origin;
  if(!providers.has(origin))providers.set(origin,{notBefore:0,stopped:false});
  const provider=providers.get(origin);
  const pauseError=()=>new Error('Polar provider Retry-After exceeds the 15-minute wait limit; previous data retained');
  for(let attempt=0;;attempt++){
   if(provider.stopped)throw pauseError();
   while(provider.notBefore>clock())await wait(provider.notBefore-clock());
   let terminal=false;
   try{
    const response=await fetcher(url,{...options,headers:{'User-Agent':userAgent,...options.headers},signal:AbortSignal.timeout(300000)});
    // Use wall time only to interpret the header; elapsed time carries the pause.
    const receivedAt=clock(),pause=retryAfterMs(response.headers.get('retry-after'),now());
    if(pause>MAX_PROVIDER_WAIT_MS)provider.stopped=true;
    if(pause>0)provider.notBefore=Math.max(provider.notBefore,receivedAt+pause);
    terminal=response.status===206||response.status>=400&&response.status<500&&![406,408,429].includes(response.status);
    if(!response.ok||response.status===206){try{response.body?.cancel().catch(()=>{});}catch{}throw new Error(`HTTP ${response.status}`);}
    return await response.text();
   }catch(error){
    if(provider.stopped)throw pauseError();
    if(terminal||attempt>=3)throw error;
    warn(String(url).slice(0,80),error.message,'- retrying');
    const retryAt=clock()+30000*(attempt+1);
    do{await wait(Math.max(0,retryAt-clock()));}while(clock()<retryAt);
   }
  }
 };
}
