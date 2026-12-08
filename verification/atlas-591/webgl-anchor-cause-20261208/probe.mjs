import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {BROWSER_LIBRARIES} from '../../../scripts/browser-libraries.mjs';
const target=BROWSER_LIBRARIES.find(l=>l.package==='maplibre-gl'&&l.target.endsWith('.js'));
const packed=await readFile('styles/'+target.target),sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(sha256(packed),target.sha256,'must use the reviewed published-distribution bytes');
const embedded=packed.toString().match(/\/\*atlas-mongolian-start\*\/([\s\S]+?)\/\*atlas-mongolian-end\*\//);
assert.ok(embedded);
const {atlasMongolianShapeText:shapeForms,atlasMongolianVerticalize:verticalize}=new Function(embedded[1]+'; return {atlasMongolianShapeText,atlasMongolianVerticalize};')();
const root='node_modules/maplibre-gl';
const map=JSON.parse(await readFile(root+'/dist/maplibre-gl.js.map'));
const shapePath='src/symbol/shaping.ts', placePath='src/symbol/placement.ts';
const production=[];
for(const path of [shapePath,placePath]){
 const bytes=await readFile(root+'/'+path);
 assert.equal(bytes.toString(),map.sourcesContent[map.sources.indexOf('../'+path)]);
 production.push(sha256(bytes));
}
const placement=(await readFile(root+'/'+placePath,'utf8')).match(/function calculateVariableLayoutShift\([\s\S]+?\n}\n/);
assert.ok(placement);
const {outputFiles:[out]}=await build({stdin:{contents:
  `import {shapeText,getAnchorAlignment} from './${root}/${shapePath}';
  import {Formatted} from '@maplibre/maplibre-gl-style-spec';
  import Point from '@mapbox/point-geometry';
  ${placement[0]}
  export {shapeText,Formatted,calculateVariableLayoutShift};`,resolveDir:process.cwd(),loader:'ts'},format:'esm',platform:'node',bundle:true,write:false});
const {shapeText,Formatted,calculateVariableLayoutShift}=await import('data:text/javascript;base64,'+Buffer.from(out.contents).toString('base64'));
const word='ᠲᠠᠪᠠᠨ', short='Таван', long='Таван шар Улаанбаатар';
const inputs={pure:word,short:short+' '+word,long:long+' '+word,reverse:word+' '+long,
 rows:long+'\n'+short+'\n'+word,rowsReverse:word+'\n'+short+'\n'+long};
const box=s=>({left:s.left,right:s.right,top:s.top,bottom:s.bottom});
const dims=b=>[b.right-b.left,b.bottom-b.top];
const firstMongol=s=>s.positionedLines.flatMap(l=>l.positionedGlyphs).find(g=>g.glyph>=0xF0000&&g.glyph<0xF0DB0);
const lineHeight=26, maxWidth=260;
function at(text){
 const framed=shapeForms(text),fonts={},stack='fixture';
 for(const char of framed){
  const id=char.codePointAt(0);if(id===10)continue;
  const mongol=id>=0xF0000&&id<0xF0DB0;
  fonts[id]={id,metrics:{advance:char===' '?6:mongol?11:14,left:1,top:17,width:mongol?10:13,height:19}};
 }
 const shaped=shapeText(Formatted.fromString(framed),{[stack]:fonts},{},{},stack,maxWidth,lineHeight,'center','center',0,[0,0],1,false,24,24);
 assert.ok(shaped,JSON.stringify(text));
 const g=firstMongol(shaped),seed=[g.x,g.y],before=box(shaped);
 verticalize(shaped,1,maxWidth,lineHeight);
 const restacked=[g.x,g.y],final=box(shaped);
 return {seed,restacked,before,final,visual:Object.fromEntries(['top','bottom','left','right'].map(anchor=>{
  const shift=calculateVariableLayoutShift(anchor,...dims(final),[0,0],1);
  return [anchor,{shift:[shift.x,shift.y],origin:[g.x+shift.x,g.y+shift.y]}];
 }))};
}
const results=Object.fromEntries(Object.entries(inputs).map(([key,text])=>[key,at(text)]));
const control=results.pure,change=(other,anchor)=>{
 const values=results[other],sub=(a,b)=>a.map((v,i)=>+(v-b[i]).toFixed(5));
 return {shaping:sub(values.restacked,control.restacked),placement:sub(values.visual[anchor].shift,control.visual[anchor].shift),
  paintedOriginPrediction:sub(values.visual[anchor].origin,control.visual[anchor].origin)};
};
const contrast=Object.fromEntries(Object.keys(results).filter(k=>k!=='pure').map(k=>[k,Object.fromEntries(['top','bottom','left','right'].map(anchor=>[anchor,change(k,anchor)]))]));
assert.ok(contrast.long.top.shaping[0]>40&&contrast.reverse.top.shaping[0]<-40,'changing script order shifts the current shaping itself');
assert.ok(contrast.rows.top.placement[1]!==0,'native variable-anchor placement introduces an additional size-dependent y shift');
assert.ok(contrast.long.left.placement[0]!==0,'native variable-anchor placement also introduces a size-dependent x shift');
console.log(JSON.stringify({renderer:{path:target.target,sha256:target.sha256,shapingSource:production[0],placementSource:production[1]},results,contrast},null,2));
