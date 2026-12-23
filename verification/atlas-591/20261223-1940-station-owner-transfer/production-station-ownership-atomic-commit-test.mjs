import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const vendor=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.14.js','utf8');
const fixture=await readFile(new URL('./production-station-ownership-atomic-fixture.mjs',import.meta.url),'utf8');
const before=vendor.indexOf('class ht{constructor(e,t,i,o)'),after=vendor.indexOf('class dt{constructor(e,t,i)',before);
const c0=vendor.indexOf('commit(e){this.commitTime='),c1=vendor.indexOf('updateLayerOpacities(e,t)',c0);
assert.ok(before>=0&&after>before&&c0>after&&c1>c0);
const classes=vendor.slice(before,after);
const old=vendor.slice(c0,c1);
const snippet=fixture.match(/const code=`([\s\S]*?)`;\n bundled\.replace|const code=`([\s\S]*?)`;\n bundled=bundled\.replace\(at/);
assert.ok(snippet,'exact experiment commit snippet missing');const injection=snippet[1]??snippet[2];
const mark='for(const e in r)this.variableOffsets[e]';
assert.equal(old.split(mark).length,2);
const next=old.replace(mark,()=>injection+mark);
const invoke=(code,previous,current,options={})=>{
 const logs=[];
 const build=new Function('console',classes+';return class P{'+code+'}')({log:v=>logs.push(v)});
 const p=new build();
 p.transform={zoom:6.7};p.placements={2:{text:!!options.keepOld,icon:false,skipFade:false},3:{text:options.accept!==false,icon:false,skipFade:false}};
 const opacities={2:{text:{opacity:options.opacity??1,placed:options.oldPlaced!==false},icon:{opacity:0,placed:false}}};
 if(options.preexistingHidden)opacities[3]={text:{opacity:0,placed:false},icon:{opacity:0,placed:false}};
 p.prevPlacement={zoomAdjustment:()=>0,symbolFadeChange:()=>options.fade??0.2,opacities,variableOffsets:{},placedOrientations:{},lastPlacementChangeTime:0,atlasStationOwnerRecords:[previous]};
 p.opacities={};p.variableOffsets={};p.placedOrientations={};
 p.atlasStationOwnerRecords=[current,...(options.keepOld?[previous]:[])];
 p.commit(1);
 return {old:p.opacities[2]?.text?.opacity??0,new:p.opacities[3]?.text?.opacity??0,newPlaced:p.opacities[3]?.text?.placed??false,logs:logs.length};
};
const prior={id:2,keys:['node-1'],long:.8,name:'Shared Name',lang:'local',layer:'station-med'};
const owner={id:3,keys:['node-1'],long:.8,name:'Shared Name',lang:'local',layer:'station-major'};
const cases=[
 ['fresh-owner',prior,owner,{},true,1],
 ['previously-hidden-incoming',prior,owner,{preexistingHidden:true},true,1],
 ['partial-opacity',prior,owner,{opacity:.4,fade:.2},true,.6000000000000001],
 ['curated-typed-alias',prior,{...owner,keys:['relation-2','node-1']},{},true,1],
 ['distinct-station-same-name',prior,{...owner,keys:['node-2']},{},false],
 ['other-world-copy',prior,{...owner,long:1.8},{},false],
 ['different-language',prior,{...owner,lang:'en'},{},false],
 ['changed-name',prior,{...owner,name:'New Name'},{},false],
 ['previous-owner-still-accepted',prior,owner,{keepOld:true},false],
 ['new-owner-not-accepted',prior,owner,{accept:false},false],
 ['previous-unplaced',prior,owner,{oldPlaced:false},false],
];
const rows=[];
for(const [name,prev,cur,opt,transfer,expected] of cases){
 const stock=invoke(old,prev,cur,opt),proposed=invoke(next,prev,cur,opt);
 if(transfer){assert.equal(stock.new,0,name+' original must start with zero');assert.ok(stock.old>0,name+' outgoing was visible');assert.equal(proposed.old,0,name+' previous owner retires');assert.ok(Math.abs(proposed.new-expected)<1e-9,name+' new inherits previous fade opacity');assert.equal(proposed.logs,1);}else assert.deepEqual(proposed,stock,name+' untouched control');
 rows.push({name,stock,proposed});
}
const result={vendorSha256:createHash('sha256').update(vendor).digest('hex'),cases:rows};
console.log(JSON.stringify(result,null,2));
if(process.env.RESULT)await writeFile(process.env.RESULT,JSON.stringify(result,null,2)+'\n');
