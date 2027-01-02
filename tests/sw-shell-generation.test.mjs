import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {createHash,webcrypto} from 'node:crypto';
import {createContext,runInContext} from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import {bindShellGeneration,verifyShellGeneration} from '../scripts/bind-shell-generation.mjs';

const worker=await readFile(new URL('../styles/sw.js',import.meta.url),'utf8');
const evaluate=()=> {
  const c=createContext({URL,Response,Headers,AbortController,setTimeout,clearTimeout,self:{registration:{scope:'https://test.invalid/'},addEventListener(){}}});
  runInContext(worker,c);
  return JSON.parse(runInContext('JSON.stringify(PRECACHE)',c)).filter(x=>x!=='./');
};
const paths=evaluate();
const digest=txt=>createHash('sha256').update(txt).digest('hex');
const payload=(gen,p)=>gen+'::'+p;
const manifest=gen=>({version:gen,files:Object.fromEntries(paths.map(p=>[p,digest(payload(gen,p))]))});
const html=(gen,manifestData=manifest(gen))=>'<html data-flat-entry="staged"><head><script type="application/json" id="atlas-shell-manifest">'+JSON.stringify(manifestData)+'</script></head><script type="module" src="app.mjs?v='+gen+'"></script></html>';
const response=(text)=>new Response(text,{headers:{'Content-Type':'text/html'}});
const version=async r=>(await r.text()).match(/app\.mjs\?v=([\w.-]+)/)[1];

