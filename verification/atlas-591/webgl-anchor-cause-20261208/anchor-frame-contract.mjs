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
const shapePath='src/symbol/shaping.ts', placePath='src/symbol/placement.ts', collisionPath='src/symbol/collision_feature.ts';
const production=[];
for(const path of [shapePath,placePath,collisionPath]){
 const bytes=await readFile(root+'/'+path);
 assert.equal(bytes.toString(),map.sourcesContent[map.sources.indexOf('../'+path)]);
 production.push(sha256(bytes));
}
const placement=(await readFile(root+'/'+placePath,'utf8')).match(/function calculateVariableLayoutShift\([\s\S]+?\n}\n/);
assert.ok(placement);
const {outputFiles:[out]}=await build({stdin:{contents:
  `import {shapeText,getAnchorAlignment} from './${root}/${shapePath}';
  import {CollisionFeature} from './${root}/${collisionPath}';
  import {Formatted} from '@maplibre/maplibre-gl-style-spec';
  import Point from '@mapbox/point-geometry';
  ${placement[0]}
  export {shapeText,Formatted,calculateVariableLayoutShift,CollisionFeature};`,resolveDir:process.cwd(),loader:'ts'},format:'esm',platform:'node',bundle:true,write:false});
const {shapeText,Formatted,calculateVariableLayoutShift,CollisionFeature}=await import('data:text/javascript;base64,'+Buffer.from(out.contents).toString('base64'));
const controls = ['ᠲᠠᠪᠠᠨ', 'ᠤᠯᠠᠭᠠᠨᠪᠠᠭᠠᠲᠤᠷ'];
const layouts = [w => w, w => 'Таван '+w, w => w+' Таван шар Улаанбаатар',
  w => 'Таван шар Улаанбаатар '+w, w => '北側\nТаван\n'+w, w => w+'\nТаван\n北側'];
const anchors = ['center','left','right','top','bottom','top-left','top-right','bottom-left','bottom-right'];
const isForm = id => id >= 0xf0000 && id < 0xf0db0;
const ink = s => s.positionedLines.flatMap(l => l.positionedGlyphs)
  .filter(g => g.metrics.width && g.metrics.height)
  .map(g => [g.x+(g.metrics.left-1)*g.scale,g.y-(g.metrics.top+1)*g.scale,
             g.x+(g.metrics.left+g.metrics.width-1)*g.scale,g.y+(g.metrics.height-g.metrics.top-1)*g.scale]);
const dims = b => [b[2]-b[0],b[3]-b[1]];
const union = (a,b) => [Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];
const moved = (b,[x,y]) => [b[0]+x,b[1]+y,b[2]+x,b[3]+y];
const contains = (a,b) => a.every((v,i) => i<2 ? v<=b[i]+1e-7 : v>=b[i]-1e-7);
function make(text, limit) {
  const framed=shapeForms(text), fonts={};
  for(const ch of framed){
    const id=ch.codePointAt(0), mongol=isForm(id);
    if(id===10)continue;
    fonts[id]={id,metrics:{advance:ch===' '?6:mongol?11:14,left:1,top:17,width:ch===' '?0:mongol?10:13,height:ch===' '?0:19}};
  }
  const s=shapeText(Formatted.fromString(framed),{fixture:fonts},{},{},'fixture',limit,26,'center','center',0,[0,0],1,false,24,24);
  verticalize(s,1,limit,26);
  const g=s.positionedLines.flatMap(l=>l.positionedGlyphs).find(f=>isForm(f.glyph));
  return {s,origin:[g.x,g.y],outlines:ink(s)};
}
function collision(shape,padding) {
  let actual;
  const buffer={length:0,emplaceBack(_ax,_ay,x1,y1,x2,y2){actual=[x1,y1,x2,y2];this.length++;}};
  new CollisionFeature(buffer,{x:100,y:100},0,0,0,shape,1,padding,false,0);
  assert.equal(buffer.length,1);
  return actual;
}
let cases=0, oldShifted=0, originOnlyShifted=0, referenceOnlyShifted=0, needsUnion=0, extraInkOutsideReference=0;
for(const word of controls) for(const limit of [90,260]) for(const padding of [[0,0,0,0],[4,7,3,9]]) {
  const pure=make(word,limit), pureCollision=collision(pure.s,padding);
  for(const text of layouts.map(f=>f(word)).slice(1)){
    const mixed=make(text,limit), combined=collision(mixed.s,padding);
    const correction=pure.origin.map((v,i)=>v-mixed.origin[i]);
    const corrected=moved(combined,correction);
    const relocatedInk=mixed.outlines.map(b=>moved(b,correction));
    const full=relocatedInk.reduce(union,corrected);
    assert.ok(contains(full,corrected));
    if(relocatedInk.some(b=>!contains(corrected,b))) needsUnion++;
    if(relocatedInk.some(b=>!contains(pureCollision,b))) extraInkOutsideReference++;
    for(const anchor of anchors) for(const offset of [[0,0],[8,-13]]) {
      const referenceShift=calculateVariableLayoutShift(anchor,...dims(pureCollision),offset,1);
      const mixedShift=calculateVariableLayoutShift(anchor,...dims(combined),offset,1);
      const final=(point,shift)=>[point[0]+shift.x,point[1]+shift.y];
      const expected=final(pure.origin,referenceShift);
      if(final(mixed.origin,mixedShift).some((v,i)=>v!==expected[i])) oldShifted++;
      if(final(pure.origin,mixedShift).some((v,i)=>v!==expected[i])) originOnlyShifted++;
      if(final(mixed.origin,referenceShift).some((v,i)=>v!==expected[i])) referenceOnlyShifted++;
      assert.deepEqual(final(mixed.origin.map((v,i)=>v+correction[i]),referenceShift),expected);
      const shift=[referenceShift.x,referenceShift.y];
      assert.ok(relocatedInk.every(b=>contains(moved(full,shift),moved(b,shift))));
      cases++;
    }
  }
}
assert.equal(cases,720);
assert.ok(oldShifted>0 && originOnlyShifted>0 && referenceOnlyShifted>0);
assert.ok(extraInkOutsideReference>0 && needsUnion>0);
console.log(JSON.stringify({renderer:target.sha256, nativeSources:production, cases, oldShifted, originOnlyShifted, referenceOnlyShifted, bothWithLostAnchor:0, layouts:40, layoutsNeedingInkUnion:needsUnion, layoutsWhereReferenceBoxMissesInk:extraInkOutsideReference},null,2));
