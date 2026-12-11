import assert from 'node:assert/strict';
import vm from 'node:vm';
const old='var wn=dt()?dn:Ue()?mn:xn()?gn:pn,bt=wn;';
const lazy='var wn,bt=(...args)=>(wn??=dt()?dn:Ue()?mn:xn()?gn:pn)(...args);';
let covered=0;
for(const mask of Array.from({length:8},(_,i)=>i)){
 const flags=[!!(mask&1),!!(mask&2),!!(mask&4)];
 function state(code){
  const checks=[],args=[];
  const [dt,Ue,xn]=flags.map((value,i)=>()=>{checks.push(i);return value;});
  const [dn,mn,gn,pn]=['video','modern','forward','old'].map(name=>(...a)=>{args.push([name,...a]);return name;});
  const c={dt,Ue,xn,dn,mn,gn,pn};vm.runInNewContext(code,c);return {c,checks,args};
 }
 const a=state(old),b=state(lazy);
 assert.equal(b.checks.length,0);
 const arg={stamp:mask};
 assert.equal(a.c.bt(arg,'terrarium',mask),b.c.bt(arg,'terrarium',mask));
 assert.equal(a.c.bt(arg,'mapbox',mask),b.c.bt(arg,'mapbox',mask));
 assert.deepEqual(a.checks,b.checks);assert.deepEqual(a.args,b.args);covered++;
}
console.log(JSON.stringify({covered,assertions:'same selected decoder, arguments, short-circuit order and one-time selection; nothing read before first decode'}));
