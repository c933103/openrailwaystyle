import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const sw=readFileSync(new URL('../styles/sw.js',import.meta.url),'utf8');
for(const scope of ['https://atlas.invalid/','https://atlas.invalid/maps/']){
 test('expired queued recovery does not touch font/cache state '+scope,async()=>{
  let release;const held=new Promise(r=>release=r);let attempts=0,opens=0,deleteCalls=0;
  const key=scope+'fonts/rare-han-v1/200.woff2';
  const context=vm.createContext({URL,Response,Headers,Request,AbortController,DOMException,setTimeout,clearTimeout,Date,location:{origin:new URL(scope).origin},self:{registration:{scope},addEventListener(){}},
   caches:{open:async()=>{opens++;return {keys:async()=>[new Request(key)],delete:async()=>{deleteCalls++;return true}}}}});
  vm.runInContext(sw+'\nthis.required=putRequiredShell;this.mutate=mutateFontCache;',context);
  const shell={put:async()=>{attempts++;throw new DOMException('full','QuotaExceededError');}};
  const work=context.mutate(()=>held);
  const pending=context.required(shell,scope+'app.mjs?v=new',new Response('new'),Date.now()+40);
  const outcome=await Promise.race([pending.then(()=> 'passed',e=>e.name),new Promise(r=>setTimeout(()=>r('unbounded'),180))]);
  release();await work;await pending.catch(()=>{});await new Promise(r=>setTimeout(r,10));
  assert.equal(outcome,'QuotaExceededError');
  assert.equal(opens,0,'expired queue operation opened optional store');
  assert.equal(deleteCalls,0);assert.equal(attempts,1);
 });
}
