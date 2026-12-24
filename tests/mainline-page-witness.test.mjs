import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {installMainlinePageWitness} from '../scripts/mainline-page-witness.mjs';
import {mainlineRunnerWitness} from '../scripts/mainline-runner-witness.mjs';

test('serialized page producer and Node receiver retain real operation outcomes with a stalled decode',async()=>{
 const page=new EventEmitter(),browser=new EventEmitter(),node=mainlineRunnerWitness({base:'http://127.0.0.1:4173',profile:'fixture'});
 node.observe({page,browser});
 const timers=[],window={},context=vm.createContext({window,performance:{now:()=>42},setInterval:f=>timers.push(f),
  console:{debug:line=>page.emit('console',{text:()=>line})}});
 vm.runInContext('('+installMainlinePageWitness.toString()+')()',context);
 const trace=window.mainlinePageWitness;
 const listeners={},canvas={addEventListener:(kind,fn)=>listeners[kind]=fn},map={on:(kind,fn)=>listeners[kind]=fn,getCanvas:()=>canvas};
 trace.watch(map);listeners.render();listeners.sourcedata();timers[0]();
 const data=new Uint8Array([1,2,3]).buffer;
 const good=await trace.tile('6/32/21',()=>trace.decode(data,async()=>data));
 assert.equal(good,data);
 const bad=new Error('non-recorded message');
 await assert.rejects(trace.tile('6/32/22',async()=>{throw bad}),error=>error===bad);
 // Create a still-active producer without allowing a diagnostic evaluation.
 let unblock;
 const held=new Promise(resolve=>{unblock=resolve});
 const stalled=trace.tile('6/32/23',()=>trace.decode(data,()=>held));
 listeners.webglcontextlost();
 const snap=node.snapshot().pageProgress;
 assert.deepEqual(snap.pending.map(x=>[x.kind,x.key??null]),[['tile-start','6/32/23'],['decode-start',null]]);
 assert.equal(snap.latestHeartbeat.sourceCount,1);
 assert.equal(snap.events.at(-1).kind,'context-lost');
 assert.ok(!JSON.stringify(snap).includes(bad.message));
 unblock(data);assert.equal(await stalled,data);assert.deepEqual(node.snapshot().pageProgress.pending,[]);
});
