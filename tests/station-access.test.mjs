import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {ACCESS_BYTES,accessDescription,accessIndex,createAccessReader} from '../styles/station-access.mjs';
import {createFeatureInspector,createInspectorRows} from '../styles/feature-inspector.mjs';

const data={schema:1,part:1,complete:true,extract:'test',oldestSource:'2026-11-11T12:34:56Z',newestSource:'2026-12-22T12:34:56Z',
  rows:[[1,4,'subway',{entrance:'exit',wheelchair:'yes',access:'private',foot:'yes'}],[65,6,'train',{}]]};

test('access lookup uses one bounded file for matching selected nodes and never guesses by proximity',async()=>{
  const calls=[];
  const read=createAccessReader(async (url,{redirect})=>{
    calls.push(url);
    assert.equal(redirect,'error');
    return Response.json(data);
  });
  assert.deepEqual(calls,[]);
  for(const id of [0,-1,'1',NaN,1.5,2**54])await assert.rejects(read(id));
  const [exit,unknown]=await Promise.all([read(1),read(65)]);
  assert.equal(exit.node.version,4);
  assert.equal(exit.node.tags.wheelchair,'yes');
  assert.match(accessDescription(exit.node.tags),/Marked as an exit/);
  assert.match(accessDescription(unknown.node.tags),/No access details recorded/);
  assert.equal((await read(129)).node,undefined);
  assert.deepEqual(calls,['./data/traction/signals/entrances/01.json']);
});

test('a partial, mispartitioned, corrupt or oversized file cannot produce an entrance match',async()=>{
  for(const changes of [{schema:0},{part:2},{complete:false},{extract:''},{newestSource:'2026-02-02'},
    {rows:[[1,1,'train',{note:'no'}]]},{rows:[[1,1,'train',{foot:false}]]},{rows:[[1,1,'tram',{}]]},
    {rows:[[1,0,'train',{}]]},{rows:[[2,1,'train',{}]]},{rows:[...data.rows,data.rows[0]]}])
    assert.throws(()=>accessIndex({...data,...changes},1));
  let calls=0;
  const read=createAccessReader(async()=>{
    calls++;
    if(calls===1)return new Response('missing',{status:404});
    if(calls===2)return new Response(JSON.stringify(data),{status:206});
    if(calls===3)return new Response(' '.repeat(ACCESS_BYTES)+JSON.stringify(data));
    if(calls===4)return new Response('bad');
    return Response.json(data);
  });
  for(let i=0;i<4;i++)await assert.rejects(read(1));
  assert.equal((await read(1)).node.version,4);
  await assert.rejects(createAccessReader(()=>new Promise(()=>{}),20)(1),/timed out/);
});

test('direct memberships are optional, typed, complete within a part and consistent',async()=>{
  const area=[1,7,12,'東口','entry_only'];
  const valid={...data,areas:[area,[65,7,12,'東口',''],[1,9,8,null,'exit_only']]};
  assert.equal(accessIndex(data,1).nodes.get(1).areas,undefined);
  assert.deepEqual(accessIndex({...data,areas:[]},1).nodes.get(1).areas,[]);
  const read=createAccessReader(async()=>Response.json(valid));
  assert.deepEqual((await read(1)).node.areas,[
    {id:7,version:12,name:'東口',role:'entry_only'},{id:9,version:8,name:null,role:'exit_only'},
  ]);
  for(const areas of [null,{},[null],[[]],[area,area],[[2,1,2,null,'']],[[129,1,2,null,'']],
    [[1,0,2,null,'']],[[1,7,0,'Area','']],[[1,7,12,'   ','']],[[1,7,12,null,9]],
    [area,[65,7,11,'東口','']],[area,[65,7,12,'West','']],
    [[1,7,12,'a'.repeat(256),'']],[[1,7,12,null,'b'.repeat(256)]]])
    assert.throws(()=>accessIndex({...data,areas},1),/membership/);
});

test('emergency, exit, entrance-only and negative observations are distinct',()=>{
  for(const tags of [{entry:'yes',exit:'emergency'},{entrance:'emergency'},{access:'emergency',entrance:'exit'}])
    assert.match(accessDescription(tags),/Emergency/);
  assert.match(accessDescription({exit:'only'}),/exit/);
  assert.match(accessDescription({entrance:'entrance'}),/Do not assume exit/);
  assert.match(accessDescription({entrance:'no'}),/not an entrance/);
  assert.doesNotMatch(accessDescription({exit:'yes',wheelchair:'yes'}),/Marked as an exit/);
});

test('entrance details retain a provider label and distinguish missing fields, node and snapshot',async t=>{
  const dom=new JSDOM('<div id="details" hidden><div id="detail-content"></div></div>');
  t.after(()=>dom.window.close());
  const {document}=dom.window, $=id=>document.getElementById(id);
  const textNode=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el;};
  const {row}=createInspectorRows(textNode);
  let feature,complete;
  const requests=[];
  const {showRailwayPointDetails}=createFeatureInspector({document,$,textNode,row,settings:{},
    signalSources:()=>['railwaySignals'],getCurrentFeature:()=>feature,osmLink:()=>{},
    readAccess:async id=>{
      requests.push(id);
      if(id===2)throw new Error('offline');
      if(id===3)await new Promise(r=>{complete=r;});
      const {nodes,oldest,newest}=accessIndex({...data,areas:[
        [1,7,12,'River <b>Gate</b>','entry_only'],[1,9,8,null,''],
      ]},1);
      return {node:nodes.get(id===3?1:id),oldest,newest};
    }});
  const show=async(id,label,source='stationEntrances')=>{
    feature={source,sourceLayer:source==='stationEntrances'?'standard_station_entrances':'railway_signals',properties:{id,label}};
    showRailwayPointDetails(feature);
    await new Promise(r=>setImmediate(r));
    return $('detail-content').textContent;
  };
  const result=await show('1','E2');
  for(const value of ['E2','2026-11-11 to 2026-12-22','Marked as an exit','node 1 v4','General accessprivate','Foot accessyes','Wheelchairyes'])
    assert.ok(result.includes(value),value);
  assert.match(result,/River <b>Gate<\/b> · relation 7 v12 · role entry_only/);
  assert.match(result,/relation 9 v8/);
  assert.match(result,/walking route/);
  assert.equal($('detail-content').querySelector('b'),null);
  const outside=await show(65);
  assert.match(outside,/No access details recorded/);
  assert.match(outside,/No direct membership in this extract/);
  assert.match(await show(129),/No matching entrance node/);
  assert.match(await show(2),/access details unavailable/);
  assert.match(await show(0),/No entrance node ID/);
  assert.match(await show(3),/Checking/);
  const signal=await show(1,null,'railwaySignals');
  complete();await new Promise(r=>setImmediate(r));
  assert.match(signal,/RAILWAY SIGNAL/);
  assert.equal($('detail-content').textContent,signal,'late response must not replace a signal');
  assert.deepEqual(requests,[1,65,129,2,3]);
});
