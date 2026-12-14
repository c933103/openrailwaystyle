import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileFlatTextLabel as old} from './styles/flat-labels-baseline.mjs';
import {compileFlatTextLabel as next} from './styles/flat-labels.mjs';
const all=JSON.parse(readFileSync('styles/world.style.json')).layers.filter(x=>/^(station-(stationLow|stationMed|stations|detail)-[a-z-]+-names)$/.test(x.id));
const layer=(id,filter)=>({id,type:'symbol',source:'fixture','source-layer':'station',layout:{'text-field':['get','name']},filter});
all.push(layer('station-stations-legacy-names',['==','station','train']));
all.push(layer('station-stations-legacy-all-names',['all',['==','station','train'],['!=','station_size','small']]));
all.push(layer('station-stations-state-names',['has','station']));
let checks=0;
for(const l of all){
 const before=old(l), after=next(l);
 for(const zoom of [10.99,11,11,11.01,11,7,4,12,17]) {
  for(const station of [undefined,null,'','funicular','tram','light_rail','train','subway',true,0,{},'😀'.repeat(80)]) {
   for(const feature of ['station','halt','tram_stop',undefined]) for(const station_size of ['small','large','normal',undefined]){
    const props={station,station_size,feature,name:'Same text is not a station identity',state:checks%5===0?'disused':'present'};
    const f={type:1,id:checks,properties:props};
    const global={zoom:zoom+.27}, filterGlobal={zoom}, tile={x:checks%5,y:5,z:8};
    try {assert.deepEqual(after.resolve(global,f,tile,{},filterGlobal),before.resolve(global,f,tile,{},filterGlobal));}
    catch(err){throw new Error(JSON.stringify({l:l.id,props,zoom}),{cause:err})}
    checks++;
   }
  }
 }
}
assert.equal(checks,all.length*1728);
console.log(JSON.stringify({mixedFilterComparisons:checks,layers:all.length,includesLegacyComparisonAndNestedLegacy:true}));
