'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createHash}=require('node:crypto');
const pins=['eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8',process.argv[4]];
const seed=0x06749465; let rng=seed;
const rand=(n)=>{rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;return (rng>>>0)%n};
const digest=(file)=>createHash('sha256').update(file).digest('hex');
const stock=fs.readFileSync(process.argv[2],'utf8'),next=fs.readFileSync(process.argv[3],'utf8');
assert.deepEqual([digest(stock),digest(next)],pins);
class P{constructor(x,y){this.x=x;this.y=y}sub(p){return new P(this.x-p.x,this.y-p.y)}_add(p){this.x+=p.x;this.y+=p.y;return this}mag(){return Math.hypot(this.x,this.y)}div(n){return new P(this.x/n,this.y/n)}}
const pr=(touches,points)=>Object.fromEntries(touches.map(({identifier},i)=>[identifier,points[i]]));
const marker='_shouldBePrevented(e){return e<(this._map.cooperativeGestures.isEnabled()?2:1)}';
function parse(src){assert.equal(src.split(marker).length,2);const at=src.indexOf(marker);return vm.runInNewContext('('+src.slice(src.lastIndexOf('class ',at),src.indexOf('class ',at))+')',{t:{P},pr})}
const baseline=parse(stock), candidate=parse(next);
const ev=(type,...points)=>({type,points}), start=(x,y)=>ev('touchstart',[15,x,y]), move=(x,y)=>ev('touchmove',[15,x,y]), cancel=ev('touchcancel'), end=ev('touchend');
function play(C,tol,path,coop=false){
 let blocked=0,prevented=0;
 const handler=new C({clickTolerance:tol},{cooperativeGestures:{isEnabled:()=>coop,notifyGestureBlocked(){blocked++}}});
 const deltas=[]; for(const {type,points} of path){const val=handler[type]({preventDefault(){prevented++}},points.map(([,x,y])=>new P(x,y)),points.map(([identifier])=>({identifier})));deltas.push(val?[val.panDelta.x,val.panDelta.y]:null)}
 return {deltas,blocked,prevented};
}
const sum=(ds)=>ds.reduce(([x,y],d)=>d?[x+d[0],y+d[1]]:[x,y],[0,0]);
const report={seed,baseline:0,candidate:0,activationCases:0,belowThresholdCases:0,secondContactBeforeActivation:0,secondContactAfterActivation:0,cooperativeParity:0,resetCases:0,byTolerance:{}};
for(const tol of [4,5,10,15]) {
 const result=report.byTolerance[tol]={baselineMisses:0,cases:0,maxPrefixErrorPx:0};
 for(let idx=0;idx<256;idx++){
  const [x,y]=[rand(1000)-500,rand(1000)-500];
  const [u,v]=[rand(2)?1:-1,rand(2)?1:-1];
  const activation=idx%2?[u*tol,0]:[u*(tol+rand(60)),v*(tol+rand(60))];
  const points=[[0,0],[u,0],[u,v],activation,[u*(tol+rand(20)),v*(tol+rand(20))],[u,v],[0,0],[-u,0],[-u*(tol+1),0],[0,0]];
  const path=[start(x,y),...points.slice(1).map(([dx,dy])=>move(x+dx,y+dy)),end];
  const one=play(candidate,tol,path),old=play(baseline,tol,path);
  for(let k=0;k<points.length;k++){
   const expected=k<3?[0,0]:points[k], now=sum(one.deltas.slice(0,k+1)), previous=sum(old.deltas.slice(0,k+1));
   assert.deepEqual(now,expected);
   result.maxPrefixErrorPx=Math.max(result.maxPrefixErrorPx,Math.hypot(now[0]-expected[0],now[1]-expected[1]));
   if(k>=3&&(previous[0]!==expected[0]||previous[1]!==expected[1])){result.baselineMisses++;report.baseline++}
   report.candidate++;result.cases++;
  }
  report.activationCases++;
  const small=[start(x,y),move(x+u,y),move(x+u,y+v),end];
  const smallNext=play(candidate,tol,small);
  assert.deepEqual(smallNext,play(baseline,tol,small));assert.ok(smallNext.deltas.every(d=>d===null));report.belowThresholdCases++;
  const second=(early)=>{
   const mid=early?1:tol+1, m=x+u*mid, n=y+v*mid;
   return [start(x,y),move(m,n),ev('touchstart',[15,m,n],[33,m+80,n+30]),ev('touchmove',[15,m+u,n+v],[33,m+80+u,n+30+v]),ev('touchend',[15,m+u,n+v]),move(m+(tol+12)*u,n+(tol+12)*v),move(x,y),end];
  };
  for(const early of [true,false]){
   const mixed=second(early);assert.deepEqual(play(candidate,tol,mixed),play(baseline,tol,mixed));
   report[early?'secondContactBeforeActivation':'secondContactAfterActivation']++;
   assert.deepEqual(play(candidate,tol,mixed,true),play(baseline,tol,mixed,true));report.cooperativeParity++;
  }
  for(const reset of [cancel,end]){
   const combined=[...path.slice(0,5),reset,...path];
   assert.deepEqual(play(candidate,tol,combined).deltas.slice(6),one.deltas);report.resetCases++;
  }
 }
}
assert.ok(report.baseline>1000);
console.log(JSON.stringify({pins,report},null,2));
