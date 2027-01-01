// Bind the final, already packaged shell to the exact served asset bytes.
// This is a consistency manifest, not an independent publisher signature.
import {readFile, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

// An HTML document can start before its service worker controls the page.
// Bind DOM and early-fetch entry points to the same verified manifest. The
// import-map integrity table also protects nested native imports on supporting
// engines; app-owned lazy imports use an explicit SRI module load as well.
export function bindEntryIntegrity(html, manifest) {
  const sri = path => {
    const digest=manifest.files[path];
    assert.match(digest||'', /^[a-f0-9]{64}$/, 'Missing shell digest: '+path);
    return 'sha256-'+Buffer.from(digest,'hex').toString('base64');
  };
  const integrity = {};
  for(const path of Object.keys(manifest.files)) if(/\.(?:mjs|js)$/.test(path)) {
    integrity['./'+path+'?v='+manifest.version]=sri(path);
    integrity['./'+path]=sri(path);
  }
  // Insert before the first modulepreload or module script; relative URLs
  // resolve against the actual document scope, not the origin root.
  const map='<script type="importmap" id="atlas-shell-integrity">'+JSON.stringify({integrity})+'</script>';
  html=/<meta charset="[^"]+">/i.test(html)
    ? html.replace(/<meta charset="[^"]+">/i,match=>match+'\n'+map)
    : html.replace('<head>','<head>\n'+map);
  html=html.replace(/<(link|script)\b[^>]*>/g, tag => {
    if(!/(?:rel="(?:modulepreload|preload|stylesheet)"|type="module")/.test(tag))return tag;
    const uri=tag.match(/ (?:href|src|data-href)="([^"]+)"/)?.[1];
    if(!uri||!Object.hasOwn(manifest.files,uri.split('?')[0]))return tag;
    if(/ integrity="/.test(tag))throw new Error('Unexpected prior shell integrity');
    return tag.slice(0,-1)+' integrity="'+sri(uri.split('?')[0])+'">';
  });
  // The style preload starts from markup before app.mjs. Its own fetch and
  // both application attempts must use the same integrity bytes.
  html=html.replace(/(<script id="startup-style" data-style-url="([^"]+)")/,(_,prefix,url)=>prefix+' data-style-integrity="'+sri(url.split('?')[0])+'"');
  // A preload without the integrity metadata of the eventual script
  // cannot be reused by the browser. Preserve the conditional discovery.
  html=html.replace(/(<script id="startup-(?:terrain|renderer)-preload" data-href="([^"]+)")/g,
    (_,prefix,url)=>prefix+' data-preload-integrity="'+sri(url.split('?')[0])+'"');
  return html;
}

