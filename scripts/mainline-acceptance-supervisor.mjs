import {spawnSync} from 'node:child_process';
import {mkdirSync,rmSync,statSync,writeFileSync,appendFileSync} from 'node:fs';
import {constants} from 'node:os';
import {join} from 'node:path';

export function shouldSupervise({published,replay,base,env=process.env}) {
 return published && !replay && new URL(base).origin==='http://127.0.0.1:4173'
  && env.GITHUB_EVENT_NAME==='pull_request' && env.MAINLINE_ACCEPTANCE_CHILD!=='1';
}
const status=result=>result.status??(result.signal?128+(constants.signals[result.signal]??0):1);

// Run the identical acceptance entry point in a child. Diagnostic replays
// are bounded, isolated and never substitute for the primary exit status.
export function superviseAcceptance({script,args,cwd=process.cwd(),env=process.env}) {
 const childEnv={...env,MAINLINE_ACCEPTANCE_CHILD:'1'};
 const report=join(cwd,'browser-review'),failure=join(report,'mainline-failure.json');
 mkdirSync(report,{recursive:true});
 rmSync(failure,{force:true});
 const primary=spawnSync(process.execPath,[script,...args],{cwd,env:childEnv,stdio:'inherit'});
 const rc=status(primary);
 if(!rc)return 0;
 let hasFailure=false;
 try{hasFailure=statSync(failure).isFile()&&statSync(failure).size>0}catch{}
 if(!hasFailure)return rc;
 try {
  const directory=join(report,'diagnostic-replay');
  mkdirSync(directory,{recursive:true});
  const receipt=join(directory,'status.txt');
  writeFileSync(receipt,'');
  for(const mode of ['cold','transition','prefix']){
   const diagnostic=spawnSync('timeout',['--kill-after=5s','180s',process.execPath,script,...args,'--diagnostic-replay='+mode],
    {cwd,env:childEnv,stdio:'inherit'});
   appendFileSync(receipt,mode+' '+status(diagnostic)+'\n');
  }
 } catch(error) { console.error('MAINLINE_DIAGNOSTIC_SUPERVISOR_FAILURE',error.message); }
 return rc;
}
