import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import encode from 'vt-pbf';
import {verifiedRegions} from '../scripts/rail-snapshot/input.mjs';
import {verify} from '../scripts/rail-snapshot/verify.mjs';
import {encodeBundle} from '../styles/tile-bundles.mjs';
import {RAIL_TILE_RANGES} from '../styles/rail-source-catalog.mjs';

const generation='20261230T103450Z-1234';
const hash='1'.repeat(64);
const input={asset:'region-test-1.osm.pbf',sha256:hash};
test('reject partial inputs, unsafe asset names, duplicate working copies and incomplete hashes',()=>{
  const ready=()=>({ready:true});
  const index={generation,regions:{test:input}};
  assert.deepEqual(verifiedRegions(index,ready),[input]);
  assert.throws(()=>verifiedRegions(index,()=>({ready:false,reasons:['missing inputs']})),/missing inputs/);
  assert.throws(()=>verifiedRegions({...index,generation:'latest'},ready),/Invalid generation/);
  for(const regions of [{},{a:input,b:input},{a:{...input,asset:'../region-test.osm.pbf'}},
      {a:{...input,asset:'region-*.osm.pbf'}},{a:{...input,sha256:'a'}}])
    assert.throws(()=>verifiedRegions({generation,regions},ready),/regional input/);
});

test('only a trusted main build or successful assembly can advance the Atlas data branch',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/osm-assemble.yml',import.meta.url),'utf8');
  assert.match(workflow,/push:\n    branches: \[main\]\n    paths:\n      - 'scripts\/rail-snapshot\/\*\*'/);
  const job=workflow.split('\n  rail-snapshot:\n')[1].split('\n  refresh-pages:\n')[0];
  assert.match(job,/needs: assemble/);
  assert.match(job,/!cancelled\(\) && github.ref == 'refs\/heads\/main' &&\s+\(github.event_name == 'push' \|\| needs.assemble.result == 'success'\)/);
  assert.match(job,/name: assemble-report\s+path: source/);
  assert.match(job,/needs.assemble.outputs.index_sha/);
  assert.match(job,/needs.assemble.outputs.file_sha/);
  assert.ok(job.indexOf('input.mjs')>0 && job.indexOf('build.sh')>job.indexOf('input.mjs') &&
    job.indexOf('publish.sh')>job.indexOf('build.sh'));
});

// One native tile for every required overview and a single combined detail
// parent. Use the actual pack format, reader and Git publisher without egress.
function snapshot(root,source=generation) {
  mkdirSync(root,{recursive:true});
  const counts={},regions={},directories={};
  let tileCount=0;
  const save=(name,data)=>writeFileSync(join(root,name),JSON.stringify(data)+'\n');
  const add=data=>{
    const bytes=gzipSync(data);
    const digest=createHash('sha256').update(bytes).digest('hex');
    const folder=join(root,'objects',digest.slice(0,2));
    mkdirSync(folder,{recursive:true});
    writeFileSync(join(folder,digest),bytes);
    return digest;
  };
  const tile=(z,family,names)=>{
    const extent=z===10?4096*1024:4096;
    const layers=Object.fromEntries(names.map(name=>[name,{features:[{type:1,geometry:[[1,1]],tags:{id:2}}]}]));
    const bytes=encode.fromGeojsonVt(layers,{version:2,extent});
    const directory=directories[z<5?'overview':'0-0']??={tiles:{},files:[]};
    const key=z+'/0/0';
    directory.tiles[family+'/'+key]=directory.files.length;
    directory.files.push(add(encodeBundle([[key,bytes]])));
    for(const name of names)counts[z+'/'+(z===10?name:family)]=1;
    tileCount++;
  };
  const detail=['standard_railway_grouped_station_areas'];
  for(const [name,[min,max]] of Object.entries(RAIL_TILE_RANGES)){
    if(min===0 && max===6)for(let z=0;z<=6;z++)tile(z,name.split('_')[0],[name]);
    if(max>=10)detail.push(name);
  }
  for(let z=4;z<=9;z++)tile(z,'stations',['standard_railway_text_stations'+(z<7?'_low':z===7?'_med':'')]);
  for(let z=7;z<=9;z++)tile(z,'tracks',['railway_line_high']);
  tile(10,'detail',detail);
  for(const [name,directory] of Object.entries(directories))regions[name]=add(JSON.stringify(directory));
  save('manifest.json',{format:'atlas-rail-1',source,world:true,regions,regionCount:2,tileCount,
    packCount:tileCount,fromUTC:'2026-12-29T00:00:00Z',throughUTC:'2026-12-30T00:00:00Z'});
  save('counts.json',counts);
  save('provenance.json',{source,regionCount:1,indexSha:hash,fileSha:hash,railSha:hash,importer:'e'.repeat(40)});
  writeFileSync(join(root,'README.md'),'Synthetic railway fixture\n');
  return join(root,'objects',regions.overview.slice(0,2),regions.overview);
}

