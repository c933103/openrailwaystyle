import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {inputIdentity, selectedGeneration, lastVerifiedGeneration, verifyStagedCommits} from '../scripts/extract-pages-handoff.mjs';

const hash = char => char.repeat(64), oid = char => char.repeat(40);
const day = n => '2026-11-' + n + 'T00:00:00Z';
const section = (c,n) => ({sha256:hash(c),sourceTimestamp:day(n)});
const old = {regions:{a:section('a',15),b:section('b',20),c:section('c',24)}, generation:'first'};
const advanced = {regions:{...old.regions,b:section('d',23)},generation:'second'};
const read = (id, identity, ref='a') => ({ref:oid(ref),marker:JSON.stringify({schema:1,complete:true,dataset:id,
  source:'extract', osmTimestamp:day(15), inputSha256:identity})});
const selected = {lifecycle:{source:'extract'}, 'branch-lines':{source:'overpass'}};
const gen = async (index, polar='c', builder='e') => (await selectedGeneration(selected,
  async s => {assert.equal(s,'lifecycle-extract-data');return read('lifecycle', inputIdentity(index,hash(builder),oid(polar)));})).generation;
const run = (id, conclusion='success') => ({id,head_branch:'main',event:'workflow_dispatch',conclusion,run_attempt:1});
const deploy = (generation, conclusion='success', published='success', when='01') => ({name:'deploy',conclusion,steps:[
  {name:'Deploy to GitHub Pages',conclusion:published,started_at:day(when)},
  ...(generation === undefined ? [] : [{name:'Retain verified extract generation '+generation,conclusion}]),
]});

test('an interior region and a polar update both change the generation at the same date bounds', async () => {
  assert.notEqual(await gen(old),await gen(advanced));
  assert.notEqual(await gen(old),await gen(old,'f'));
  assert.notEqual(await gen(old),await gen(old,'c','f'));
  assert.equal(await gen(old),await gen({regions:{c:old.regions.c,b:old.regions.b,a:old.regions.a},generation:'rerun'}));
  assert.throws(()=>inputIdentity({regions:{a:section('z',15)}},hash('e'),null),/digest/);
});

test('a replay compares with actual successful deployment, not with mutable before/after refs', async () => {
  const held=await gen(advanced), previous=await gen(old);
  const failed=run(3,'failure'), skipped=run(2), verified=run(1);
  const history=[failed,skipped,verified];
  const get=async (id,attempt) => {
    assert.equal(attempt,1);
    return id===2?[deploy(held,'skipped','skipped','02')]:id===1?[deploy(previous)]:[];
  };
  assert.equal(await lastVerifiedGeneration(history,get),previous);
  assert.notEqual(await lastVerifiedGeneration(history,get),held);
  const withAdvance=[run(4),...history];
  assert.equal(await lastVerifiedGeneration(withAdvance,async (id,attempt)=>id===4?[deploy(held,'success','success','04')]:get(id,attempt)),held);
  assert.equal(await lastVerifiedGeneration(withAdvance,async (id,attempt)=>id===4?[deploy(undefined,'success','success','04')]:get(id,attempt)),null,
    'a historic matching receipt cannot mask a newer unbound delivery');
});

test('a newer unverified publication invalidates a stale success even across reruns', async () => {
  const held=await gen(advanced);
  const runs=[{...run(3,'failure'),run_attempt:2},run(1)];
  const get=async (id,attempt) => {
    if (id===3 && attempt===2) return [deploy(undefined,'failure','skipped','04')];
    if (id===3) return [deploy(undefined,'failure','success','03')];
    return [deploy(held,'success','success','01')];
  };
  assert.equal(await lastVerifiedGeneration(runs,get),null);
});

test('source selection alone cannot certify skipped or wrong staging', () => {
  const expected={crossings:oid('f'),'axle-load':oid('e')};
  assert.throws(()=>verifyStagedCommits(expected,[['axle-load',oid('e')]]),/crossings/);
  assert.throws(()=>verifyStagedCommits(expected,[['crossings',oid('f')],['axle-load',oid('a')]]),/axle-load/);
  assert.throws(()=>verifyStagedCommits(expected,[['crossings',oid('f')],['crossings',oid('f')],['axle-load',oid('e')]]),/crossings/);
  verifyStagedCommits(expected,[['crossings',oid('f')],['axle-load',oid('e')],['lifecycle',oid('c')]]);
});

