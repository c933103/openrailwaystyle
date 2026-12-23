import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {shouldSupervise,superviseAcceptance} from '../scripts/mainline-acceptance-supervisor.mjs';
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
function verifySupervisor(firstCode,{failure=true,stale=false,signal=false,deadline=false}={}){
 const root=mkdtempSync(join(tmpdir(),'atlas-replay-gate-'));
 mkdirSync(join(root,'browser-review'));
 if(stale)writeFileSync(join(root,'browser-review','mainline-failure.json'),'stale');
 const fixture=join(root,'fixture.mjs');
 writeFileSync(fixture,String.raw`import {appendFileSync,writeFileSync} from 'node:fs';
 const mode=process.argv.find(x=>x.startsWith('--diagnostic-replay='));
 appendFileSync('trace', (mode||'--published')+'\n');
 if(mode)process.exit(mode.endsWith('transition')?9:0);
 if(process.env.FAKE_FAILURE==='true')writeFileSync('browser-review/mainline-failure.json','{}');
 if(process.env.FAKE_SIGNAL==='true')process.kill(process.pid,'SIGTERM');
 process.exit(Number(process.env.FIRST));
 `);
 let path=process.env.PATH;
 if(deadline){
  mkdirSync(join(root,'bin'));
  writeFileSync(join(root,'bin','timeout'),String.raw`#!/bin/sh
printf '%s %s %s
' "$1" "$2" "$5" >> timeout-trace
exit 124
`,{mode:0o755});
  path=join(root,'bin')+':'+path;
 }
 const rc=superviseAcceptance({script:fixture,args:['--published'],cwd:root,env:{...process.env,PATH:path,FIRST:String(firstCode),FAKE_FAILURE:String(failure),FAKE_SIGNAL:String(signal)}});
 const trace=readFileSync(join(root,'trace'),'utf8').trim().split('\n');
 return {rc,trace,root};
}
test('actual supervisor preserves original failed status after bounded diagnostics',()=>{
 const {rc,trace,root}=verifySupervisor(17);
 assert.equal(rc,17);
 assert.deepEqual(trace,['--published','--diagnostic-replay=cold','--diagnostic-replay=transition','--diagnostic-replay=prefix']);
 assert.equal(readFileSync(join(root,'browser-review','diagnostic-replay','status.txt'),'utf8'),'cold 0\ntransition 9\nprefix 0\n');
});
test('successful acceptance, absent fresh failure, and primary signal retain honest status',()=>{
 let r=verifySupervisor(0);assert.equal(r.rc,0);assert.deepEqual(r.trace,['--published']);
 r=verifySupervisor(17,{failure:false,stale:true});assert.equal(r.rc,17);assert.deepEqual(r.trace,['--published']);
 r=verifySupervisor(17,{signal:true});assert.equal(r.rc,143);assert.equal(r.trace.length,4);
});
test('supervisor runs only on local published PR acceptance, never recursively or for replay',()=>{
 const opts={published:true,replay:false,base:'http://127.0.0.1:4173/',env:{GITHUB_EVENT_NAME:'pull_request'}};
 assert.equal(shouldSupervise(opts),true);
 for(const patch of [{published:false},{replay:true},{base:'https://example.org/'},{env:{GITHUB_EVENT_NAME:'push'}},{env:{GITHUB_EVENT_NAME:'pull_request',MAINLINE_ACCEPTANCE_CHILD:'1'}}])assert.equal(shouldSupervise({...opts,...patch}),false);
 const wf=readFileSync(new URL('../.github/workflows/mainline-reference.yml',import.meta.url),'utf8');
 assert.match(wf,/node scripts\/check-mainline-reference-browser.mjs --published\n          node scripts\/record-mainline-acceptance.mjs/);
});

test('all three replay subprocesses have finite deadlines and primary failure survives replay timeouts',()=>{
 const r=verifySupervisor(17,{deadline:true});assert.equal(r.rc,17);
 assert.equal(readFileSync(join(r.root,'browser-review','diagnostic-replay','status.txt'),'utf8'),'cold 124\ntransition 124\nprefix 124\n');
 assert.deepEqual(readFileSync(join(r.root,'timeout-trace'),'utf8').trim().split('\n'),Array(3).fill('--kill-after=5s 180s --published'));
});