export async function bindShellGeneration(root) {
  const htmlPath = join(root, 'index.html');
  const [html, worker] = await Promise.all([
    readFile(htmlPath, 'utf8'), readFile(join(root, 'sw.js'), 'utf8'),
  ]);
  const workerMarker = 'const BOUND_GENERATION = null;';
  assert.ok(worker.includes(workerMarker), 'Missing unbound worker generation marker');
  const sourceVersion = html.match(/src="app\.mjs\?v=([\w.-]+)"/)?.[1];
  assert.ok(sourceVersion && /data-atlas-bundle="1"/.test(html), 'Require packaged startup');
  assert.ok(html.includes('</head>'), 'Missing head');
  assert.ok(!html.includes('id="atlas-shell-manifest"') && !/--g[a-f0-9]{64}$/.test(sourceVersion), 'Shell already bound');
  // The worker's static precache list is the single definition; reject any
  // unsupported change to its grammar rather than generating a partial list.
  const items = worker.match(/const PRECACHE = \[(.*?)\];/s)?.[1];
  const libs = worker.match(/const LIBRARIES = \[(.*?)\];/s)?.[1];
  assert.ok(items && libs, 'Missing static shell asset list');
  const parse = text => text.split(',').map(x => {
    const match = x.trim().match(/^'([a-zA-Z0-9.\/-]+)'$/);
    assert.ok(match, 'Unexpected precache list item: '+x);
    return match[1];
  });
  const paths = [...new Set(parse(items.replace('...LIBRARIES',libs)))].filter(x=>x!=='./');
  const assets = await Promise.all(paths.map(async path => {
    assert.ok(!path.split('/').includes('..') && !path.startsWith('/'), 'Invalid asset path');
    return [path, await readFile(join(root,path))];
  }));
  assets.sort(([a],[b])=>a<b?-1:a>b?1:0);
  // A source release token alone is not a unique deployment identity.
  // Derive the suffix from sorted pre-binding assets (and the worker), then
  // bind all literal local version URLs to it before calculating final hashes.
  const hash = createHash('sha256');
  for (const [path, bytes] of [...assets,['index.html',Buffer.from(html)],['sw.js',Buffer.from(worker)]])
    hash.update(path+'\0'+bytes.length+'\0').update(bytes);
  const version = sourceVersion+'--g'+hash.digest('hex');
  const oldTag='?v='+sourceVersion, newTag='?v='+version;
  const escape = value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const literal = new RegExp(escape(oldTag)+'(?=[^\\w.-]|$)','g');
  const bind = text=>text.replace(literal,newTag);
  const entries = [];
  for (const [path, original] of assets) {
    const bytes = /\.(?:mjs|js|css)$/.test(path) ? Buffer.from(bind(original.toString('utf8'))) : original;
    if (!bytes.equals(original)) await writeFile(join(root,path),bytes);
    entries.push([path,createHash('sha256').update(bytes).digest('hex')]);
  }
  const manifest = {version,files:Object.fromEntries(entries)};
  const tag = '<script type="application/json" id="atlas-shell-manifest">'+JSON.stringify(manifest)+'</script>';
  await writeFile(join(root,'sw.js'),worker.replace(workerMarker,'const BOUND_GENERATION = '+JSON.stringify(version)+';'));
  await writeFile(htmlPath,bindEntryIntegrity(bind(html).replace('</head>',tag+'\n</head>'),manifest));
  return manifest;
}
export async function verifyShellGeneration(root) {
  const html=await readFile(join(root,'index.html'),'utf8');
  const token=html.match(/src="app\.mjs\?v=([\w.-]+)"/)?.[1];
  const marker=html.match(/<script type="application\/json" id="atlas-shell-manifest">([^<]*)<\/script>/);
  assert.ok(marker && /--g[a-f0-9]{64}$/.test(token||''),'Missing bound shell generation');
  const manifest=JSON.parse(marker[1]);
  assert.equal(manifest.version,token);
  // Remove only the generated metadata and rebuild to check tampering with
  // preload/script/CSS pins or the relative import-map integrity table.
  const stripped=html.replace(/\n<script type="importmap" id="atlas-shell-integrity">[^<]*<\/script>/,'')
    .replace(/ (?:integrity|data-style-integrity|data-preload-integrity)="sha256-[A-Za-z0-9+/=]+"/g,'');
  assert.equal(bindEntryIntegrity(stripped,manifest),html,'Shell entry integrity metadata mismatch');
  const worker=await readFile(join(root,'sw.js'),'utf8');
  assert.ok(worker.includes('const BOUND_GENERATION = '+JSON.stringify(token)+';'),'Worker generation mismatch');
  const list = worker.match(/const PRECACHE = \[(.*?)\];/s)?.[1];
  const libs = worker.match(/const LIBRARIES = \[(.*?)\];/s)?.[1];
  assert.ok(list && libs);
  const paths=list.replace('...LIBRARIES',libs).split(',').map(x=>{
    const m=x.trim().match(/^'([a-zA-Z0-9.\/-]+)'$/);assert.ok(m);return m[1];
  }).filter(x=>x!=='./');
  assert.deepEqual(Object.keys(manifest.files).sort(),[...new Set(paths)].sort());
  for (const [path,expected] of Object.entries(manifest.files)) {
    assert.ok(!path.split('/').includes('..') && !path.startsWith('/'));
    const bytes=await readFile(join(root,path));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),expected,'Shell byte mismatch: '+path);
  }
  return manifest;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args=process.argv.slice(2),verify=args[0]==='--verify';
  const root=resolve(args[verify?1:0]||'styles');
  const manifest=await (verify?verifyShellGeneration(root):bindShellGeneration(root));
  console.log(verify?'Verified':'Bound',Object.keys(manifest.files).length,'assets to version',manifest.version);
}