function harness(scope,prior='old',bound=null){
  const hooks=new Map(),cacheValues=new Map(),fetches=[],writes=[],opened=[];
  if(prior){
    cacheValues.set(scope,response(html(prior)));
    for(const p of paths)cacheValues.set(scope+p+'?v='+prior,response(payload(prior,p)));
  }
  let next='new',badPath=null,bodyGeneration=null,providedManifest,offline=false;
  const fonts=new Map(),foreign=new Map(),victims=[];
  const fontSlice=scope+'fonts/rare-han-v1/200.woff2',fontIndex=scope+'fonts/rare-han-v1/index.json';
  const makeCache=rows=>({match:async k=>rows.get(k.url??String(k))?.clone(),keys:async()=>[...rows.keys()].map(url=>({url})),put:async(k,r)=>rows.set(String(k),r.clone()),delete:async k=>{victims.push(k.url??k);return rows.delete(k.url??k)}});
  let receiptFailure=null;
  let priorWorkerCache=null;
  const oldCacheName='atlas-shell-158';
  fonts.set(fontSlice,response('optional slice'));fonts.set(fontIndex,response('font index'));foreign.set(scope+'other',response('unrelated'));
  const cache={
    async match(key){return cacheValues.get(String(key))?.clone();},
    async put(key,res){writes.push(String(key));
      if(String(key).includes('__shell_manifest')&&receiptFailure&&(receiptFailure==='InvalidStateError'||fonts.has(fontSlice)))throw new DOMException('receipt refused',receiptFailure);
      cacheValues.set(String(key),res.clone());},
    async keys(){return [...cacheValues.keys()].map(url=>({url}));},
    async delete(key){return cacheValues.delete(key.url??key);},
  };
  // Unit test the verified immutable alias policy independently of a
  // multi-megabyte generated vendor file. The native migration fixture also
  // uses the actual pinned MapLibre asset and actual WebCrypto SHA-256.
  const validGL='fixture valid MapLibre',glPin='25ea90cbfef1cbfc8a1e124ba3d8625eba3bb65d83b6efe5f669218c3fa29c37';
  const crypto={subtle:{digest:async(algorithm,bytes)=>{
    if(Buffer.from(bytes).toString()===validGL)return Uint8Array.from(Buffer.from(glPin,'hex')).buffer;
    return webcrypto.subtle.digest(algorithm,bytes);
  }}};
  const cx=createContext({URL,Response,Headers,AbortController,setTimeout,clearTimeout,location:new URL(scope),
    self:{crypto,registration:{scope},skipWaiting:async()=>{},addEventListener:(n,fn)=>hooks.set(n,fn)},
    DOMException,caches:{open:async n=>{opened.push(n);return n==='atlas-label-fonts-v1'?makeCache(fonts):n===oldCacheName&&priorWorkerCache?makeCache(priorWorkerCache):cache;},keys:async()=>priorWorkerCache?[oldCacheName]:[]},
    fetch:async input=>{
      const u=new URL(input.url??input),p=u.pathname.slice(new URL(scope).pathname.length);fetches.push(u.href);
      if(offline)throw new Error('Offline');
      if(!p||p==='index.html')return response(html(next,providedManifest??manifest(next)));
      const gen=badPath===p?bodyGeneration:next;
      return response(payload(gen,p));
    }});
  const source=bound?worker.replace('const BOUND_GENERATION = null;','const BOUND_GENERATION = '+JSON.stringify(bound)+';'):worker;
  runInContext(source,cx);
  return {opened,cacheValues,fetches,writes,fonts,foreign,victims,fontSlice,fontIndex,
    failReceipt(name){receiptFailure=name;},
    preceding(gen,gl,{assets=paths,receipt=true}={}){
      const historical={version:gen,files:Object.fromEntries(assets.map(p=>[p,digest(payload(gen,p))]))};
      priorWorkerCache=new Map([[scope,response(html(gen,historical))],...assets.map(p=>[scope+p+'?v='+gen,response(payload(gen,p))])]);
      if(receipt&&/--g[a-f0-9]{64}$/.test(gen)){
        const stored=receipt==='corrupt'?{...historical.files,'app.mjs':digest('corrupt')}:historical.files;
        priorWorkerCache.set(scope+'__shell_manifest?v='+gen,new Response(JSON.stringify(stored)));
      }
      if(gl)priorWorkerCache.set(scope+'vendor/maplibre-gl-5.24.0-atlas.16.js',new Response(gl==='bad-bytes'?'corrupt MapLibre':validGL,{headers:{'Content-Type':gl==='bad-type'?'text/plain':'text/javascript'}}));
      cacheValues.clear();},
    setNext(v){next=v;},bad(p,g){badPath=p;bodyGeneration=g;},manifest(m){providedManifest=m;},offline(){offline=true;},async send(path,mode='same-origin'){let out;hooks.get('fetch')({request:{method:'GET',mode,url:new URL(path,scope).href},respondWith(p){out=p;},waitUntil(p){p.catch(()=>{});}});return out;},async nav(){return this.send('./','navigate');},async install(){let out;hooks.get('install')({waitUntil(p){out=p;}});return out;}};
}
for(const scope of ['https://test.invalid/','https://test.invalid/maps/']){
  test('valid generation accepted '+scope,async()=>{
    const h=harness(scope);
    assert.equal(await version(await h.nav()),'new');
    assert.equal(await (h.cacheValues.get(scope+'app.mjs?v=new')).text(),payload('new','app.mjs'));
  });
  test('deployment flips one required body after HTML; previous graph stays '+scope,async()=>{
    const h=harness(scope);h.bad('app.css','later');
    assert.equal(await version(await h.nav()),'old');
    assert.equal(h.writes.length,0);
    assert.equal(await (h.cacheValues.get(scope+'app.mjs?v=old')).text(),payload('old','app.mjs'));
    assert.equal(h.cacheValues.has(scope+'app.css?v=new'),false);
  });
  test('first controlled navigation does not reveal mixed generation '+scope,async()=>{
    const h=harness(scope,null);h.bad('app.css','later');
    await assert.rejects(h.nav(),/Shell generation mismatch/);
    assert.equal(h.writes.length,0);
  });
  test('same cache token cannot overwrite existing different generation bytes '+scope,async()=>{
    const h=harness(scope,'new');
    const m=manifest('new');m.files['app.css']=digest(payload('later','app.css'));
    h.manifest(m);h.bad('app.css','later');
    assert.equal(await version(await h.nav()),'new');
    assert.equal(h.writes.length,0);
    assert.equal(await (h.cacheValues.get(scope+'app.css?v=new')).text(),payload('new','app.css'));
  });
  test('partial manifest cannot downgrade validation '+scope,async()=>{
    const h=harness(scope);let m=manifest('new');delete m.files['app.css'];h.manifest(m);
    assert.equal(await version(await h.nav()),'old');
    assert.equal(h.writes.length,0);
  });
  test('retained generation does not accept incorrect lazy module after deploy '+scope,async()=>{
    const gen='same--g'+'a'.repeat(64),h=harness(scope);
    h.setNext(gen); assert.equal(await version(await h.nav()),gen);
    const url=scope+'feature-inspector.mjs?v='+gen;
    h.cacheValues.delete(url);
    h.setNext('future');
    await assert.rejects(h.send('feature-inspector.mjs?v='+gen),/Shell generation mismatch/);
    assert.equal(h.cacheValues.has(url),false);
    h.setNext(gen);
    assert.equal(await (await h.send('feature-inspector.mjs?v='+gen)).text(),payload(gen,'feature-inspector.mjs'));
    assert.equal(h.cacheValues.has(url),true);
    h.cacheValues.set(url,response('wrong cached bytes'));
    assert.equal(await (await h.send('feature-inspector.mjs?v='+gen)).text(),payload(gen,'feature-inspector.mjs'));
  });
  test('verified retained manifest can repair corrupt pin without changing its identity '+scope,async()=>{
    const gen='same--g'+'c'.repeat(64),h=harness(scope);
    h.setNext(gen); assert.equal(await version(await h.nav()),gen);
    const url=scope+'app.css?v='+gen;
    h.cacheValues.set(url,response('corrupt'));
    assert.equal(await version(await h.nav()),gen);
    assert.equal(await h.cacheValues.get(url).clone().text(),payload(gen,'app.css'));
    const altered=manifest(gen);altered.files['app.css']=digest(payload('later','app.css'));
    h.manifest(altered);h.bad('app.css','later');const before=h.writes.length;
    assert.equal(await version(await h.nav()),gen);
    assert.equal(h.writes.length,before);
    assert.equal(await h.cacheValues.get(url).clone().text(),payload(gen,'app.css'));
  });
  test('unknown derived version cannot use current deployment bytes '+scope,async()=>{
    const gen='dropped--g'+'b'.repeat(64),h=harness(scope);
    await assert.rejects(h.send('feature-inspector.mjs?v='+gen),/Unknown shell generation/);
    assert.equal(h.fetches.length,0);
  });
  test('offline legitimate previous generation remains '+scope,async()=>{
    const h=harness(scope);h.offline();
    assert.equal(await version(await h.nav()),'old');
  });
}
test('producer binds all staged shell assets; exact packaged bytes and no source drift',async t=>{
  const root=await mkdtemp(join(tmpdir(),'atlas-shell-binding-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const raw='<html><head></head><script type="module" src="app.mjs?v=release-1" data-atlas-bundle="1"></script></html>';
  await writeFile(join(root,'index.html'),raw);await writeFile(join(root,'sw.js'),worker);
  for(const p of paths){await mkdir(dirname(join(root,p)),{recursive:true});await writeFile(join(root,p),payload('release-1',p));}
  const binding=await bindShellGeneration(root);
  assert.match(binding.version,/^release-1--g[a-f0-9]{64}$/);
  assert.deepEqual(binding.files,manifest('release-1').files);
  const final=await readFile(join(root,'index.html'),'utf8');
  const entryDigest='sha256-'+Buffer.from(binding.files['app.mjs'],'hex').toString('base64');
  assert.ok(final.includes('integrity="'+entryDigest+'"'));
  assert.ok(final.indexOf('type="importmap"')<final.indexOf('type="module"'));
  assert.equal(final.replace(/<script type="application\/json" id="atlas-shell-manifest">[^<]*<\/script>\n/,'')
    .replace(/\n<script type="importmap" id="atlas-shell-integrity">[^<]*<\/script>/,'')
    .replace(/ integrity="sha256-[A-Za-z0-9+/=]+"/g,'').replaceAll(binding.version,'release-1'),raw);
  assert.deepEqual(await verifyShellGeneration(root),binding);
  await writeFile(join(root,'index.html'),final.replace(' integrity="'+entryDigest+'"',''));
  await assert.rejects(verifyShellGeneration(root),/integrity metadata mismatch/);
  await writeFile(join(root,'index.html'),final);
  await assert.rejects(bindShellGeneration(root),/already bound|Missing unbound worker/);
  await writeFile(join(root,'index.html'),raw);
  await writeFile(join(root,'sw.js'),worker);
  await writeFile(join(root,'app.mjs'),"import './imagery-regions.mjs?v=release-1'; // ?v=release-10");
  const changed=await bindShellGeneration(root);
  assert.notEqual(changed.version,binding.version);
  const code=await readFile(join(root,'app.mjs'),'utf8');
  assert.ok(code.includes('?v='+changed.version));
  assert.ok(code.includes('?v=release-10'));
  assert.equal(changed.files['app.mjs'],digest(code));
  assert.deepEqual(await verifyShellGeneration(root),changed);
  const boundWorker=await readFile(join(root,'sw.js'),'utf8');
  assert.ok(boundWorker.includes('const BOUND_GENERATION = '+JSON.stringify(changed.version)+';'));
  await writeFile(join(root,'sw.js'),worker);
  await assert.rejects(verifyShellGeneration(root),/Worker generation mismatch/);
  await writeFile(join(root,'sw.js'),boundWorker);
  await writeFile(join(root,'app.css'),'provider changed a file after review');
  await assert.rejects(verifyShellGeneration(root),/Shell byte mismatch: app.css/);
  for(const p of paths)await writeFile(join(root,p),payload('release-1',p));
  await writeFile(join(root,'sw.js'),worker);
  await writeFile(join(root,'index.html'),raw.replace('</head>','<meta name="fixture" content="changed"></head>'));
  const htmlOnly=await bindShellGeneration(root);
  assert.notEqual(htmlOnly.version,binding.version);
  assert.deepEqual(htmlOnly.files,binding.files);
});

for(const scope of ['https://test.invalid/','https://test.invalid/maps/']){
  test('generation receipt is a required quota-recoverable write '+scope,async()=>{
    const gen='new--g'+'d'.repeat(64),h=harness(scope);
    h.setNext(gen);h.failReceipt('QuotaExceededError');
    assert.equal(await version(await h.nav()),gen);
    assert.deepEqual(h.victims,[h.fontSlice]);
    assert(h.fonts.has(h.fontIndex)&&h.foreign.size===1);
    h.offline();
    assert.equal(await (await h.send('feature-inspector.mjs?v='+gen)).text(),payload(gen,'feature-inspector.mjs'));
    assert.equal(await version(await h.nav()),gen);
  });
  test('non-quota receipt failure retains previous shell without reclaim '+scope,async()=>{
    const gen='new--g'+'e'.repeat(64),h=harness(scope);
    h.setNext(gen);h.failReceipt('InvalidStateError');
    assert.equal(await version(await h.nav()),'old');
    assert.equal(h.victims.length,0);
    assert.equal(await (await h.send('feature-inspector.mjs?v=old')).text(),payload('old','feature-inspector.mjs'));
    assert(h.fonts.has(h.fontIndex)&&h.fonts.has(h.fontSlice));
  });
  test('migration receipt reclaims only optional slice and preserves previous derived lazy asset '+scope,async()=>{
    const old='old--g'+'f'.repeat(64),next='new--g'+'a'.repeat(64),h=harness(scope);
    h.preceding(old);h.setNext(next);h.failReceipt('QuotaExceededError');
    await h.install();
    assert.deepEqual(h.victims,[h.fontSlice]);
    assert(h.fonts.has(h.fontIndex)&&h.foreign.size===1);
    h.offline();
    assert.equal(await (await h.send('feature-inspector.mjs?v='+old)).text(),payload(old,'feature-inspector.mjs'));
    assert.equal(await (await h.send('feature-inspector.mjs?v='+next)).text(),payload(next,'feature-inspector.mjs'));
    assert.equal(await version(await h.nav()),next);
  });
}

for(const scope of ['https://test.invalid/','https://test.invalid/maps/']){
  for(const control of ['valid','bad-bytes','bad-type']){
    test('migration verifies current optional WebGL immutable alias '+control+' '+scope,async()=>{
      const h=harness(scope),old='old--g'+'f'.repeat(64),next='new--g'+'d'.repeat(64);
      h.preceding(old,control);h.setNext(next);await h.install();
      const alias=h.cacheValues.get(scope+'vendor/maplibre-gl-5.24.0-atlas.16.js');
      if(control==='valid')assert.equal(await alias?.text(),'fixture valid MapLibre');
      else assert.equal(alias,undefined);
    });
  }
}

for(const scope of ['https://test.invalid/','https://test.invalid/maps/']){
  test('migration preserves a historical generation with a different asset set '+scope,async()=>{
    const old='old--g'+'c'.repeat(64),next='new--g'+'d'.repeat(64),h=harness(scope);
    const assets=paths.filter(p=>p!=='feature-inspector.mjs').concat('retired-worker.mjs');
    h.preceding(old,null,{assets});
    h.setNext(next);
    await h.install();
    h.offline();
    assert.equal(await (await h.send('retired-worker.mjs?v='+old)).text(),payload(old,'retired-worker.mjs'));
    assert.equal(await (await h.send('feature-inspector.mjs?v='+next)).text(),payload(next,'feature-inspector.mjs'));
    assert.equal(await version(await h.nav()),next);
  });
  for(const receipt of [false,'corrupt']){
    test('migration rejects a missing or corrupt historical receipt '+receipt+' '+scope,async()=>{
      const old='old--g'+'c'.repeat(64),next='new--g'+'d'.repeat(64),h=harness(scope);
      h.preceding(old,null,{receipt});
      h.setNext(next);
      await assert.rejects(h.install(),/Historical shell receipt mismatch/);
      assert(!h.cacheValues.has(scope));
    });
  }
}
test('incoming generation still requires the current asset set',async()=>{
  const h=harness('https://test.invalid/'),next='new--g'+'d'.repeat(64);
  const candidate=manifest(next);
  delete candidate.files['feature-inspector.mjs'];
  h.setNext(next);
  h.manifest(candidate);
  await assert.rejects(h.install(),/Incomplete shell generation manifest/);
});

for(const scope of ['https://test.invalid/','https://test.invalid/maps/']){
  test('incoming generation can replace a pre-manifest worker that already cached its HTML '+scope,async()=>{
    const token='new--g'+'f'.repeat(64),h=harness(scope);
    h.preceding(token,null,{receipt:false});
    h.setNext(token);
    await h.install();
    h.offline();
    const receipt=await h.cacheValues.get(scope+'__shell_manifest?v='+token).json();
    assert.deepEqual(receipt,manifest(token).files);
    assert.equal(await version(await h.nav()),token);
  });
}

for(const scope of ['https://test.invalid/','https://test.invalid/maps/']){
  for(const asset of ['app.mjs','app.css','vendor/reference-gzip.js','fonts/rare-han-v1/index.json']){
    test('parent worker leaves a newly opened child app asset to its origin '+scope+asset,async()=>{
      const h=harness(scope);
      assert.equal(await h.send('new-app/'+asset+'?v=child-generation'),undefined);
      assert.deepEqual(h.fetches,[]);
    });
  }
  test('registration still controls its own shell '+scope,async()=>{
    const h=harness(scope);
    assert.equal(await version(await h.nav()),'new');
    h.offline();
    assert.equal(await (await h.send('feature-inspector.mjs?v=new')).text(),payload('new','feature-inspector.mjs'));
  });
}


for(const scope of ['https://test.invalid/','https://test.invalid/maps/']){
  test('bound install rejects other-generation HTML before opening storage '+scope,async()=>{
    const target='target--g'+'d'.repeat(64),unrelated='unrelated--g'+'c'.repeat(64),h=harness(scope,null,target);
    h.setNext(unrelated);
    await assert.rejects(h.install(),/Worker and shell generation mismatch/);
    assert.deepEqual(h.opened,[]);
    h.setNext(target);
    await h.install();
    const name='atlas-bound-shell-v1:'+encodeURIComponent(scope)+':'+target;
    assert.deepEqual([...new Set(h.opened)],[name]);
    assert.equal(await version(await h.nav()),target);
  });
  test('outgoing bound worker retains its own graph across a newer navigation '+scope,async()=>{
    const target='target--g'+'d'.repeat(64),unrelated='unrelated--g'+'c'.repeat(64),h=harness(scope,null,target);
    h.setNext(target);
    await h.install();
    const before=h.writes.length;
    h.setNext(unrelated);
    assert.equal(await version(await h.nav()),target);
    assert.equal(h.writes.length,before);
    assert.equal(h.cacheValues.has(scope+'app.mjs?v='+unrelated),false);
    assert.equal(await (await h.send('feature-inspector.mjs?v='+target)).text(),payload(target,'feature-inspector.mjs'));
  });
}
