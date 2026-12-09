import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {compileFlatFrame} from '../../../styles/flat-frame.mjs';
import {labelExpression} from '../../../styles/map-model.mjs';
import {candidateLanguageSource} from './language-fence.mjs';

const inputBlobs={
 'flat-frame.mjs':'93d893ecb8539dce19e45335dd4166243e8dce50',
 'flat-labels.mjs':'d2da05bb42422149d944854426a2572f46e0c706',
};
for(const [file,hash] of Object.entries(inputBlobs)){
 const bytes=await readFile(new URL('../../../styles/'+file,import.meta.url));
 assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),hash);
}
const archivedApp=await readFile(new URL('../../../styles/app.mjs',import.meta.url));
const proposedApp=candidateLanguageSource('app.mjs',archivedApp);
assert.match(proposedApp,/layer\.source==='stationMajor'\s*\? curatedStationLabelExpression\(settings.language\)\s*:\s*labelExpression\(settings.language\)/);
const modelUrl=new URL('../../../styles/map-model.mjs',import.meta.url);
const proposedModel=candidateLanguageSource('map-model.mjs',await readFile(modelUrl))
  .replace(/from '(\.\/[^']+)'/g,(_,rel)=>"from '"+new URL(rel,modelUrl).href+"'");
const {curatedStationLabelExpression}=await import('data:text/javascript;base64,'+Buffer.from(proposedModel).toString('base64'));

const id={major:'station-major-3-names',provider:'station-stationMed-normal-names',city:'settlement-names'};
const maps={major:'stationMajor',provider:'stationMed',city:'settlement'};
const camera={width:320,height:240,zoom:6.4,tileTransform:()=>[320,0,0,240,0,0]};
const f=(id,x,y,name,extra={})=>({type:1,id,extent:320,paths:[[{x,y}]],properties:{id,name,...extra}});
const group=items=>[{tile:{x:0,y:0,z:0,worldX:0},vector:{layer:()=>items}}];
const styles=(expr,lang)=>Object.keys(id).map(key=>({id:id[key],type:'symbol',source:maps[key],
  'source-layer':key==='major'?'curated-stations':key,'layout':{'text-field':key==='major'?expr:labelExpression(lang),
    'text-size':12,'text-anchor':'center'},paint:{'text-color':'#111111'}}));
const stage=(engine,lang,scenario,props)=>{
 const paint=[],hits=[];
 const ctx={globalAlpha:1,save(){},restore(){},clearRect(){},fillText(t){paint.push(t);},strokeText(){},measureText(t){return {width:[...t].length*6};}};
 const data=new Map([[maps.major,group(props?[f('node-41',76,107,'Raw caption',props)]:[])],
  [maps.provider,group([f('node-41',238,37,'Provider primary'),f('way-41',238,111,'Distinct type'),f('node-42',76,234,'Provider primary')])],
  [maps.city,group([f('node-41',238,202,'City caption')])]]);
 const langExpr=(engine==='candidate'?curatedStationLabelExpression:labelExpression)(lang);
 const r=compileFlatFrame(styles(langExpr,lang))(ctx,camera,data,{overviewLanguage:lang,onSymbol:(g,f)=>hits.push([g.id,f.feature.properties.id])});
 return {lang,scenario,counts:Object.fromEntries(r.layerDraws),hits,paint};
};
const scenarios=[['missing feature',null],['old locale',{atlas_language:'zz',atlas_name:'Old locale'}],
 ['no assigned language',{atlas_name:'Unowned locale'}],
 ['raw caption without assigned name',{atlas_language:'LANG',atlas_name:''}],
 ['current curated name',{atlas_language:'LANG',atlas_name:'Current curated'}]];
const rows=Object.fromEntries(['stock','candidate'].map(engine=>[engine,['en','fr','mn-Mong'].flatMap(lang=>
 scenarios.map(([name,props])=>stage(engine,lang,name,props&&{...props,...(props.atlas_language==='LANG'?{atlas_language:lang}:{})}))) ]));
function assertCommon(row){
 assert.ok(row.hits.some(([key,value])=>key===id.provider&&value==='way-41'));
 assert.ok(row.hits.some(([key,value])=>key===id.provider&&value==='node-42'));
 assert.ok(row.hits.some(([key,value])=>key===id.city&&value==='node-41'));
}
const unowned=new Set(['no assigned language','raw caption without assigned name']);
for(const row of rows.stock){
 assertCommon(row);
 if(unowned.has(row.scenario)){
  assert.equal(row.counts[id.major],1);
  assert.ok(row.hits.some(([key,v])=>key===id.provider&&v==='node-41'));
  assert.ok(row.paint.some(t=>['Raw caption','Unowned locale'].includes(t)));
 }
}
for(const row of rows.candidate){
 assertCommon(row);
 const current=row.scenario==='current curated name';
 assert.equal(row.counts[id.major],current?1:0);
 assert.equal(row.hits.some(([key,v])=>key===id.provider&&v==='node-41'),!current);
 assert.ok(!row.paint.some(t=>['Raw caption','Unowned locale','Old locale'].includes(t)));
}
console.log(JSON.stringify({inputBlobs,casesPerVariant:15,wrongStockCases:rows.stock.filter(r=>unowned.has(r.scenario)).length,rows},null,2));
