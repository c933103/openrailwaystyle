import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {extractReadiness,targetedRefresh} from '../scripts/extract-rollout.mjs';
import {currentFilter} from '../scripts/extract-release.mjs';
const filter=id=>id.startsWith('gap/')?'gap-v2':'region-v2';
const complete=()=>({schema:1,generation:'20261117T010203Z-123',missing:[],regions:{a:{region:'a',filter:'region-v2'},'gap/1':{region:'gap/1',filter:'gap-v2'}}});
test('current regional and gap selections allow assembly only for their completed refresh',()=>{
 assert.equal(extractReadiness(complete(),{filter,runId:123}).ready,true);
 for(const runId of [124,'123|.*','',0])assert.equal(extractReadiness(complete(),{filter,runId}).ready,false);
});
test('missing, unknown and stale inputs cannot advance to assembly',()=>{
 for(const index of [undefined,{}, {...complete(),schema:2},{...complete(),missing:null},{...complete(),missing:['b']},{...complete(),regions:{}}])assert.equal(extractReadiness(index,{filter}).ready,false);
 for(const id of ['a','gap/1']){
  const stale=complete();stale.regions[id].filter='old';assert.equal(extractReadiness(stale,{filter}).ready,false);
  const wrong=complete();wrong.regions[id].region='other';assert.equal(extractReadiness(wrong,{filter}).ready,false);
 }
});
test('derive selection readiness from each entry rather than trusting summary fields',()=>{
 const index=complete();index.olderFilter=[];index.regions.a.filter='old';assert.equal(extractReadiness(index,{filter}).ready,false);
});
test('continuation uses trusted main and existing bounded workflows without a new schedule',()=>{
 const w=readFileSync(new URL('../.github/workflows/extract-rollout.yml',import.meta.url),'utf8');
 assert.match(w,/head_branch == 'main'/);assert.match(w,/head_repository.full_name == github.repository/);assert.match(w,/conclusion == 'success' \|\| github\.event\.workflow_run\.conclusion == 'failure'/);
 assert.match(w,/ref: main/);assert.match(w,/persist-credentials: false/);assert.doesNotMatch(w,/pull_request_target|schedule:/);
 assert.doesNotMatch(w,/gh run list/);assert.match(w,/gh workflow run osm-extract.yml --ref main/);
 assert.match(w,/INDEX_ASSET: \$\{\{ steps\.readiness\.outputs\.index_asset \}\}/);
 assert.match(w,/EXTRACT_RUN_ID:.*workflow_run.id/);assert.match(w,/cancel-in-progress: false/);
});

test('active same-source or gaps-only runs cannot swallow a needed continuation',()=>{
 const workflow=readFileSync(new URL('../.github/workflows/extract-rollout.yml',import.meta.url),'utf8');
 const script=workflow.slice(workflow.lastIndexOf('        run: |')+'        run: |'.length).split('\n').map(line=>line.replace(/^          /,'')).join('\n');
 for(const [event,active,expected] of [['workflow_run','1','osm-assemble.yml'],['workflow_dispatch','1','osm-assemble.yml'],['push','1','osm-extract.yml'],['push','0','osm-extract.yml']]){
  const harness=`gh(){ if [ "$1" = run ]; then echo "$MOCK_ACTIVE"; else echo "DISPATCH:$3 \${*:4}"; fi; }; git(){ echo trustedhead; };\n${script}`;
  const result=spawnSync('bash',['-e','-c',harness],{encoding:'utf8',env:{...process.env,EVENT_NAME:event,MOCK_ACTIVE:active,INDEX_ASSET:'index-20261117T010203Z-123.json'}});
  assert.equal(result.status,0,result.stderr);
  assert.ok(result.stdout.includes(`DISPATCH:${expected}`),result.stdout);
  assert.equal(result.stdout.includes('index_asset=index-20261117T010203Z-123.json'),event!=='push');
 }
});