test('publish atomically, skip duplicates and keep the previous pointer after damaged or stale builds',t=>{
  const root=mkdtempSync(join(tmpdir(),'atlas-publication-'));
  t.after(()=>rmSync(root,{force:true,recursive:true}));
  const origin=join(root,'remote.git'),client=join(root,'client'),data=join(root,'data');
  const env={...process.env,GIT_ALLOW_PROTOCOL:'file',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'};
  for(const name of ['GIT_WORK_TREE','GIT_DIR','GIT_INDEX_FILE','GIT_COMMON_DIR'])delete env[name];
  const run=(cwd,command,...args)=>execFileSync(command,args,{cwd,env,encoding:'utf8',stdio:'pipe'}).trim();
  const git=(...args)=>run(client,'git',...args);
  run(root,'git','init','-q','--bare',origin);
  run(root,'git','init','-q',client);
  run(origin,'git','config','uploadpack.allowFilter','true');
  run(origin,'git','config','uploadpack.allowAnySHA1InWant','true');
  git('remote','add','origin','file://'+origin);
  git('config','user.name','Atlas Test');
  git('config','user.email','atlas@example.invalid');
  symlinkSync(fileURLToPath(new URL('../scripts/',import.meta.url)),join(client,'scripts'),'dir');
  const publish=()=>run(client,'bash','scripts/rail-snapshot/publish.sh',data);
  const remote=(...args)=>run(origin,'git',...args);
  const pointer=()=>remote('rev-parse','refs/heads/rail-snapshot-data');
  const object=snapshot(data);
  assert.equal(verify(data).tiles,52);
  assert.match(publish(),/Published Atlas rail data/);
  const first=pointer(),manifest=JSON.parse(remote('show',first+':current.json'));
  assert.equal(manifest.revision,remote('rev-parse',first+'^'));
  assert.equal(manifest.source,generation);
  assert.match(publish(),/already published/);
  assert.equal(pointer(),first);
  writeFileSync(object,'corrupt');
  assert.throws(publish,/Rail object checksum/);
  assert.equal(pointer(),first);
  snapshot(data,'20261229T103450Z-1233');
  assert.throws(publish,/Refusing stale/);
  assert.equal(pointer(),first);
  snapshot(data,'20261231T103450Z-1235');
  assert.match(publish(),/Published Atlas rail data/);
  assert.equal(remote('rev-parse',pointer()+'^^'),first);
  assert.equal(JSON.parse(remote('show',manifest.revision+':manifest.json')).source,generation);
});

test('all detail queries enumerate and clip the same 64-unit parent margin as the renderer',()=>{
  const directory=fileURLToPath(new URL('../scripts/rail-snapshot/',import.meta.url));
  const queries=JSON.parse(execFileSync('python3',['-B','-c',[
    'import json',
    'from export import queries',
    'print(json.dumps([q for q in queries() if q[0] == 10]))'
  ].join('\n')],{cwd:directory,encoding:'utf8'}));
  assert.ok(queries.some(([,layer])=>layer==='railway_line_high'));
  assert.ok(queries.some(([,layer])=>layer==='standard_station_entrances'));
  const margin=64/4096,extent=4096*1024;
  for(const [,layer,tile,cells] of queries){
    assert.ok(tile.includes('margin => '+margin+')'),layer);
    assert.ok(tile.includes(','+extent+','+(extent*margin)+',true)'),layer);
    for(const offset of [-margin,margin])
      assert.equal(cells.split('+('+offset+')').length-1,2,layer+' must expand both axes');
  }
});
