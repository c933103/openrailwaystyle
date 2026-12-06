import test from 'node:test';
import assert from 'node:assert/strict';
import {searchHarness, place, response} from './helpers/search-ui-harness.mjs';

const feature=(id,name,lat,ref)=>({
  type:'Feature',geometry:{type:'Point',coordinates:[.02,lat]},
  properties:{id:`node-${id}`,name,feature:'station',ref},
});
const rows=h=>[...h.results().querySelectorAll('button[data-result-key]')].filter(x=>x.dataset.resultKey.startsWith('["rail",'));
const control=h=>[...h.results().querySelectorAll('button')].find(x=>/^Show \d+ more railway result/.test(x.textContent));

test('a valid station outside the first eight is reachable without another lookup',async()=>{
  const features=Array.from({length:12},(_,i)=>feature(100+i,'Junction',.01+i*.01,`LOCAL-${i}`));
  features.push(feature(200,'Junction HSR Station',.3,'HSR'));
  features.push({...features[0],properties:{...features[0].properties,'name:en':'Junction'}});
  const lookups=[];
  const h=searchHarness({readStationIndex:async q=>{
    lookups.push(q);
    return {status:'complete',features:q==='Junction'?features:[]};
  },fetcher:async url=>url.pathname.endsWith('/search')?response([place]):response([],503)});
  try{
    await h.submit('Junction');
    assert.equal(rows(h).length,8);
    assert.deepEqual(lookups,['Junction']);
    assert.match(h.status(),/13 railway results, 1 place/);
    assert.match(h.status(),/station search unavailable/);
    const more=control(h);
    assert.ok(more,'additional valid matches need a visible control');
    const firstKeys=rows(h).map(x=>x.dataset.resultKey);
    const calls=h.calls.length;
    more.focus();more.click();
    assert.equal(rows(h).length,13);
    assert.deepEqual(rows(h).slice(0,8).map(x=>x.dataset.resultKey),firstKeys);
    assert.equal(h.dom.window.document.activeElement,rows(h)[8]);
    assert.equal(h.calls.length,calls);
    assert.deepEqual(lookups,['Junction']);
    assert.equal(control(h),undefined);
    assert.match(h.results().textContent,/Synthetic town/);
    assert.equal(rows(h).filter(x=>JSON.parse(x.dataset.resultKey)[2]==='100').length,1);
    assert.equal(rows(h).filter(x=>x.textContent.startsWith('Junctionstation · LOCAL-')).length,12);
    const far=rows(h).find(x=>JSON.parse(x.dataset.resultKey)[2]==='200');
    assert.match(far.textContent,/Junction HSR Station/);
    far.click();
    assert.equal(h.details[0].properties.osm_id,200);
    assert.equal(h.results().hidden,true);
    const replacement=h.submit('Unrelated');
    await h.advance(1001);
    await replacement;
    assert.equal(rows(h).length,0);
    assert.equal(control(h),undefined);
  }finally{h.close();}
});

test('crowded station searches offer bounded pages and say when to refine',async()=>{
  const features=Array.from({length:45},(_,i)=>feature(1000+i,`Junction ${i}`,.01+i*.01));
  let reads=0;
  const h=searchHarness({readStationIndex:async()=>{
    reads++;
    return {status:'complete',features};
  }});
  try{
    await h.submit('Junction');
    assert.equal(rows(h).length,8);
    assert.match(h.status(),/more Atlas station matches exist; refine your search/i);
    for(const count of [16,24,32]){
      const more=control(h);
      assert.ok(more);
      more.click();
      assert.equal(rows(h).length,count);
    }
    assert.equal(control(h),undefined);
    assert.equal(reads,1);
    assert.match(h.status(),/32 railway results/);
  }finally{h.close();}
});

test('a keyboard-focused match stays visible when late providers change its page',async()=>{
  const features=Array.from({length:13},(_,i)=>feature(700+i,`Junction ${i}`,.01+i*.01));
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const h=searchHarness({
    readStationIndex:async()=>({status:'complete',features}),
    fetcher:async url=>url.pathname.endsWith('/facility')?pending:response(),
  });
  try{
    const submission=h.submit('Junction');
    for(let i=0;i<15&&!control(h);i++)await Promise.resolve();
    control(h).click();
    const before=rows(h).at(-1);
    before.focus();
    const late=Array.from({length:8},(_,i)=>({
      osm_id:900+i,name:`Other Junction ${i}`,latitude:-.1-i*.01,longitude:1,railway:'station',
    }));
    release(response(late));
    await submission;
    const after=h.dom.window.document.activeElement;
    assert.equal(after.dataset.resultKey,before.dataset.resultKey);
    assert.equal(rows(h).length,21);
  }finally{h.close();}
});