test('automatic assembly emits only the validated index from the triggering run',()=>{
 const home=mkdtempSync(join(tmpdir(),'atlas-extract-readiness-'));
 try{
  const input=join(home,'index.json'), output=join(home,'outputs');
  const script=new URL('../scripts/extract-rollout.mjs',import.meta.url);
  const run=(id,index)=>{
   writeFileSync(input,JSON.stringify(index));writeFileSync(output,'');
   const r=spawnSync(process.execPath,[fileURLToPath(script),'assemble',input],{encoding:'utf8',env:{...process.env,EXTRACT_RUN_ID:id,GITHUB_OUTPUT:output}});
   assert.equal(r.status,0,r.stderr);
   return readFileSync(output,'utf8');
  };
  const fixture=complete(); fixture.regions={a:{region:'a',filter:currentFilter('a')}};
  assert.equal(run('123',fixture),'required=true\nindex_asset=index-20261117T010203Z-123.json\n');
  assert.equal(run('124',fixture),'required=false\n');
  assert.equal(run('123',{...fixture,missing:['b']}),'required=false\n');
 }finally{rmSync(home,{recursive:true,force:true});}
});

test('the reviewed 531 request never expands past its two existing working copies',()=>{
 const request={schema:1,reason:531,sourceDate:'2026-11-24',regionIds:['south-america','australia-oceania']};
 const current=complete();
 for(const id of request.regionIds) current.regions[id]={region:id,filter:filter(id),sourceTimestamp:'2026-11-15T21:22:28Z'};
 assert.deepEqual(targetedRefresh(current,request,filter),{required:true,regionIds:request.regionIds,sourceDate:request.sourceDate});
 for(const id of request.regionIds) current.regions[id].sourceTimestamp='2026-11-24T20:00:00Z';
 assert.equal(targetedRefresh(current,request,filter).required,false);
 assert.throws(()=>targetedRefresh(current,{...request,regionIds:[...request.regionIds,'china']},filter),/not the reviewed/i);
 assert.throws(()=>targetedRefresh(current,{...request,sourceDate:'2026-11-25'},filter),/not the reviewed/i);
 delete current.regions['south-america'];
 assert.throws(()=>targetedRefresh(current,request,filter),/missing or invalid/i);
 current.regions.a.filter='old';
 assert.throws(()=>targetedRefresh(current,request,filter),/complete current filter/);
});

test('an older triggering push still reads its exact request from a shallow checkout',()=>{
 const home=mkdtempSync(join(tmpdir(),'atlas-targeted-refresh-'));
 try{
  const repo=join(home,'repo'), shallow=join(home,'shallow');mkdirSync(repo);
  const run=(cwd,command,args,env={})=>{
   const result=spawnSync(command,args,{cwd,encoding:'utf8',env:{...process.env,...env}});
   assert.equal(result.status,0,result.stderr);
   return result.stdout.trim();
  };
  const git=(...args)=>run(repo,'git',args);
  git('init','-q');git('config','user.name','fixture');git('config','user.email','fixture@example.invalid');
  const commit=message=>{git('add','.');git('commit','-qm',message);return git('rev-parse','HEAD');};
  writeFileSync(join(repo,'log'),'base');const before=commit('base');
  const path='scripts/extract-refresh-requests/531.json';
  mkdirSync(join(repo,'scripts','extract-refresh-requests'),{recursive:true});
  const request='{"test":"exact triggering file"}';
  writeFileSync(join(repo,path),request);const after=commit('request');
  writeFileSync(join(repo,'log'),'later1');commit('later1');
  writeFileSync(join(repo,'log'),'later2');commit('later2');
  run(home,'git',['clone','--quiet','--depth=2',pathToFileURL(repo).href,shallow]);
  assert.notEqual(spawnSync('git',['cat-file','-e',after+'^{commit}'],{cwd:shallow}).status,0);
  const workflow=readFileSync(new URL('../.github/workflows/extract-rollout.yml',import.meta.url),'utf8');
  const step=workflow.split('      - name: Read the reviewed two-region refresh request\n')[1].split('      - name: Dispatch only')[0];
  const script=step.split('        run: |\n')[1].split('\n').map(line=>line.replace(/^          /,'')).join('\n');
  const log=join(home,'outputs.txt');
  const harness='node(){ cat "$4"; };\n'+script;
  assert.equal(run(shallow,'bash',['-e','-c',harness],{PUSH_BEFORE:before,PUSH_AFTER:after,GITHUB_OUTPUT:log}),request);
  assert.equal(readFileSync(log,'utf8'),'matched=true\n');
 }finally{rmSync(home,{recursive:true,force:true});}
});

