import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {osmObject} from '../styles/map-model.mjs';

const code=await readFile(process.argv[2]??'scripts/station-inflight-carry.prototype.mjs','utf8');
const create=vm.runInNewContext(code+'\ncreateStationInFlightCarry',{osmObject});
const rev={},other={};
const loc=(z,x,y,worldX=x)=>({z,x,y,worldX});
const plan=(revision,...groups)=>({revision,tiles:groups.map(copies=>{
 const {z,x,y}=copies[0];return {canonical:{z,x,y},copies};
})});
const point=(id,x,y,type='node')=>({type:1,extent:1,paths:[[{x,y}]],properties:{id:type+'-'+id,name:'Same'}});
let reads=0;
const pair=(copies,...points)=>{
 const vector={layer(){reads++;return points;}};
 return copies.map(tile=>({tile,vector}));
};
const run=(c,p,tiles=[],coverage='loading',errors=[])=>c({plan:p,tiles,coverage,errors});
const list=tiles=>Array.from(tiles,i=>[i.tile.worldX,Array.from(i.vector.layer('standard_railway_text_stations'),p=>p.properties.id)]);
const l=loc(2,0,0),lw=loc(2,0,0,4),a=loc(3,0,0),aw=loc(3,0,0,8),b=loc(3,1,0),bw=loc(3,1,0,9);
const initial=pair([l,lw],point(9,.25,.2),point(9,.75,.3,'way'),point(8,1.002,.2));
const detail=plan(rev,[a,aw],[b,bw]),normal=plan(rev,[l,lw]), stats={};
const carry=create({counters:stats});
const seed=()=>run(carry,normal,initial,'ready');
seed();
assert.deepEqual(list(run(carry,detail)),[[0,['node-9','way-9']],[4,['node-9','way-9']]]);
const canonicalReady=pair([b,bw],point(9,.6,.2));
assert.deepEqual(list(run(carry,detail,canonicalReady)),[[1,['node-9']],[9,['node-9']]]);
const terminal=[{tile:{z:3,x:0,y:0}}];
assert.deepEqual(list(run(carry,detail,[], 'failed',terminal)),[[0,['way-9']],[4,['way-9']]],
 'one failed canonical tile is terminal for both copies, not the other canonical tile');
assert.deepEqual(list(run(carry,detail,[...pair([a,aw]),...pair([b,bw])],'ready')),[[0,[]],[8,[]],[1,[]],[9,[]]]);
assert.deepEqual(list(run(carry,normal)),[],'authoritative empty cannot leave old markers');
seed();
assert.deepEqual(list(run(carry,normal)),[[0,['node-9','way-9']],[4,['node-9','way-9']]],'return while the target resolution is still pending');
assert.deepEqual(list(run(carry,plan(other,[a,aw],[b,bw]))),[]);
seed();
run(carry,undefined); assert.deepEqual(list(run(carry,detail)),[]);
seed();
assert.deepEqual(list(run(carry,plan(rev,[loc(3,4,2)]))),[],'unseen nonoverlapping view must not receive old markers');
assert.equal(stats.snapshotReads,6,'one decode for each ready canonical snapshot with wraps');

const denseStats={},dense=create({counters:denseStats}),denseReady=pair([l],
 ...Array.from({length:3072},(_,i)=>point(i+100, i===0?.25:.75,.2)));
const densePlan=plan(rev,[l]),fineLeft=plan(rev,[a]),fineRight=plan(rev,[b]);
const before=reads;
for(let i=0;i<120;i++)run(dense,densePlan,[{...denseReady[0],tile:{...l}}],'ready');
assert.equal(reads-before,1,'120 unchanged ready paints may capture only once');
const first=run(dense,fineLeft);
for(let i=0;i<120;i++)assert.equal(run(dense,fineLeft),first,'identical pending state reuses its frame');
assert.equal(denseStats.indexVisits,3072);
assert.equal(denseStats.paintVisits,1,'one requested spatial bucket needs only one resident point');
assert.deepEqual(list(first),[[0,['node-100']]]);
assert.equal(list(run(dense,fineRight))[0][1].length,3071,'pan reveals the other requested bucket only');
assert.deepEqual(list(run(dense,fineLeft)),[[0,['node-100']]],'reversal cannot leak the second bucket');
assert.equal(denseStats.indexVisits,3072,'left/right/reversed viewport uses the same zoom index');
const limited=create({maxPoints:2});
run(limited,densePlan,denseReady,'ready');
assert.deepEqual(list(run(limited,fineLeft)),[],'oversized snapshot fails open, never partial ghost coverage');
const long=create({maxPropertyUnits:8});
run(long,densePlan,pair([l],point(9,.25,.2)),'ready');
assert.deepEqual(list(run(long,fineLeft)),[],'property payload budget is enforced');
const loadTooMany=create({maxPoints:2});run(loadTooMany,normal,initial,'ready');
assert.deepEqual(list(run(loadTooMany,detail)),[],'wrapped point budget counts visible copies');
console.log(JSON.stringify({coverageControls:9,paintRepeats:240,dense:3072,stats:denseStats}));
