import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {departureRows} from '../styles/departures.mjs';
import {departureItem} from '../styles/departures-ui.mjs';

// Synthetic observations based on the public labels in #113. Nothing here
// assumes a particular provider will supply these identifiers or numbers.
const at='2026-12-29T09:17:00Z';
const now=Date.parse(at)-10_000;
const rows=(input,t=now)=>departureRows(input,{now:t,count:20});
function observation(feed,train,other={},place={}) {
  return {
    mode:'REGIONAL_RAIL', headsign:'Liège-Guillemins', tripShortName:train,
    displayName:'RE18', routeShortName:'RE18', routeLongName:'Drielandentrein',
    tripId:'20261229_10:01_'+feed+'_trip', routeId:feed+'_region', ...other,
    place:{departure:at, scheduledDeparture:at, stopId:feed+'_station', tz:'Europe/Amsterdam', ...place},
  };
}
function item(row,provisional=false) {
  const {document}=new JSDOM('').window;
  return departureItem(document,row,{provisional,load:()=>assert.fail('details did not open')});
}
const permutations=values=>values.length<2?[values]:values.flatMap((v,i)=>
  permutations(values.filter((_,j)=>i!==j)).map(rest=>[v,...rest]));

test('distinct trip labels veto a weak match without moving live data or transferring a cancellation', () => {
  const a=observation('first','18922'), b=observation('second','18924',
    {cancelled:true,realTime:true},{departure:'2026-12-29T09:21:00Z',track:'4'});
  const separate=rows([[a,b]]);
  for (const boards of permutations([[a],[b]])) {
    assert.deepEqual(rows(boards),separate);
    assert.deepEqual(rows(boards,now+120_000),rows([[b]],now+120_000));
  }
  const old=observation('first','18922',{cancelled:true}), future={...b,cancelled:false};
  for (const boards of permutations([[old],[future]]))
    assert.deepEqual(rows(boards,now+120_000),rows([[future]],now+120_000));
});

test('a train number can also occur in a working ID without becoming an internal route code', () => {
  const a=observation('one','18922',{tripId:'20261229_10:01_one_18922'});
  const b=observation('two','18924',{tripId:'20261229_10:01_two_18924',cancelled:true});
  for (const order of permutations([[a],[b]])) {
    const result=rows(order);
    assert.equal(result.length,2);
    assert.deepEqual(result.find(r=>!r.cancelled).trainNames,['18922']);
    assert.deepEqual(result.find(r=>r.cancelled).trainNames,['18924']);
    for(const r of result) assert.equal(item(r).querySelector('.departure-line').textContent,'RE18');
  }
});

test('train-only labels stay distinct from route badges and repeated labels render once', () => {
  const a=observation('one','ICE 12',{displayName:'',routeShortName:'',routeLongName:'',tripId:null});
  const b=observation('two','ICE 12',{displayName:'ICE 12',routeShortName:'ICE 12',tripId:null});
  const only=item(rows([[a]])[0]), echoed=item(rows([[b]])[0]);
  assert.equal(only.querySelector('.departure-line.departure-train').textContent,'Train ICE 12');
  assert.equal(echoed.querySelector('.departure-line').textContent,'ICE 12');
  assert.equal(echoed.querySelector('.departure-train'),null);
  assert.match(echoed.querySelector('.departure-route').textContent,/Drielandentrein/);
});

test('a missing number cannot join two trains or remove a competing candidate', () => {
  const a=observation('a','18922'), b=observation('b','18924'), unknown=observation('c',null);
  for(const order of permutations([[a],[b],[unknown]])) assert.equal(rows(order).length,3);
  for(const order of permutations([[a],[a,b]])) assert.equal(rows(order).length,3);
  for(const order of permutations([[a],[unknown]])) {
    const result=rows(order);
    assert.equal(result.length,1);
    assert.deepEqual(result[0].trainNames,['18922']);
  }
});

test('equal train numbers do not override differing routes, times, directions or destinations', () => {
  const a=observation('first','18922');
  for (const b of [
    observation('second','18922',{displayName:'S43',routeShortName:'S43'}),
    observation('second','18922',{headsign:'Liège-Guillemins Airport'}),
    observation('second','18922',{}, {scheduledDeparture:'2026-12-29T09:17:30Z'}),
    observation('second','18924'),
    observation('second','018922'),
    observation('second','18922',{directionId:1}),
  ]) for(const order of permutations([[{...a,directionId:0}],[b]])) assert.equal(rows(order).length,2);
  for(const name of ['18922',' 18922 ','１８９２２']) {
    const b=observation('second',name);
    const both=rows([[a],[b]]);
    assert.equal(both.length,1);
    assert.deepEqual(both[0].trainNames,['18922']);
    assert.deepEqual(both,rows([[b],[a]]));
  }
});

test('retain the named Ōji line, route and public train while hiding the other source’s numeric ID', () => {
  const raw=observation('jp-japan-rail','8913771',{headsign:'桜木町',routeId:'jp-japan-rail_8913771',
    displayName:'8913771',routeShortName:'8913771',routeLongName:''});
  const named=observation('jp-tokyo-rail','2223A',{headsign:'(普通 Local) 桜木町 Sakuragichō',
    displayName:'JK',routeShortName:'JK',routeLongName:'JR京浜東北線・根岸線'});
  const other=observation('jp-tokyo-rail','2121N',{headsign:'白金高輪',displayName:'N',
    tripId:'20261229_10:01_jp-tokyo-rail_other',routeShortName:'N',routeLongName:'南北線'});
  for(const order of permutations([[raw],[named,other]])) {
    const result=rows(order);
    assert.equal(result.length,2);
    const jk=result.find(r=>r.line==='JK');
    assert.deepEqual(jk.trainNames,['2223A']);
    assert.deepEqual(jk.routeNames,['JR京浜東北線・根岸線']);
    for(const provisional of [false,true]) {
      const el=item(jk,provisional);
      assert.equal(el.querySelector('.departure-line').textContent,'JK');
      assert.match(el.querySelector('.departure-train').textContent,/Train 2223A/);
      assert.doesNotMatch(el.textContent,/8913771|2121N|南北線/);
      if(!provisional) assert.match(el.querySelector('.departure-route').textContent,/JR京浜東北線・根岸線/);
    }
  }
});

test('a fully identified boarding can retain multiple supplied labels without asserting two trains', () => {
  const first=observation('shared','18922'), second=observation('shared','18924',{routeLongName:'Dreiländerzug'});
  for(const order of permutations([first,second])) for(const boards of [[order],order.map(t=>[t])]) {
    const result=rows(boards);
    assert.equal(result.length,1);
    const [r]=result;
    assert.deepEqual(r.trainNames,['18922','18924']);
    assert.deepEqual(r.routeNames,['Dreiländerzug','Drielandentrein']);
    assert.match(item(r).querySelector('.departure-train').textContent,/Train labels differ/);
  }
});

test('presentation keeps the numeric route guard, text-only markup and independent trip labels', () => {
  for (const label of ['20022891',' 20022891 ','２００２２８９１','１２','١٢','8913771']) {
    const raw=observation('one',label,{routeLongName:'',routeShortName:label,displayName:label});
    const [row]=rows([[raw]]);
    assert.equal(row.line,'');
    assert.equal(item(row).querySelector('.departure-train'),null);
  }
  const [r]=rows([[observation('two','<b>Train</b>',{routeLongName:'<i>Line</i>'})]]);
  const el=item(r);
  assert.equal(el.querySelector('b,i'),null);
  assert.match(el.textContent,/<b>Train<\/b>/);
  assert.match(el.textContent,/<i>Line<\/i>/);
});