for(const [reason,asset] of [[330,'index-20261128T173522Z-46156258959.json'],[134,'index-20261223T121403Z-51311169920.json'],[126,'index-20261223T121403Z-51311169920.json']]){
 test('one-shot recovery for #'+reason+' dispatches only the reviewed current working-copy index',()=>{
  const home=mkdtempSync(join(tmpdir(),'atlas-pinned-assembly-'));
  try{
   const workflow=readFileSync(new URL('../.github/workflows/extract-rollout.yml',import.meta.url),'utf8');
   const requestPath='scripts/extract-refresh-requests/'+reason+'-assembly.json';
   assert.ok(workflow.includes('      - '+requestPath+'\n'));
   const request=JSON.parse(readFileSync(new URL('../'+requestPath,import.meta.url),'utf8'));
   assert.deepEqual(request,{schema:1,reason,asset});
   const loadStep=workflow.split('      - name: Check for the reviewed pinned assembly request\n')[1].split('      - name: Dispatch the existing assembler')[0];
   const dispatchStep=workflow.split('      - name: Dispatch the existing assembler on the reviewed index\n')[1].split('      - name: Read the reviewed two-region')[0];
   assert.match(dispatchStep,/github.run_attempt == 1/);
   const bash=step=>step.split('        run: |\n')[1].split('\n').map(s=>s.replace(/^          /,'')).join('\n');
   symlinkSync(new URL('../scripts/',import.meta.url),join(home,'scripts'));
   const output=join(home,'outputs');
   const gitMock=`git(){
    case "$1" in
     diff)
      if [[ "\${!#}" != "$REQUEST_PATH" && "$BOTH" != 1 ]]; then return 0; fi
      return "$CHANGE";;
     cat-file)
      if [[ "$3" == "$PUSH_AFTER:$REQUEST_PATH" ]]; then return "$PRESENT"; fi
      return "$COMMIT_STATUS";;
     fetch) return 0;;
     show) printf "%s" "$REQUEST";;
     *) return 1;;
    esac
   }
`;
   const run=(index,{requestPayload=request,change=1,present=0,both=0,commit=0}={})=>{
    writeFileSync(output,'');
    if(index)writeFileSync(join(home,'index.json'),JSON.stringify(index));
    const r=spawnSync('bash',['-c',gitMock+bash(loadStep)],{cwd:home,encoding:'utf8',env:{...process.env,GITHUB_OUTPUT:output,PUSH_BEFORE:'1'.repeat(40),PUSH_AFTER:'2'.repeat(40),COMMIT_STATUS:String(commit),REQUEST_PATH:requestPath,BOTH:String(both),CHANGE:String(change),PRESENT:String(present),REQUEST:JSON.stringify(requestPayload)}});
    return {status:r.status,text:readFileSync(output,'utf8'),stderr:r.stderr};
   };
   const index={...complete(),generation:request.asset.slice(6,-5),regions:{a:{region:'a',filter:currentFilter('a')}}};
   assert.equal(run(null).status,1);
   assert.deepEqual(run(index,{commit:1}),{status:1,text:'',stderr:''});
   assert.equal(run(index,{both:1}).status,1);
   assert.equal(run(index,{change:2}).status,2);
   assert.deepEqual(run(index,{present:1}),{status:0,text:'matched=true\n',stderr:''});
   assert.equal(run(index,{requestPayload:{...request,reason:reason===134?330:134}}).status,1);
   assert.deepEqual(run(index,{change:0}),{status:0,text:'',stderr:''});
   assert.deepEqual(run({...index,generation:'20261129T010203Z-123'}),{status:0,text:'matched=true\n',stderr:''});
   assert.equal(run({...index,missing:['b']}).status,1);
   assert.equal(run({...index,regions:{a:{region:'a',filter:'stale'}}}).status,1);
   assert.equal(run(index,{requestPayload:{...request,asset:'index-20261129T010203Z-123.json'}}).status,1);
   assert.deepEqual(run(index),{status:0,text:'matched=true\nasset='+request.asset+'\n',stderr:''});
   for(const expected of [true,false]){
    const trace=spawnSync('bash',['-c','gh(){ printf "%s " "$@"; };\n'+bash(dispatchStep)],{cwd:home,encoding:'utf8',env:{...process.env,INDEX_ASSET:expected?request.asset:'index-20261129T010203Z-123.json'}});
    assert.equal(trace.status,expected?0:1,trace.stderr);
    assert.equal(trace.stdout,expected?'workflow run osm-assemble.yml --ref main -f index_asset='+request.asset+' ':'');
   }
  }finally{rmSync(home,{recursive:true,force:true});}
 });
}

