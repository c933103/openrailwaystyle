import test from 'node:test';
import assert from 'node:assert/strict';
import {createOwnership} from './ownership.mjs';
const N={identity:'node-12',wrap:0}, A={identity:'way-2',wrap:0}, P={identity:'relation-12',wrap:0};
const ready=(text='Central',anchor=[1,2])=>({status:'ready',text,anchor,language:'mn'});
const set=(r,k,source,value=ready())=>r.settle(r.begin({...k,source}),value);
const result=(r,id,visible,configs,occupied=[])=>r.frame({id,visible,occupied,witnesses:new Map(configs.map(([record,box,more])=>[record,{frame:id,drawable:true,boxes:[box],...more}]))});
const r0=[0,0,15,6],r1=[20,0,35,6],r2=[40,0,55,6];

test('arrival, preparation and same-frame handoff are different boundaries',()=>{
 const r=createOwnership({locale:'mn'});
 set(r,N,'curated'); const [old]=r.candidates(N.identity,0);
 const t=r.begin({...N,source:'provider'});
 assert.deepEqual(result(r,1,[N],[[old,r0]]),[old]);
 assert.equal(r.settle(t,ready('Новый',[3,4])),true);
 const [next]=r.candidates(N.identity,0);
 assert.deepEqual(result(r,2,[N],[[old,r0],[next,r1,{frame:1}]]),[old]);
 assert.deepEqual(result(r,3,[N],[[old,r0],[next,r1,{drawable:false}]]),[old]);
 assert.deepEqual(result(r,4,[N],[[old,r0],[next,r1]]),[next]);
 assert.deepEqual(next.anchor,[3,4]); assert.equal(next.text,'Новый');
});

test('frame collision applies to complete label; failed alternative does not reserve its space',()=>{
 const r=createOwnership({locale:'mn'});
 for (const k of [N,P]) set(r,k,'curated');
 set(r,N,'provider',ready('New'));
 const [next,old]=r.candidates(N.identity,0); const [peer]=r.candidates(P.identity,0);
 const ws=[[old,r0],[next,r1,{boxes:[r1,[60,0,75,6]]}],[peer,r1]];
 assert.deepEqual(result(r,1,[N,P],ws,[[61,1,63,4]]),[old,peer]);
 assert.deepEqual(result(r,2,[N,P],ws,[r0,r1]),[]);
 assert.deepEqual(result(r,3,[N,P],[[old,r0],[next,r2],[peer,r1]]),[next,peer]);
});

test('explicit aliases dedupe, distinct typed same-name entries and visible world copies do not',()=>{
 const r=createOwnership({locale:'mn',aliases:new Map([[A.identity,N.identity]])});
 const W={...A,wrap:1};
 for(const k of [A,P,W]) set(r,k,'curated');
 const [one]=r.candidates(N.identity,0),[two]=r.candidates(P.identity,0),[three]=r.candidates(A.identity,1);
 assert.deepEqual(result(r,1,[N,A,P,W],[[one,r0],[two,r1],[three,r2]]),[one,two,three]);
 assert.equal(one.text,two.text); assert.equal(one.text,three.text);
 assert.throws(()=>r.begin({identity:'12',wrap:0,source:'provider'}),/identity/);
 assert.throws(()=>createOwnership({locale:'mn',aliases:new Map([[A.identity,N.identity],[N.identity,A.identity]])}),/alias/);
});

test('out-of-order, one-tile failure, source-empty and explicit withdrawal differ',()=>{
 const r=createOwnership({locale:'mn'});
 set(r,N,'curated');set(r,N,'provider',ready('Existing'));
 const [previous,old]=r.candidates(N.identity,0);
 const obsolete=r.begin({...N,source:'provider'}), current=r.begin({...N,source:'provider'});
 assert.equal(r.settle(obsolete,{status:'empty'}),false);
 assert.equal(r.settle(current,{status:'failed'}),true);
 assert.deepEqual(result(r,1,[N],[[previous,r1],[old,r0]]),[previous]);
 set(r,N,'provider',{status:'empty'});
 assert.deepEqual(result(r,2,[N],[[previous,r1],[old,r0]]),[old]);
 const pending=r.begin({...N,source:'provider'});
 r.withdraw(N.identity,0);
 assert.equal(r.settle(pending,ready()),false);
 assert.deepEqual(result(r,3,[N],[[old,r0]]),[]);
});

test('wrong locale and unbound/malformed drawable witnesses fail closed',()=>{
 const r=createOwnership({locale:'mn'});
 assert.throws(()=>set(r,N,'provider',{...ready(),language:'en'}),/payload/);
 set(r,N,'curated');
 const [one]=r.candidates(N.identity,0);
 assert.deepEqual(result(r,1,[N],[[{...one},r0]]),[]);
 assert.deepEqual(result(r,2,[N],[[one,r0,{boxes:[[0,0,0,0]]}]]),[]);
 assert.throws(()=>result(r,3,[N],[[one,r0]],[[0,0,0,0]]),/frame/);
});

test('already-painted provider survives a newer provider record until that exact body is drawable',()=>{
 const r=createOwnership({locale:'mn'});
 set(r,N,'provider',ready('Version one'));
 const [first]=r.candidates(N.identity,0), initial=result(r,1,[N],[[first,r0]]);
 assert.equal(r.presented(1,initial),true);
 set(r,N,'provider',ready('Version two',[3,4]));
 const [next,retained]=r.candidates(N.identity,0);
 assert.equal(retained,first);
 assert.deepEqual(result(r,2,[N],[[retained,r0],[next,r1,{frame:1}]]),[first]);
 const joint=result(r,3,[N],[[retained,r0],[next,r1]]);
 assert.deepEqual(joint,[next]);assert.equal(r.presented(3,[next]),false);
 assert.equal(r.presented(3,joint),true);
 assert.deepEqual(r.candidates(N.identity,0),[next]);
 const stale=result(r,4,[N],[[next,r1]]);
 set(r,N,'provider',{status:'empty'});
 assert.equal(r.presented(4,stale),false);
 assert.deepEqual(result(r,5,[N],[[next,r1]]),[]);
});
