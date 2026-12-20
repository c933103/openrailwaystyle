const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const asset=fs.readFileSync(process.argv[2],'utf8');
const fixture=fs.readFileSync(process.argv[3] || './extended-firefox.cjs','utf8');
// Use the exact mutation expressions in the rendered fixture, not a second version of the candidate.
const source=fixture.slice(fixture.indexOf('const marker'),fixture.indexOf('const markup'));
const originalArms=vm.runInNewContext('const assert=check; const stock=asset;'+source+';[handler,probe.slice(start,probe.indexOf("class ",start+6)),carry]',{asset,check:assert});
const [, , carry]=originalArms;
const classes=[...originalArms, carry.replace('f&&this._atlasOnlySingle&&','f&&')];
assert.notEqual(classes[3],carry);
const arms=['stock','latch-only','latch-and-exclusive-carry','faulty-ungated-carry'];
class P{constructor(x,y){this.x=x;this.y=y} _add(a){this.x+=a.x;this.y+=a.y;return this}sub(a){return new P(this.x-a.x,this.y-a.y)}div(n){return new P(this.x/n,this.y/n)}mag(){return Math.hypot(this.x,this.y)}}
const cases = {
 'subthreshold-to-pair-to-single': [['touchstart',[10]],[ 'touchmove',[11] ],['touchstart',[11,61]],['touchmove',[15,65]],['touchend',[15]],['touchmove',[16]],['touchmove',[14]],['touchend',[]]],
 'no-pair-control':[['touchstart',[10]],['touchmove',[11]],['touchmove',[15]],['touchmove',[10]],['touchend',[]]],
 'cancel-clears-prefix':[['touchstart',[10]],['touchmove',[11]],['touchcancel',[]],['touchstart',[10]],['touchmove',[11]],['touchmove',[12]],['touchend',[]]],
};
const result={};
for(const [name,events] of Object.entries(cases)){
  result[name]=classes.map(code=>{
    const H=vm.runInNewContext('('+code.trim()+')',{t:{P},pr:(touches,points)=>Object.fromEntries(touches.map((q,i)=>[q.identifier,points[i]]))});
    const h=new H({clickTolerance:3},{cooperativeGestures:{isEnabled(){return false}}});
    return events.map(([type,points])=>h[type]({preventDefault(){}},points.map(x=>new P(x,130)),points.map((x,i)=>({identifier:i+1})))?.panDelta.x??null);
  });
}
assert.deepEqual(result['subthreshold-to-pair-to-single'][2],[null,null,null,4,null,1,-2,null]);
assert.deepEqual(result['subthreshold-to-pair-to-single'][0],[null,null,null,4,null,1,-2,null]);
assert.deepEqual(result['no-pair-control'][2],[null,null,5,-5,null]);
assert.deepEqual(result['no-pair-control'][0],[null,null,4,null,null]);
assert.deepEqual(result['cancel-clears-prefix'][2],Array(7).fill(null));
assert.deepEqual(result['subthreshold-to-pair-to-single'][3],[null,null,null,4,null,6,-2,null]);
console.log(JSON.stringify({arms,result},null,2));
