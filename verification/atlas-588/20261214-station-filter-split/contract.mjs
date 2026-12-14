import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {latest,normalizePropertyExpression} from '@maplibre/maplibre-gl-style-spec';
import {compileFlatTextLabel as old, flatLabelCandidates as placeOld} from './styles/flat-labels-baseline.mjs';
import {compileFlatTextLabel as next, flatLabelCandidates as place} from './styles/flat-labels.mjs';
const station=(name,id=42)=>({id,type:1,properties:{name,rank:3,'name:mn':'Монгол'},extent:4096,paths:[[{x:500,y:700}]]});
const layer=(layout,paint,filter)=>({id:'station-stations-fixture-names',type:'symbol',source:'fixture','source-layer':'station',layout,paint,filter});
const z=n=>({zoom:n}), A={x:25,y:33,z:6}, B={x:26,y:33,z:6};
const cases=[
 layer({'text-field':'{name} ({name:mn})','text-transform':'uppercase','text-offset':[2,3]}, {'text-color':'#123456','text-opacity':1}),
 layer({'text-field':['format',['get','name'],{},' / ',{},['get','name:mn'],{}], 'text-size':['interpolate',['linear'],['zoom'],9,10,13,18],'symbol-sort-key':['get','rank']},{'text-opacity':['case',['boolean',['feature-state','hidden'],false],0,1]},['>=',['zoom'],11]),
 layer({'text-field':['get','name:mn'],'text-variable-anchor':['left','right'],'text-size':12},{'text-opacity':0}),
 layer({'text-field':'constant','text-anchor':'right','text-size':13},{'text-opacity':1}),
 layer({'text-field':['get','name'],'text-size':13}),
];
const contexts=[9,10.01,10.99,11,11.0001,12.75,17];
let comparisons=0, nonnull=0;
for(const c of cases){
 const before=old(c),after=next(c);
 for(const f of [station('Alpha'),station('Beta'),station('Монгол',43)]) for(const zoom of contexts)
  for(const filter of [10.99,11,14]) for(const tile of [A,B]) for(const state of [{},{hidden:true}]){
  const args=[z(zoom),f,tile,state,z(filter)];
  const a=before.resolve(...args), b=after.resolve(...args);
  assert.deepEqual(b,a);comparisons++; if(b){nonnull++; assert.notEqual(b,after.resolve(...args));}
 }
 for(const x of [50,77,900]) for(const worldX of [25,89]) {
  const viewport={width:480,height:824,tileTransform:()=>[256,0,0,256,x,100]};
  const args=[[station('Alpha'),station('Beta',43)],{...A,worldX},viewport,z(11.01),()=>({}),z(11)];
  assert.deepEqual(place(after,...args),placeOld(before,...args));comparisons++;
 }
}
const JSONStyle=JSON.parse(readFileSync('styles/world.style.json'));
const schema=readFileSync('styles/flat-labels-baseline.mjs','utf8').split('const properties={')[1].split('};')[0];
const styleProperties=[...schema.matchAll(/\['(layout|paint)','([^']+)'\]/g)].map(x=>x.slice(1));
const groups={};
for(const l of JSONStyle.layers.filter(l=>old(l)&&(l.layout?.['symbol-placement']??'point')==='point'&&!l.layout?.['icon-image'])){
  const counts={};
  for(const [section,key] of styleProperties){
    const spec=latest[section+'_symbol'][key], e=normalizePropertyExpression(l[section]?.[key]??spec.default,spec);
    counts[e.kind]=(counts[e.kind]??0)+1;
  }
  const group=l.id.startsWith('station-')?'station':'other';
  const g=groups[group]??={layers:0,values:0,kinds:{}};g.layers++;g.values+=styleProperties.length;
  for(const [k,v] of Object.entries(counts))g.kinds[k]=(g.kinds[k]??0)+v;
}
const layers=JSONStyle.layers.filter(l=>old(l));
let realComparisons=0, supportedVisible=0;
for (const l of layers) {
 const before=old(l),after=next(l);assert.equal(after.placement,before.placement);
 const props={name:'Trial',osm_id:542,osm_type:'node',feature:'station',railway:'station',state:'present',station:'train',station_size:'large'};
 for (const zoom of contexts) for(const type of [1,2,3]){
   const f={...station('Trial'),type,properties:props};
   const a=before.resolve(z(zoom),f,A,{},z(Math.floor(zoom))), b=after.resolve(z(zoom),f,A,{},z(Math.floor(zoom)));
   assert.deepEqual(b,a);realComparisons++;if(a)supportedVisible++;
 }
}
assert.ok(nonnull>0&&supportedVisible>0);
console.log(JSON.stringify({comparisons,nonnull,realLayers:layers.length,realComparisons,supportedVisible,groups},null,2));