test('a run started by another workflow starts the rollout itself, once, for its own index',()=>{
 // GitHub raises no workflow_run event for a run started with GITHUB_TOKEN
 // (osm-updates.yml's weekly gap tiles, 2026-11-29 run 46284488497).
 const rollout=readFileSync(new URL('../.github/workflows/extract-rollout.yml',import.meta.url),'utf8');
 assert.match(rollout,/\n  workflow_dispatch:\n    inputs:\n      run_id:\n[^\n]+\n        required: true\n        type: string\n/);
 assert.match(rollout,/\(github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'\)/);
 assert.ok(rollout.includes('EXTRACT_RUN_ID: ${{ github.event.workflow_run.id || inputs.run_id }}'));
 const extract=readFileSync(new URL('../.github/workflows/osm-extract.yml',import.meta.url),'utf8');
 const job=extract.slice(extract.indexOf('\n  rollout:\n'));
 assert.ok(job.length>1,'osm-extract.yml has a rollout job');
 // A skipped earlier dependency would trip the implicit success() despite publish succeeding.
 assert.match(job,/\n    needs: publish\n(?:    #[^\n]*\n)*    if: \$\{\{ !cancelled\(\) && needs\.publish\.result == 'success' && github\.ref == 'refs\/heads\/main' && github\.triggering_actor == 'github-actions\[bot\]' \}\}\n/);
 assert.match(job,/permissions:\n      actions: write\n/);
 assert.match(job,/RUN_ID: \$\{\{ github\.run_id \}\}\n        run: gh workflow run extract-rollout\.yml --ref main -f "run_id=\$RUN_ID"/);
 // The dispatched rollout still takes only the index that run published.
 const home=mkdtempSync(join(tmpdir(),'atlas-extract-dispatch-'));
 try{
  const index={schema:1,generation:'20261129T192320Z-46284488497',missing:[],regions:{a:{region:'a',filter:currentFilter('a')}}};
  const input=join(home,'index.json'),output=join(home,'out');writeFileSync(input,JSON.stringify(index));writeFileSync(output,'');
  const run=id=>spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/extract-rollout.mjs',import.meta.url)),'assemble',input],{encoding:'utf8',env:{...process.env,EXTRACT_RUN_ID:id,GITHUB_OUTPUT:output}});
  assert.equal(run('46284488497').status,0);
  assert.match(readFileSync(output,'utf8'),/required=true\nindex_asset=index-20261129T192320Z-46284488497\.json\n/);
  writeFileSync(output,'');assert.equal(run('46284488498').status,0);
  assert.match(readFileSync(output,'utf8'),/^required=false\n$/,'another run id assembles nothing');
 }finally{rmSync(home,{recursive:true,force:true});}
});
