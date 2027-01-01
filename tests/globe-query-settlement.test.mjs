// Exercise the pinned renderer's submission and readback code. Replace only
// shader submission and the WebGL fence; the real browser has separate tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {backportMapLibre524} from '../styles/map-controls.mjs';
const dist=Buffer.from(await backportMapLibre524(
  readFileSync(new URL('../node_modules/maplibre-gl/dist/maplibre-gl.js',import.meta.url)),webcrypto.subtle)).toString();
const between=(start,end)=>{
  assert.equal(dist.split(start).length,2);
  const from=dist.indexOf(start),to=dist.indexOf(end,from);
  assert.ok(to>from);return dist.slice(from,to);
};
const loop=between('updateErrorLoop(e,t){','_bindFramebuffer(){');
const read=between('_tryReadback(){','static _parseRGBA8float(');
const Query=Function('si','ni','t','return class Query{'+loop+read+'}')(
  ()=>true,{_parseRGBA8float:b=>b[0]},{w:()=>{}});
function device(webgl2=true){
  const calls=[],statuses=[];
  let lost=false,serial=0;
  const gl={WAIT_FAILED:-1,TIMEOUT_EXPIRED:0,clientWaitSync:()=>statuses.shift()??1,
    isContextLost:()=>lost,bindBuffer(){},getBufferSubData(_t,_o,b){b[0]=++serial;},
    readPixels(...args){args.at(-1)[0]=++serial;}};
  const query=Object.assign(new Query(),{_updateCount:0,_lastReadbackFrame:-1000,
    _readbackWaitFrames:4,_measureWaitFrames:6,_measuredError:0,_pbo:webgl2,
    _cachedRenderContext:{context:{gl}},_resultBuffer:new Uint8Array(4),_bindFramebuffer(){},
    _renderErrorTexture(y,angle){calls.push([y,angle]);this._readbackQueue={frameNumberIssued:this._updateCount};}});
  const run=(n,y=.2,a=.3)=>{let result;while(n-->0)result=query.updateErrorLoop(y,a);return result;};
  return {calls,statuses,run,query,lose:v=>{lost=v;}};
}
for(const gl2 of [false,true])test('fixed projection does not regenerate a pending query every ten frames, WebGL2='+gl2,()=>{
  const d=device(gl2);
  assert.equal(d.run(4),0);
  assert.equal(d.run(1),1);
  assert.equal(d.run(100),1);
  assert.deepEqual(d.calls,[[.2,.3]]);
  assert.ok(!d.query._readbackQueue);
  assert.equal(d.run(5,.21),2);
  assert.equal(d.run(10,.21,.31),3);
  assert.equal(d.run(10,.2,.3),4);
  assert.equal(device(gl2).run(5),1,'a new renderer must do its own measurement');
});
test('input belongs to the submitted frame, not the later readback frame',()=>{
  const d=device();
  d.run(1,.1);d.run(4,.2);
  assert.equal(d.run(20,.2),2);
  assert.deepEqual(d.calls,[[.1,.3],[.2,.3]]);
});
test('slow fences are polled, failed fences retry, and context loss is not a hit',()=>{
  const d=device();
  d.statuses.push(0,0,-1);
  d.run(6);assert.ok(d.query._readbackQueue);
  d.run(1);assert.ok(!d.query._readbackQueue);
  d.run(5);assert.equal(d.calls.length,1);
  d.run(5);assert.equal(d.calls.length,2);
  d.lose(true);d.run(6);d.lose(false);
  d.run(18);assert.equal(d.calls.length,3);
});
