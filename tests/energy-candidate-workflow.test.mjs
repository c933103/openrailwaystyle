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
