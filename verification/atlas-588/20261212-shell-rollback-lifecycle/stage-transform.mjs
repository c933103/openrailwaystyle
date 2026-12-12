import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';

// Install-only proof of concept; this is intentionally not a production worker.
export async function stagedWorker(dir,{faultCopy=false}={}){
 const worker = await readFile(resolve(dir,'sw.js'),'utf8');
 const html = await readFile(resolve(dir,'index.html'),'utf8');
 const version=html.match(/src="app\.mjs\?v=([\w.-]+)"/)[1];
 const libraries=['vendor/maplibre-gl-5.24.0-atlas.10.js','vendor/maplibre-gl-5.24.0.css','vendor/pmtiles-4.2.1.js'];
 const paths=[...libraries,...worker.match(/const PRECACHE\s*=\s*\[([^\n]+)\];/)[1].matchAll(/'([^']+)'/g)].map(x=>typeof x==='string'?x:x[1]).filter(x=>x!=='./');
 const digest=b=>createHash('sha256').update(b).digest('hex');
 const pins=Object.fromEntries(await Promise.all(paths.map(async p=>[p,digest(await readFile(resolve(dir,p)))])));
 const matcher="await saveVersion(cache, version, response, hasCanvasEntry(html));\n  await migrate(cache, version);";
 if(worker.split(matcher).length!==2) throw Error('expected stock install shape');
 return worker.replace(matcher,`
  const pinVersion = ${JSON.stringify(version)};
  const pins = ${JSON.stringify(pins)};
  if (version !== pinVersion) throw new Error('Worker and root token differ');
  const stageName = 'atlas-pwa2-stage-' + crypto.randomUUID();
  const stage = await caches.open(stageName);
  const required = PRECACHE.filter(p => p !== './' && !(hasCanvasEntry(html) && GL_SHELL.has(p)));
  const earlier = await Promise.all((await caches.keys())
    .filter(n=>/^atlas-shell-\\d+$/.test(n) && n!==CACHE)
    .map(async n=>{const c=await caches.open(n);return [c,(await keptVersions(c))[0]];}));
  const hex = bytes => [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('');
  const check = async (res,p) => {
    if (!res || !res.ok || res.type==='opaque') return null;
    const bytes = await res.clone().arrayBuffer();
    return hex(await crypto.subtle.digest('SHA-256',bytes))===pins[p] ? bytes : null;
  };
  try {
    // Bound concurrency and don't expose root HTML before all pinned writes.
    for(let i=0;i<required.length;i+=8) await Promise.all(required.slice(i,i+8).map(async p=>{
      const absolute=new URL(p,self.registration.scope).href;
      const key=versioned(absolute,version);
      for(const [old,oldVersion] of earlier){
        if(!oldVersion) continue;
        const prev=await old.match(versioned(absolute,oldVersion));
        const bytes=await check(prev,p);
        if(!bytes) continue;
        // Discard the previous request URL, preserving checked response metadata.
        const headers=new Headers(prev.headers);
        // Cache reads expose decoded bytes. An encoded length/encoding is stale.
        headers.delete('content-encoding');headers.delete('content-length');
        await stage.put(key,new Response(bytes,{headers,status:prev.status,statusText:prev.statusText}));
        return;
      }
      const fetched=await fetch(key,{cache:'no-cache'});
      if(!await check(fetched,p)) throw new Error('shell pin mismatch: '+p);
      await stage.put(key,fetched);
    }));
    // Stock readers use a numeric cache; stage stays outside the stock prefix.
    // Write all versioned and plain aliases to the numeric bridge, migrate prior
    // pins, then publish the root-document alias as the visibility boundary.
    let copied=0;
    for(const p of required){
      const absolute=new URL(p,self.registration.scope).href;
      const pinned=versioned(absolute,version);
      const saved=await stage.match(pinned);
      if(!saved) throw new Error('missing verified stage response '+p);
      await cache.put(pinned,saved.clone());
      await cache.put(absolute,saved);
      copied++;
      if (${faultCopy} && copied===3) throw new DOMException('injected copy failure','QuotaExceededError');
    }
    await cache.put(new URL('__versions',self.registration.scope).href,
      new Response(JSON.stringify([version]),{headers:{'content-type':'application/json'}}));
    await migrate(cache,version);
    await cache.put(new URL('./',self.registration.scope).href,response);
  } finally {
    await caches.delete(stageName);
  }`);
}