test('selection gates incomplete or missing inputs and binds a legacy complete marker to its exact ref', async () => {
  assert.deepEqual(await selectedGeneration(selected,async()=>null),{generation:null,commits:{}});
  assert.equal((await selectedGeneration(selected,async()=>({ref:oid('a'),marker:'{}'}))).generation,null);
  assert.notEqual((await selectedGeneration(selected,async()=>read('lifecycle',undefined,'a'))).generation,
    (await selectedGeneration(selected,async()=>read('lifecycle',undefined,'b'))).generation);
  assert.equal((await selectedGeneration(selected,async()=>read('lifecycle',hash('c'),'a'))).generation,
    (await selectedGeneration(selected,async()=>read('lifecycle',hash('c'),'b'))).generation);
});

test('workflows bind a verified delivery and can retry without acquisition', () => {
  const readWorkflow = name => readFileSync(new URL('../.github/workflows/'+name,import.meta.url),'utf8');
  const assemble=readWorkflow('osm-assemble.yml'),site=readWorkflow('site.yml');
  assert.equal((assemble.match(/extract-pages-handoff\.mjs" stamp/g)??[]).length,10);
  assert.match(assemble,/assemble:\n    if: github\.event_name == 'workflow_dispatch' && !inputs\.pages_only/);
  assert.match(assemble,/if: always\(\) && !cancelled\(\) && github\.ref == 'refs\/heads\/main' && \(needs\.assemble\.result == 'success' \|\| inputs\.pages_only\)/);
  assert.match(assemble,/gh workflow run site\.yml --ref main --field "extract_generation=\$GENERATION"/);
  assert.equal((site.match(/extract-pages-handoff\.mjs staged/g)??[]).length,11);
  assert.equal((assemble.match(/Verify Node 26 security baseline/g)??[]).length,4);
  const positions=['extract-pages-handoff.mjs pin','Choose each dataset','extract-pages-handoff.mjs check','Save reviewable site',
    'Verify published map with local railway fixture','Retain verified extract generation'].map(x=>site.indexOf(x));
  assert.ok(positions.every((n,i)=>n>=0 && (i===0 || n>positions[i-1])));
});

test('ordinary publication pins the selected generation, without weakening explicit requests', async () => {
  const {generationForPin, verifyExtractSelection} = await import('../scripts/extract-pages-handoff.mjs');
  const g = await gen(advanced);
  const current = {generation:g,commits:{lifecycle:oid('a')}};
  assert.equal(generationForPin(current),g);
  assert.equal(generationForPin(current,g),g);
  assert.throws(()=>generationForPin(current,'b'.repeat(64)),/differs/);
  assert.equal(generationForPin({generation:null,commits:{}}),'');
  assert.throws(()=>generationForPin({generation:null,commits:{}},g),/differs/);
  verifyExtractSelection(current.commits,[{id:'lifecycle',source:'extract'},{id:'traction',source:'overpass'}]);
  assert.throws(()=>verifyExtractSelection(current.commits,[{id:'lifecycle',source:'overpass'}]),/not actually selected/);
  assert.throws(()=>verifyExtractSelection({},[{id:'lifecycle',source:'extract'}]),/unpinned extract/);
  verifyExtractSelection({},[{id:'lifecycle',source:'overpass'}]);
  const workflow=readFileSync(new URL('../.github/workflows/site.yml',import.meta.url),'utf8');
  assert.match(workflow,/extract_generation: \$\{\{ steps\.extract_check\.outputs\.generation \}\}/);
  assert.match(workflow,/Retain verified extract generation \$\{\{ needs\.validate\.outputs\.extract_generation \}\}/);
  assert.equal((workflow.match(/inputs\.extract_generation != '' \|\| \(github\.ref == 'refs\/heads\/main' && github\.event_name != 'pull_request' && inputs\.drill == ''\)/g)??[]).length,2);
  assert.doesNotMatch(workflow,/id: extract_check[^]*?EXPECTED_EXTRACT_GENERATION: \$\{\{ inputs\.extract_generation \}\}[^]*?run: node scripts\/extract-pages-handoff\.mjs check/);
});

test('actual runner CLI: ordinary pin yields receipt, changed data and unpinned extract fail', async t => {
  const {createServer} = await import('node:http');
  const {execFile} = await import('node:child_process');
  const {promisify} = await import('node:util');
  const {mkdtemp,readFile,writeFile,rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {fileURLToPath} = await import('node:url');
  const state={ref:oid('a'),identity:hash('c'),available:true};
  let requests=0;
  const server=createServer((req,res)=>{
    requests++;
    if(!state.available){res.writeHead(404);res.end('{}');return;}
    if(req.url.includes('/git/ref/heads/')){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({object:{sha:state.ref}}));return;}
    if(req.url.includes('/contents/source.json')){res.end(read('lifecycle',state.identity,state.ref[0]).marker);return;}
    res.writeHead(404);res.end('{}');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const dir=await mkdtemp(join(tmpdir(),'atlas-auto-pin-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const child=promisify(execFile);
  const script=fileURLToPath(new URL('../scripts/extract-pages-handoff.mjs',import.meta.url));
  const config=JSON.parse(readFileSync(new URL('../scripts/data-sources.json',import.meta.url),'utf8'));
  const sources=Object.fromEntries(Object.keys(config).map(id=>[id,id==='lifecycle'?'extract':'overpass']));
  const env={...process.env,GITHUB_REPOSITORY:'fixture/atlas',GITHUB_API_URL:'http://127.0.0.1:'+server.address().port,
    GH_TOKEN:'local-fixture-only',GITHUB_REF:'refs/heads/main',RUNNER_TEMP:dir,
    GITHUB_ENV:join(dir,'env'),GITHUB_OUTPUT:join(dir,'output'),DATA_SOURCES:JSON.stringify(sources),EXPECTED_EXTRACT_GENERATION:''};
  const invoke=(...args)=>child(process.execPath,[script,...args],{env});
  const resetOutput=()=>writeFile(env.GITHUB_OUTPUT,'');
  const choose=source=>writeFile(join(dir,'data-sources.json'),JSON.stringify([{id:'lifecycle',source}]));
  await invoke('pin');
  env.EXPECTED_EXTRACT_GENERATION=(await readFile(env.GITHUB_ENV,'utf8')).trim().split('=')[1];
  assert.match(env.EXPECTED_EXTRACT_GENERATION,/^[a-f0-9]{64}$/);
  await choose('extract');await invoke('staged','lifecycle',state.ref);await resetOutput();await invoke('check');
  assert.equal(await readFile(env.GITHUB_OUTPUT,'utf8'),'generation='+env.EXPECTED_EXTRACT_GENERATION+'\n');
  state.ref=oid('b');
  await resetOutput();
  await assert.rejects(invoke('check'),/refs changed/);
  assert.equal(await readFile(env.GITHUB_OUTPUT,'utf8'),'');
  state.identity=hash('d');
  await assert.rejects(invoke('pin'),/differs from requested/);
  env.EXPECTED_EXTRACT_GENERATION='';state.available=false;
  await writeFile(env.GITHUB_ENV,'');await invoke('pin');
  assert.equal(await readFile(env.GITHUB_ENV,'utf8'),'EXPECTED_EXTRACT_GENERATION=\n');
  await choose('overpass');await resetOutput();await invoke('check');
  assert.equal(await readFile(env.GITHUB_OUTPUT,'utf8'),'generation=\n');
  state.available=true;
  await choose('extract');await resetOutput();
  await assert.rejects(invoke('check'),/unpinned extract/);
  assert.equal(await readFile(env.GITHUB_OUTPUT,'utf8'),'');
  assert.ok(requests>6);
});

test('station stamp checks the exact snapshot and assembly before accepting optional anchors',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'station-stamp-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd});
  const write=(name,data)=>writeFileSync(join(cwd,name),data);
  const json=(name,data)=>write(name,JSON.stringify(data));
  const runner=fileURLToPath(new URL('../scripts/extract-pages-handoff.mjs',import.meta.url));
  const stamp=()=>spawnSync(process.execPath,[runner,'stamp','index.json'],{
    cwd,encoding:'utf8',env:{...process.env,GITHUB_WORKSPACE:cwd,GITHUB_REF:'refs/heads/main'}
  });
  const marker=()=>JSON.parse(readFileSync(join(cwd,'source.json'),'utf8'));
  const snapshot=gzipSync('[{"id":"node-44"}]');
  const anchors={schema:1,assembly:old.generation,
    stationSha256:createHash('sha256').update(snapshot).digest('hex'),
    stations:[{id:'node-44',coordinates:[5,5.0001],stop:'node-55',ways:['way-66']}]};
  const stage=data=>{
    json('source.json',{dataset:'station-points'});
    if(data)write('station-track-anchors.json.gz',gzipSync(JSON.stringify(data)));
    git('add','.');
  };
  git('init','-q');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm','Fixture','--allow-empty');
  write('stations.json.gz',snapshot);
  json('index.json',old);
  stage(null);
  assert.equal(stamp().status,0);
  const plain=marker().inputSha256;
  assert.equal(marker().stationTrackAnchors,undefined);
  stage(anchors);
  assert.equal(stamp().status,0);
  const bound=marker().inputSha256;
  assert.notEqual(bound,plain);
  const d=marker().stationTrackAnchors;
  assert.equal(d.assembly,old.generation);assert.equal(d.stationSha256,anchors.stationSha256);
  assert.equal(d.sha256,createHash('sha256').update(readFileSync(join(cwd,'station-track-anchors.json.gz'))).digest('hex'));
  for(const change of [{assembly:'other'},{assembly:null},{stationSha256:hash('0')}]){
    stage({...anchors,...change});
    const result=stamp();
    assert.equal(result.status,1);
    assert.match(result.stderr,/Station anchor (assembly|snapshot) mismatch/);
    assert.equal(marker().inputSha256,undefined);
  }
  // Stamping must bind what git will publish, even when the working
  // directory is repaired or cleaned after staging a bad generation.
  const file='station-track-anchors.json.gz';
  const rejectDrift=()=>{
    const result=stamp();
    assert.equal(result.status,1);
    assert.match(result.stderr,/Station publication differs from staged tree/);
    assert.equal(marker().inputSha256,undefined);
  };
  stage({...anchors,assembly:'older'});
  write(file,gzipSync(JSON.stringify(anchors)));
  rejectDrift();
  stage(anchors);
  rmSync(join(cwd,file));
  rejectDrift();
  stage(null);
  write(file,gzipSync(JSON.stringify(anchors)));
  rejectDrift();
  write('stations.json.gz',gzipSync('[]'));
  stage(anchors);
  write('stations.json.gz',snapshot);
  rejectDrift();
  // A fresh, properly bound reissue alone must not churn production.
  json('index.json',{...old,generation:'reissued'});
  stage({...anchors,assembly:'reissued'});
  assert.equal(stamp().status,0);
  assert.equal(marker().inputSha256,bound);
  // Gap progress must be stamped alongside the independently bound station
  // snapshot, without confusing a refresh receipt with content identity.
  const generation='20261104T050000Z-73';
  const statuses={'gap/missing':'failed'};
  json('index.json',{...old,generation,gapRefresh:{schema:1,cycle:generation,generation,
    head:oid('b'),filter:'fixture-filter',statuses,pending:['gap/missing'],retryAfter:0}});
  stage({...anchors,assembly:generation});
  assert.equal(stamp().status,0);
  assert.equal(marker().inputSha256,bound);
  assert.deepEqual(marker().gapRefresh,{cycle:generation,generation,statuses,retained:{'gap/missing':null}});
  assert.equal(marker().stationTrackAnchors.assembly,generation);
  rmSync(join(cwd,file));git('add','-u');
  assert.equal(stamp().status,0);assert.equal(marker().stationTrackAnchors,undefined);
  assert.equal(marker().inputSha256,plain);
});
