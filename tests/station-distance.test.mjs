import test from 'node:test';
import assert from 'node:assert/strict';
import {distanceMetres, nearbyTransport} from '../styles/context.mjs';
import {pickStops, stationDepartures} from '../styles/departures.mjs';

// Independent WGS84.Direct results (GeographicLib 2.1). Include 1 mm
// beyond each inclusive limit to distinguish rounding from membership.
const pairs = [
  [[0,0], [0,0.0036174779082], 400],
  [[0,0], [0,0.0036174869518], 400.001],
  [[0,0], [0.0035941594518,0], 400.1],
  [[0,0], [0,0.0045218473852], 500],
  [[0,0], [0,0.0045218564289], 500.001],
  [[0,0], [0.0044924747359,0], 500.1],
  [[179.9999,75], [-179.98626013036,74.9999995819315], 400],
  [[179.9999,75], [-179.9828001631266,74.999999346768], 500],
  [[12,89.9999], [-168,89.9965187863877], 400],
  [[0,90], [90,89.9955234829846], 500],
  [[-45,-80], [-44.9950826311752,-79.9956042650287], 500.01],
];
const bus = coordinates => ({sourceLayer:'poi', properties:{class:'bus_station'}, geometry:{type:'Point',coordinates}});
const rail = ([lon,lat]) => ({type:'STOP', id:'station', name:'Central', lon, lat, modes:['RAIL']});

test('nearby transport and the rail stop search apply their own WGS 84 radii before rounding',()=>{
  for (const [a,b,metres] of pairs) {
    for (const [origin,end] of [[a,b],[b,a],[[a[0]+360,a[1]],b]]) {
      assert.ok(Math.abs(distanceMetres(origin,end)-metres)<1e-6);
      assert.equal(nearbyTransport(origin,[bus(end)]).length,Number(metres<=500));
      assert.equal(pickStops([rail(end)],rail(origin)).length,Number(metres<=400));
    }
  }
});

test('invalid points cannot appear in either nearby list',()=>{
  for (const end of [[0,90.0001],[NaN,0],[0,Infinity],[0],[]]) {
    assert.deepEqual(nearbyTransport([0,90],[bus(end)]),[]);
    assert.deepEqual(pickStops([rail(end)],rail([0,90])),[]);
  }
});

test('the outgoing box includes the 400 m meridian at the equator before exact stop matching', async()=>{
  const calls=[];
  const board = await stationDepartures({lat:0,lon:0,names:['Central']},{fetch:async address=>{
    const url = new URL(address);
    calls.push(url.pathname);
    if (url.pathname==='/api/v6/map/stops') {
      const south = Number(url.searchParams.get('min').split(',')[0]);
      const north = Number(url.searchParams.get('max').split(',')[0]);
      const lat = pairs[0][1][1];
      assert.ok(south < -lat && north > lat);
      return Response.json([{...rail([0,lat]),stopId:'inside'},{...rail(pairs[1][1]),stopId:'outside'}]);
    }
    assert.equal(url.searchParams.get('stopId'),'inside');
    return Response.json({stopTimes:[]});
  }});
  assert.deepEqual(calls,['/api/v6/map/stops','/api/v1/stoptimes']);
  assert.deepEqual(board.stops.map(s=>s.id),['inside']);
});
