import test from 'node:test';
import assert from 'node:assert/strict';
import {searchHarness, flush, place, response} from './helpers/search-ui-harness.mjs';

const offline = () => response([], 503);
const facility = url => url.pathname.endsWith('/facility');
const indexFeature = {
  type:'Feature', geometry:{type:'Point', coordinates:[121.21, 25.01]},
  properties:{id:'way-9158', name:'Test HSR', feature:'station', station:'train', state:'present'},
};
function controlledIndex() {
  let finish, signal;
  return {
    get signal() { return signal; },
    read: (_query, input) => {
      signal = input;
      return new Promise(resolve => {
        finish=resolve;
        input.addEventListener('abort', () => resolve({status:'unavailable', features:[]}), {once:true});
      });
    },
    finish: () => finish({status:'complete', features:[indexFeature]}),
  };
}

test('the place deadline does not cancel the serial first-party station read', async () => {
  const index=controlledIndex();
  let placeSignal;
  const h=searchHarness({readStationIndex:index.read, fetcher:async (url,{signal}) => {
    if (facility(url)) return offline();
    placeSignal=signal;
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  }});
  try {
    const running=h.submit('Test HSR');
    await flush();
    await h.advance(8001);
    assert.equal(placeSignal.aborted,true,'place provider retains its own deadline');
    assert.equal(index.signal.aborted,false,'the index still has a valid search owner');
    await h.advance(7250); // Combined observed successful response latencies exceeded 15 seconds.
    index.finish();
    await running;
    assert.match(h.results().textContent,/Test HSR/);
    assert.match(h.status(),/place search unavailable/);
  } finally { h.close(); }
});
test('a fast provider result is usable while the first-party index is still pending', async () => {
  const index=controlledIndex();
  const h=searchHarness({readStationIndex:index.read,fetcher:async url=>facility(url)?offline():response([place])});
  try {
    const running=h.submit('Test HSR');
    await flush();
    assert.equal(h.results().hidden,false);
    const placeRow=h.results().querySelector('button');
    assert.match(placeRow.textContent,/Synthetic town/);
    assert.match(h.status(),/search.*(?:in progress|loading)|while.*load/i);
    placeRow.focus();
    index.finish();
    await running;
    assert.match(h.results().textContent,/Test HSR/);
    assert.match(h.results().textContent,/Synthetic town/);
    assert.match(h.dom.window.document.activeElement.textContent,/Synthetic town/);
  } finally { h.close(); }
});

test('a nearby drawn result can be selected while the index is still pending', async () => {
  const index=controlledIndex();
  const pending=(signal)=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  const h=searchHarness({readStationIndex:index.read,local:[indexFeature],fetcher:async (_,{signal})=>pending(signal)});
  try {
    const running=h.submit('Test HSR');
    const row=h.results().querySelector('button');
    assert.match(row.textContent,/Test HSR/);
    row.click();
    await running;
    assert.equal(index.signal.aborted,true);
    assert.equal(h.results().hidden,true);
    assert.equal(h.details[0].properties.id,'way-9158');
  } finally { h.close(); }
});

test('keyboard focus follows the same typed station when the facility provider takes over', async()=>{
  const drawn={...indexFeature,properties:{...indexFeature.properties,id:'node-9158'}};
  let finish;
  const facilities=new Promise(resolve=>{finish=resolve;});
  const h=searchHarness({local:[drawn],fetcher:async url=>facility(url)?facilities:response()});
  try {
    const running=h.submit('Test HSR');
    const early=h.results().querySelector('button');
    assert.match(early.textContent,/Test HSR/);
    early.focus();
    finish(response([{osm_id:'9158',name:'Test HSR',longitude:121.210019,latitude:25.010019,railway:'station',ref:'Updated ref'}]));
    await running;
    const [row]=h.results().querySelectorAll('button');
    assert.match(row.textContent,/Updated ref/);
    assert.equal(h.dom.window.document.activeElement,row);
    row.click();
    assert.equal(h.details[0].properties.osm_id,'9158');
  } finally { h.close(); }
});

test('a different typed station at the same coordinates does not inherit keyboard focus', async()=>{
  let finish;
  const facilities=new Promise(resolve=>{finish=resolve;});
  const h=searchHarness({local:[indexFeature],fetcher:async url=>facility(url)?facilities:response()});
  try {
    const running=h.submit('Test HSR');
    h.results().querySelector('button').focus();
    finish(response([{osm_id:9158,name:'Test HSR',longitude:121.21,latitude:25.01,railway:'station'}]));
    await running;
    assert.notEqual(h.dom.window.document.activeElement,h.results().querySelector('button'));
  } finally { h.close(); }
});
