export function addDigestReuse(source, preserveWarmWrites=false, cap=128, streaming=false, staged=false) {
  const needle = '  const current = (await keptVersions(cache))[0] === version;';
  if (!source.includes(needle)) throw Error('Worker source is not the expected baseline');
  const probe=source.replace(needle, `  const [previous] = await keptVersions(cache);
  const current = previous === version;
  const scope = self.registration.scope;
  const scratch = new Set();
  const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
  let pins;
  if (!current && previous && self.crypto?.subtle) try {
    const manifest = await fetch(new URL(versioned('__shell-probe.json', version), scope), {cache: 'no-cache'});
    if (manifest.ok && manifest.url === new URL(versioned('__shell-probe.json', version), scope).href) {
      const declared = await manifest.json();
      if (declared.version === version && Object.getPrototypeOf(declared.files) === Object.prototype &&
          neededPaths().every(path => Object.hasOwn(declared.files, path) &&
            /^[a-f0-9]{64}$/.test(declared.files[path].sha) &&
            typeof declared.files[path].type === 'string')) pins = declared.files;
    }
  } catch { /* unavailable/invalid manifest: use existing network behavior */ }
  function neededPaths() {
    return PRECACHE.filter(path => path !== './' && !(canvasEntry && GL_SHELL.has(path)));
  }`).replace('    const response = await fetch(versioned(key, version),', `    const pin = pins?.[path];
    if (pin) try {
      const old = await cache.match(versioned(key, previous));
      if (old?.ok && old.type !== 'opaque' && old.headers.get('content-type') === pin.type) {
        const bytes = await old.arrayBuffer();
        if (await digest(bytes) === pin.sha) {
          // A synthetic response has no stale response URL. Strip the old
          // transport/cache metadata; the decoded bytes were just verified.
          return [key, new Response(bytes, {headers:{'content-type':pin.type}}), false];
        }
      }
    } catch { /* missing, unreadable or mismatched cached copy: fetch */ }
    const response = await fetch(versioned(key, version),`).replace('    await response.clone().arrayBuffer();\n    return [key, response, false];', `    const bytes = await response.clone().arrayBuffer();
    if (pin && (response.headers.get('content-type') !== pin.type || await digest(bytes) !== pin.sha)) throw new Error('Shell manifest mismatch: '+path);
    return [key, response, false];`);
  if (!preserveWarmWrites) return probe;
  return probe.replace("new Response(bytes, {headers:{'content-type':pin.type}})", "new Response(bytes, {headers:{'content-type':pin.type,'x-atlas-probe-verified-version':version}})")
    .replace('const unchanged = current && alreadyVersioned && response.url === pinned;', `const correctProvenance = r => r?.url === pinned ||
      (r?.url === '' && r.headers.get('x-atlas-probe-verified-version') === version);
    const unchanged = current && alreadyVersioned && correctProvenance(response);`)
    .replace('(await cache.match(key))?.url !== pinned','!correctProvenance(await cache.match(key))')
    .replace('  const readAsset = async path => {', `  const probe = {version, inFlight:0, peakConcurrent:0, inFlightBytes:0, peakDigestArrayBytes:0,
    hashCalls:0, hashedBytes:0, reusedBytes:0, accepted:0, mismatch:0, durationMs:0, oldestMs:0, wasmCalls:0, streamBytes:0, maxChunkBacking:0, wasmMs:0};
  counters.reads.push(probe);
  const waiting=[];
  const acquire=()=>probe.inFlight < ${cap}
    ? (probe.inFlight++, Promise.resolve()) : new Promise(ok=>waiting.push(ok));
  const release=()=>{const next=waiting.shift();if(next)next();else probe.inFlight--;};
  const readPrior=async (key,pin)=>{
    await acquire();
    probe.peakConcurrent=Math.max(probe.peakConcurrent,probe.inFlight);
    let retained=0;
    const start=performance.now();
    try {
      const old=await cache.match(versioned(key,previous));
      if (!old?.ok || old.type==='opaque' || old.headers.get('content-type')!==pin.type) return null;
      if(${streaming} && new URL(key).pathname.endsWith('/world.style.json')) {
        const begin=performance.now();
        if(${staged}) {
          const name='atlas-probe-scratch-'+crypto.randomUUID();
          const addr=new URL('__atlas_probe_staging',scope).href;
          scratch.add(name);
          const store=await caches.open(name);
          const hasher=await hashwasm.createSHA256();
          const reader=old.body.getReader({mode:'byob'});
          let total=0;probe.wasmCalls++;
          try {
            const stream = new ReadableStream({
              async pull(controller) {
                const {value,done}=await reader.read(new Uint8Array(64*1024));
                if(done){controller.close();return;}
                const size=value.buffer.byteLength;
                probe.inFlightBytes+=size;
                probe.peakDigestArrayBytes=Math.max(probe.peakDigestArrayBytes,probe.inFlightBytes);
                probe.maxChunkBacking=Math.max(probe.maxChunkBacking,size);
                hasher.update(value);total+=value.byteLength;
                controller.enqueue(value);
                probe.inFlightBytes-=size;
              },
              cancel(reason){return reader.cancel(reason);}
            });
            // The only consumer of this response is the scratch-cache write.
            await store.put(addr,new Response(stream,{headers:{'content-type':pin.type,'x-atlas-probe-verified-version':version}}));
            probe.wasmMs=performance.now()-begin;probe.streamBytes=total;
            probe.hashCalls++;probe.hashedBytes+=total;
            if(hasher.digest('hex')!==pin.sha){probe.mismatch++;return null;}
            probe.accepted++;probe.reusedBytes+=total;
            return {open:()=>store.match(addr)};
          } finally {
            reader.releaseLock();
          }
        }
        const output=new Response(old.body,{headers:{'content-type':pin.type,'x-atlas-probe-verified-version':version}});
        // Verify a tee of the same immutable response before returning it to
        // the existing atomic write loop; the unread tee may buffer natively.
        const reader=output.clone().body.getReader({mode:'byob'});
        const hasher=await hashwasm.createSHA256();
        let total=0;probe.wasmCalls++;
        for(;;){
          const {done,value}=await reader.read(new Uint8Array(64*1024));
          if(done)break;
          retained=value.buffer.byteLength;probe.inFlightBytes+=retained;
          probe.peakDigestArrayBytes=Math.max(probe.peakDigestArrayBytes,probe.inFlightBytes);
          probe.maxChunkBacking=Math.max(probe.maxChunkBacking,retained);
          hasher.update(value);total+=value.byteLength;
          probe.inFlightBytes-=retained;retained=0;
        }
        const hex=hasher.digest('hex');
        probe.wasmMs=performance.now()-begin;probe.streamBytes=total;
        probe.hashCalls++;probe.hashedBytes+=total;
        if(hex!==pin.sha){probe.mismatch++;return null;}
        probe.accepted++;probe.reusedBytes+=total;
        return output;
      }
      const bytes=await old.arrayBuffer();
      retained=bytes.byteLength;probe.inFlightBytes+=retained;
      probe.hashCalls++;probe.hashedBytes+=retained;
      probe.peakDigestArrayBytes=Math.max(probe.peakDigestArrayBytes,probe.inFlightBytes);
      if(await digest(bytes)!==pin.sha){probe.mismatch++;return null;}
      probe.accepted++;probe.reusedBytes+=retained;
      return new Response(bytes,{headers:{'content-type':pin.type,'x-atlas-probe-verified-version':version}});
    } catch { return null; }
    finally {
      probe.inFlightBytes-=retained;release();
      const ms=performance.now()-start;probe.durationMs+=ms;probe.oldestMs=Math.max(ms,probe.oldestMs);
    }
  };
  const readAsset = async path => {`)
    .replace(/    if \(pin\) try \{[\s\S]*?\n    \} catch \{ \/\* missing, unreadable or mismatched cached copy: fetch \*\/ \}/,
      `    if (pin) {
      const prior=await readPrior(key,pin);
      if(prior)return [key,prior,false];
    }`)
    .replace('  const files = await Promise.all(needed.map(readAsset));', `  try {
  const settled=await Promise.allSettled(needed.map(readAsset));
  const failed=settled.find(x=>x.status==='rejected');
  if(failed)throw failed.reason;
  const files=settled.map(x=>x.value);`)
    .replace('    const unchanged = current', `    if(response.open){
      // Match twice independently; publishing the style uses no body tee.
      await cache.put(pinned,await response.open());
      await cache.put(key,await response.open());
      continue;
    }
    const unchanged = current`)
    .replace('\n}\n\n// Brings the files', `\n  } finally {
    await Promise.allSettled([...scratch].map(name=>caches.delete(name)));
  }
}\n\n// Brings the files`);
}

export function countCacheWrites(source) {
  return source + `
  const put = Cache.prototype.put;
  const counters = {assetWrites:0, keys:[], reads:[]};
  Cache.prototype.put = function(key, res) {
    const url = new URL(typeof key === 'string' ? key : key.url, self.registration.scope);
    if (SHELL.test(url.pathname)) {counters.assetWrites++;counters.keys.push(url.pathname+url.search); }
    return put.call(this, key, res);
  };
  self.addEventListener('message', event => {
    if (event.data === 'probe-counter') event.ports[0].postMessage(counters);
  });
`;
}
