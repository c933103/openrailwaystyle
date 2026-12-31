import {test,assert,recoveryApp} from './startup-harness.mjs';

const next = () => new Promise(resolve=>setImmediate(resolve));
const refTile=(x=14,y=22,state='errored')=>({state,tileID:{canonical:{z:6,x,y}}});
function reference(f, tiles) {
  f.window.document.querySelector('[data-mode="infrastructure"]').click();
  const source={tiles:['mainlinetiles://{z}/{x}/{y}']};
  f.map.sources.railReference=source;
  const manager={getSource:()=>source,getIds:()=>tiles.map((_,i)=>i),getTileByID:i=>tiles[i]};
  (f.map.style ||= {}).tileManagers={railReference:manager};
  return {
    source,
    fail:(tile,error=new DOMException('decoder timeout','TimeoutError'))=>f.map.handlers.error({sourceId:'railReference',tile,error}),
    data:event=>f.map.handlers.sourcedata({sourceId:'railReference',...event}),
    timer:()=>{const [id,value]=f.clock.timers.entries().next().value;f.clock.timers.delete(id);value.fn();},
  };
}

test('first-party recovery through app entry retries just current direct tiles and clears status without idle', async()=>{
  const f=await recoveryApp();
  try {
    const bad=refTile(), good=refTile(15,22,'loaded'), r=reference(f,[bad,good]);
    r.fail(bad);
    assert.match(f.status.textContent,/Atlas railway reference tiles unavailable\. Retrying failed tiles\./);
    assert.doesNotMatch(f.status.textContent,/OpenRailwayMap/);
    assert.equal(f.clock.timers.size,1);
    r.data({isSourceLoaded:true});
    assert.equal(f.status.classList.contains('error'),true);
    r.timer();await next();
    assert.deepEqual(f.clock.retries,[['railReference',[{x:14,y:22,z:6}]]]);
    bad.state='loaded';r.data({tile:bad,isSourceLoaded:true});
    assert.equal(f.status.classList.contains('error'),false);
    assert.equal(f.clock.timers.size,0);
  } finally {f.close();}
});

test('app retains independent failures and does not retry deterministic first-party integrity failure', async()=>{
  const f=await recoveryApp();
  try {
    const a=refTile(), b=refTile(15), r=reference(f,[a,b]);
    r.fail(a);r.fail(b);f.fail({state:'errored',tileID:{canonical:{z:7,x:1,y:2}}});
    assert.equal(f.clock.timers.size,2);
    assert.match(f.status.textContent,/OpenRailwayMap.*Atlas railway reference/);
    a.state='loaded';r.data({tile:a,isSourceLoaded:true});
    assert.equal(f.status.classList.contains('error'),true);
    r.fail(b,new Error('OSM reference tile digest mismatch'));
    await next();
    assert.match(f.status.textContent,/Atlas railway reference unavailable/);
    assert.doesNotMatch(f.status.textContent,/Atlas railway reference tiles unavailable\. Retrying/);
    assert.equal(f.clock.timers.size,1);
    r.timer();await next();
    assert.deepEqual(f.clock.retries,[['railway',[{x:1,y:2,z:7}]]]);
    f.map.handlers.remove();
    assert.equal(f.clock.timers.size,0);
  } finally {f.close();}
});

test('app retires old failed first-party source on template replacement and ignores queued timer after removal', async()=>{
  const f=await recoveryApp();
  try{
    const a=refTile(),r=reference(f,[a]);
    r.fail(a);assert.equal(f.clock.timers.size,1);
    r.source.tiles=['mainlinetiles://{z}/{x}/{y}?generation=replacement'];
    f.map.handlers.moveend();await next();
    assert.equal(f.status.classList.contains('error'),false);
    assert.equal(f.clock.timers.size,0);
    assert.deepEqual(f.clock.retries,[]);
    const b=refTile(15),q=reference(f,[b]);
    q.fail(b);assert.equal(f.clock.timers.size,1);
    const queued=[...f.clock.timers.values()][0].fn;
    f.map.handlers.remove();queued();await next();
    assert.equal(f.clock.timers.size,0);
    assert.deepEqual(f.clock.retries,[]);
  } finally {f.close();}
});
