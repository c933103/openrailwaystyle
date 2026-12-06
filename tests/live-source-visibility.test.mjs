import test from 'node:test';
import assert from 'node:assert/strict';
import {createRailProviderRecovery, createSourceFailures} from '../styles/rail-provider-recovery.mjs';

function viewport() {
 const source={url:'atlasrail://https://openrailwaymap.app/fixture'};
 const layers=new Map();let zoom=12,serializations=0;
 const make=(id,src,minzoom,maxzoom,visibility)=>{
  const live={id,source:src,minzoom,maxzoom,visibility,getLayoutProperty:(property)=>property==='visibility'?live.visibility:undefined};
  layers.set(id,live);return live;
 };
 const target=make('target','target',12,15,'visible');
 make('other','other',0,24,'visible');
 const map={getSource:id=>id==='target'?source:undefined,getZoom:()=>zoom,
  getLayersOrder:()=>[...layers.keys()],getLayer:id=>layers.get(id),
  getStyle:()=>{serializations++;return {layers:[...layers.values()].map(x=>({...x,layout:{visibility:x.visibility}}))};}};
 return {map,source,layers,target,make,setZoom:z=>zoom=z,serializations:()=>serializations};
}

test('retry demand uses live layer metadata without serializing the style, following toggles and zoom',()=>{
 const f=viewport();const timers=new Map();let next=0;
 const r=createRailProviderRecovery(f.map,{active:()=>true,setTimer:(cb,ms)=>{timers.set(++next,{cb,ms});return next;},clearTimer:id=>timers.delete(id)});
 r.noteError({sourceId:'target',error:new Error('Failed to fetch')});
 assert.ok(r.hasFailures());assert.equal(timers.size,1);
 f.setZoom(15);r.wake();assert.equal(r.hasFailures(),false);assert.equal(timers.size,0);
 f.setZoom(12);f.target.visibility='none';r.wake();assert.equal(r.hasFailures(),false);
 const alternate=f.make('alternate','target',11,13,'visible');r.wake();assert.ok(r.hasFailures());assert.equal(timers.size,1);
 f.layers.delete(alternate.id);r.wake();assert.ok(!r.hasFailures());assert.equal(timers.size,0);
 assert.equal(f.serializations(),0);
 r.dispose();
});

test('failure warnings preserve hidden cancellation and rebind at a live style change without serialization',()=>{
 const f=viewport();let demand=[];
 f.map.style={tileManagers:{target:{getIds:()=>demand.map((_,i)=>i),getTileByID:i=>demand[i],getSource:()=>f.source}}};
 const failed={state:'errored',tileID:{canonical:{z:12,x:25,y:145}}};
 const s=createSourceFailures(f.map,'target');
 demand=[failed];s.noteError({tile:failed});assert.ok(s.hasFailures());
 f.target.visibility='none';demand=[];failed.aborted=true;failed.state='unloaded';assert.ok(s.hasFailures());
 f.layers.delete(f.target.id);f.make('replacement','target',12,24,'visible');
 assert.ok(s.hasFailures(),'new layer visibility does not itself prove recovery');
 const loading={state:'loading',tileID:failed.tileID};demand=[loading];
 assert.ok(s.hasFailures());loading.state='loaded';s.noteSourceData({tile:loading});assert.equal(s.hasFailures(),false);
 assert.equal(f.serializations(),0);
});
