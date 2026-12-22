import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {diagnosticReplay,referenceCases} from '../scripts/mainline-diagnostic-replay.mjs';

const profiles=[{name:'desktop'},{name:'android'},{name:'safari'}];
const controls=Array.from({length:20},(_,i)=>({name:`control-${i}`}));
const failure={profile:'safari',projection:'mercator',name:'control-10',zoom:6};
const base='http://127.0.0.1:4173/';
const options={profiles,controls,failure,base,published:true};
test('ordinary order and count stay byte-equivalent to the previous nested cases',()=>{
 const previous=[];
 for(const projection of ['mercator','globe'])for(const c of controls)for(const zoom of [-.1,0,3,4,5,6,7])
  previous.push({projection,c,zoom});
 assert.equal(referenceCases(controls).length,280);
 assert.deepEqual(referenceCases(controls),previous);
});
test('cold, transition and prefix end at the same exact failed row with distinct histories',()=>{
 const cold=diagnosticReplay({...options,mode:'cold'});
 const transition=diagnosticReplay({...options,mode:'transition'});
 const prefix=diagnosticReplay({...options,mode:'prefix'});
 assert.equal(cold.profile.name,'safari');
 assert.equal(cold.expectedCaseCount,1);
 assert.equal(transition.expectedCaseCount,6);
 assert.equal(prefix.expectedCaseCount,76);
 assert.deepEqual(transition.cases.map(c=>c.zoom),[-.1,0,3,4,5,6]);
 assert.deepEqual(prefix.cases,referenceCases(controls).slice(0,76));
 assert.deepEqual(cold.cases[0],transition.cases.at(-1));
 assert.deepEqual(cold.cases[0],prefix.cases.at(-1));
});
test('replay is not specific to a single device, place or projection',()=>{
 const f={profile:'android',projection:'globe',name:'control-2',zoom:4};
 const r=diagnosticReplay({...options,failure:f,mode:'transition'});
 assert.equal(r.profile.name,'android');
 assert.deepEqual(r.cases.map(c=>[c.projection,c.c.name,c.zoom]),[-.1,0,3,4].map(z=>['globe','control-2',z]));
});
test('unsafe/non-matching replay input rejects rather than widening the scope',()=>{
 for(const patch of [{base:'https://example.org/'},{published:false},{mode:'not-a-mode'},
  {failure:{...failure,name:'../untrusted'}},{failure:{...failure,zoom:5.5}},{failure:{...failure,profile:'unknown'}}])
  assert.throws(()=>diagnosticReplay({...options,mode:'cold',...patch}));
});
test('diagnostics cannot overwrite original report or publish acceptance',()=>{
 const source=readFileSync(new URL('../scripts/check-mainline-reference-browser.mjs',import.meta.url),'utf8');
 assert.match(source,/reportDir=replay\?join\('browser-review','diagnostic-replay',replay.mode\)/);
 assert.match(source,/path:reportPath\(`mainline-\$\{profile.name\}\.png`\)/);
 assert.match(source,/if\(replay\)\{[\s\S]*?diagnostic-result\.json[\s\S]*?\} else \{[\s\S]*?browser-review\/mainline-reference\.json/);
 assert.ok(source.indexOf('Diagnostic replay requires the local')<source.indexOf('const style=published?'));
});
function verifyWorkflow(event,firstCode){
 const root=mkdtempSync(join(tmpdir(),'atlas-replay-gate-'));
 mkdirSync(join(root,'browser-review'));mkdirSync(join(root,'bin'));
 writeFileSync(join(root,'browser-review','mainline-failure.json'),'{}');
 const wf=readFileSync(new URL('../.github/workflows/mainline-reference.yml',import.meta.url),'utf8');
 const block=wf.slice(wf.indexOf('          if node scripts/check-mainline-reference-browser.mjs --published; then'),
  wf.indexOf('          node scripts/verify-mainline-snapshot.mjs mainline-output --require-browser-acceptance',wf.indexOf('          if node scripts/check-mainline-reference-browser.mjs --published; then')));
 assert.match(block,/exit "\$rc"/);
 writeFileSync(join(root,'bin','node'),`#!/bin/bash\nprintf '%s\\n' "$*" >> "$TRACE"\nif [[ "$*" == *diagnostic-replay=transition* ]]; then exit 9; fi\nif [[ "$*" == *diagnostic-replay=* ]]; then exit 0; fi\nif [[ "$*" == *check-mainline-reference-browser* ]]; then exit "$FIRST"; fi\nexit 0\n`,{mode:0o755});
 const run=spawnSync('bash',['-ec',block],{cwd:root,env:{...process.env,PATH:join(root,'bin')+':'+process.env.PATH,
  TRACE:join(root,'trace'),FIRST:String(firstCode),GITHUB_EVENT_NAME:event}});
 const trace=readFileSync(join(root,'trace'),'utf8').trim().split('\n');
 return {run,trace,root};
}
test('actual workflow shell keeps original failed status after all three bounded diagnostics',()=>{
 const {run,trace,root}=verifyWorkflow('pull_request',17);
 assert.equal(run.status,17);
 assert.deepEqual(trace.map(s=>s.split(' ').at(-1)),['--published','--diagnostic-replay=cold','--diagnostic-replay=transition','--diagnostic-replay=prefix']);
 assert.equal(readFileSync(join(root,'browser-review','diagnostic-replay','status.txt'),'utf8'),'cold 0\ntransition 9\nprefix 0\n');
 assert.ok(!trace.some(s=>s.includes('record-mainline-acceptance')));
});
test('successful original acceptance and non-PR failures retain ordinary behavior',()=>{
 let r=verifyWorkflow('pull_request',0);
 assert.equal(r.run.status,0);
 assert.equal(r.trace.length,2);assert.match(r.trace[1],/record-mainline-acceptance/);
 r=verifyWorkflow('push',17);assert.equal(r.run.status,17);assert.equal(r.trace.length,1);
});
