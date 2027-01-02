import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const replay = fileURLToPath(new URL('../scripts/reassemble-energy-input.sh',import.meta.url));
const sha = body => createHash('sha256').update(body).digest('hex');

test('the optional candidate has a separate read-only clock and cannot publish or delay Pages', () => {
  const workflow = readFileSync(new URL('../.github/workflows/osm-assemble.yml',import.meta.url),'utf8');
  const [main, candidate] = workflow.split('\n  energy-candidate:\n');
  const [assembly, pages] = main.split('\n  refresh-pages:\n');
  assert.doesNotMatch(main,/build-extract-energy-network|energy-network-candidate/);
  assert.match(assembly,/name: assemble-report\s+path: \|\s+index\.json\s+assembled\.osm\.pbf\.json/);
  assert.match(assembly,/index_sha=\$\(sha256sum index\.json/);
  assert.match(assembly,/file_sha=\$\(sha256sum assembled\.osm\.pbf /);
  assert.match(pages,/needs: assemble\n/);
  assert.match(pages,/gh workflow run site\.yml/);
  assert.match(candidate,/needs: assemble\s+if: needs.assemble.result == 'success' && !inputs.pages_only/);
  assert.match(candidate,/continue-on-error: true\s+permissions:\s+contents: read/);
  assert.doesNotMatch(candidate,/contents: write|actions: write|git push|gh workflow/);
  const order=['name: assemble-report','needs.assemble.outputs.index_sha','needs.assemble.outputs.file_sha',
    'trap report_energy_outcome EXIT','bash scripts/reassemble-energy-input.sh','unset GH_TOKEN',
    '--max-old-space-size=6144 scripts/build-extract-energy-network','node scripts/validate-energy-network',
    'node scripts/measure-energy-network','energy_result=validated-and-measured',
    'name: energy-network-diagnostic',"if: success() && hashFiles('energy-network-viewport.json')",
    'name: energy-network-candidate'].map(item=>candidate.indexOf(item));
  assert(order.every((n,i)=>n>=0&&(!i||order[i-1]<n)));
});

const region = {asset:'region-gb-01.osm.pbf',sha256:sha('content')};
for(const [description,options] of [
  ['same bytes',{}],
  ['empty index',{regions:{},downloads:0}],
  ['changed index',{index:sha('wrong'),downloads:0}],
  ['invalid index hash',{index:'1',downloads:0}],
  ['asset wildcard',{regions:{gb:{...region,asset:'region-*.osm.pbf'}},downloads:0}],
  ['asset path',{regions:{gb:{...region,asset:'region-../escape.osm.pbf'}},downloads:0}],
  ['duplicate receipt',{regions:{gb:region,fr:region},downloads:0}],
  ['changed region',{regions:{gb:{...region,sha256:sha('changed')}},downloads:1}],
  ['missing region',{missing:true,downloads:1}],
  ['changed assembly',{file:sha('changed'),downloads:1}]
]) test('replay of the assembly receipt — '+description, t=>{
  const cwd=mkdtempSync(join(tmpdir(),'energy-replay-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  for(const sub of ['source','scripts','bin'])mkdirSync(join(cwd,sub));
  const input=JSON.stringify({regions:options.regions??{gb:region}});
  writeFileSync(join(cwd,'source/index.json'),input);
  writeFileSync(join(cwd,'bin/gh'),[
    '#!/usr/bin/env bash','set -eu','echo requested >> requests',
    'test "$*" = "release download osm-extract --pattern region-gb-01.osm.pbf --dir regions"',
    options.missing?'exit 2':'printf content > "regions/$5"'
  ].join('\n'),{mode:0o700});
  writeFileSync(join(cwd,'scripts/assemble-extracts.mjs'),[
    "import {writeFileSync} from 'node:fs';",
    "if(process.env.GH_TOKEN || process.argv.slice(2).join(' ')!=='source/index.json regions assembled.osm.pbf')throw Error('bad invocation');",
    "writeFileSync('assembled.osm.pbf','result');"
  ].join('\n'));
  const r=spawnSync('bash',[replay],{cwd,encoding:'utf8',env:{
    PATH:join(cwd,'bin')+':'+process.env.PATH,GH_TOKEN:'fixture',
    INDEX_SHA:options.index??sha(input),FILE_SHA:options.file??sha('result')
  }});
  assert.equal(r.error,undefined);
  const path=join(cwd,'requests');
  assert.equal(existsSync(path)?readFileSync(path,'utf8').trim().split('\n').length:0,options.downloads??1);
  if(description==='same bytes')assert.equal(r.status,0,r.stderr);
  else assert.notEqual(r.status,0);
  assert.equal(existsSync(join(cwd,'assembled.osm.pbf')),description==='same bytes'||description==='changed assembly');
});

test('the optional uploader gets one archive and is not complete until its own artifact is checked',()=>{
  const candidate=readFileSync(new URL('../.github/workflows/osm-assemble.yml',import.meta.url),'utf8')
    .split('\n  energy-candidate:\n')[1];
  const body=candidate.slice(candidate.indexOf('name: energy-network-diagnostic'));
  const order=['energy-candidate-archive.py pack','id: energy_upload','name: energy-network-candidate',
    'energy-network-candidate.tar','energy-transfer.json','if-no-files-found: error','actions/download-artifact@v4',
    'artifact-ids: ${{ steps.energy_upload.outputs.artifact-id }}','cmp energy-transfer.json energy-readback/energy-transfer.json',
    'energy-candidate-archive.py verify',
    'Optional energy candidate: transfer verified','Optional energy candidate transfer incomplete'];
  let index=-1;
  const positions=order.map(s=>index=body.indexOf(s,index+1));
  assert.ok(positions.every(x=>x>=0),positions.join(','));
  assert.doesNotMatch(body,/^ +energy-network-extract\/$/m);
  assert.match(body,/merge-multiple: true/);
});

for(const schema of [2,3,4])test('optional world archive round trip for schema '+schema, t=>{
  const dir=mkdtempSync(join(tmpdir(),'energy-archive-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const archive=join(dir,'energy-network-candidate.tar'), readback=join(dir,'energy-readback');
  const root=join(dir,'energy-network-extract');
  const command=fileURLToPath(new URL('../scripts/energy-candidate-archive.py',import.meta.url));
  const run=(op,ok=true)=>{
    const r=spawnSync('python3',[command,op],{cwd:dir,encoding:'utf8'});
    assert.equal(r.error,undefined);
    assert.equal(r.status===0,ok,r.stderr);
  };
  const put=(p,body)=>writeFileSync(join(root,p),body);
  mkdirSync(readback);
  writeFileSync(join(dir,'energy-network-viewport.json'),'{}');
  const tiers=[['overview',5],['context',8],['detail',12]];
  if(schema===4)tiers.push(['equipment',19]);
  const nested=schema!==2;
  for(const [n,z] of tiers){
    mkdirSync(join(root,n,String(z),'0'),{recursive:true});
    put(n+'/'+z+'/0/0.bundle.gz','ABC');
    const index={zoom:z,bundles:['0/0']};
    if(nested&&n==='detail'){
      mkdirSync(join(root,n,'13','0'),{recursive:true});
      put(n+'/13/0/1.bundle.gz','DEFG');
      index.children=['13/0/1'];
    }
    put(n+'/index.json',JSON.stringify(index));
  }
  put('energy-network.geojson.gz','test exported data');
  put('not-an-output.txt','not part of this artifact');
  const manifest={complete:true,schema,bundles:tiers.length+Number(nested),bytes:3*tiers.length+4*Number(nested)};
  put('manifest.json',JSON.stringify({...manifest,bytes:manifest.bytes+1}));
  run('pack',false);
  put('manifest.json',JSON.stringify(manifest));
  run('pack');
  const receipt=join(dir,'energy-transfer.json'),meta=JSON.parse(readFileSync(receipt));
  assert.equal(meta.files,manifest.bundles+tiers.length+3);
  const body=readFileSync(archive), file=join(readback,'energy-network-candidate.tar');
  assert.equal(sha(body),meta.archiveSha256);
  run('verify',false);
  writeFileSync(file,body.subarray(0,body.length-1));
  run('verify',false);
  writeFileSync(file,body);
  run('verify');
  const changed=Buffer.from(body);
  const i=body.indexOf('test exported data');
  assert.ok(i>0);
  changed[i]^=1;
  writeFileSync(file,changed);
  run('verify',false);
  // Exercise the independent per-file check after the container check.
  writeFileSync(receipt,JSON.stringify({...meta,archiveSha256:sha(changed)}));
  run('verify',false);
  writeFileSync(receipt,JSON.stringify(meta));
  writeFileSync(file,body);
  run('verify');
  assert.equal(readFileSync(join(root,'not-an-output.txt'),'utf8'),'not part of this artifact');
});

test('a measured build survives the artifact round trip with exactly its original files',async t=>{
  const {buildExtractEnergyNetwork}=await import('../scripts/build-extract-energy-network.mjs');
  const {currentFilter}=await import('../scripts/extract-release.mjs');
  const {validateEnergyNetwork}=await import('../scripts/validate-energy-network.mjs');
  const {measureEnergyNetwork}=await import('../scripts/measure-energy-network.mjs');
  const {copyFileSync,readdirSync}=await import('node:fs');
  const cwd=mkdtempSync(join(tmpdir(),'energy-measured-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const root=join(cwd,'energy-network-extract');
  const report={schema:1,regions:1,oldestTimestamp:'2026-11-01T00:00:00Z',
    newestTimestamp:'2026-11-01T00:00:00Z',missingNodeRefs:0,missingRegions:[],
    selectionFilters:{region:currentFilter('region'),gap:currentFilter('gap/0')}};
  const read=async(pbf,{keep,onElement})=>{
    const e={type:'node',id:20,lon:.0005,lat:.0005,tags:{power:'transformer'}};
    if(keep(e))onElement(e);
    return {withoutGeometry:0};
  };
  const manifest=await buildExtractEnergyNetwork('fixture',report,root,{read});
  assert.deepEqual(await validateEnergyNetwork(root),manifest);
  writeFileSync(join(cwd,'energy-network-viewport.json'),JSON.stringify(await measureEnergyNetwork(root)));
  const files=readdirSync(cwd,{recursive:true,withFileTypes:true}).filter(e=>e.isFile())
    .map(e=>join(e.parentPath,e.name).slice(cwd.length+1)).sort();
  assert.ok(files.length>6);
  const command=fileURLToPath(new URL('../scripts/energy-candidate-archive.py',import.meta.url));
  const run=(cmd,args)=>{
    const r=spawnSync(cmd,args,{cwd,encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);
    return r.stdout;
  };
  run('python3',[command,'pack']);
  const archive='energy-network-candidate.tar';
  assert.deepEqual(run('tar',['-tf',archive]).trim().split('\n').sort(),files);
  mkdirSync(join(cwd,'energy-readback'));
  copyFileSync(join(cwd,archive),join(cwd,'energy-readback',archive));
  run('python3',[command,'verify']);
});
