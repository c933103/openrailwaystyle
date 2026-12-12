export function addDigestReuse(source, preserveWarmWrites=false) {
  const needle = '  const current = (await keptVersions(cache))[0] === version;';
  if (!source.includes(needle)) throw Error('Worker source is not the expected baseline');
  const probe=source.replace(needle, `  const [previous] = await keptVersions(cache);
  const current = previous === version;
  const scope = self.registration.scope;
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
    .replace('(await cache.match(key))?.url !== pinned','!correctProvenance(await cache.match(key))');
}

export function countCacheWrites(source) {
  return source + `
  const put = Cache.prototype.put;
  const counters = {assetWrites:0, keys:[]};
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
