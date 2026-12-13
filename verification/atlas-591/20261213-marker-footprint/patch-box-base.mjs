import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {atlasStationScriptFrame} from './station-anchor-boxes.mjs';
const [source,target,arm]=process.argv.slice(2);
let js=readFileSync(source,'utf8');
assert.equal(createHash('sha256').update(js).digest('hex'),'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
assert.ok(['basis-only','shape-only','full'].includes(arm));
const replace=(a,b)=>{
  assert.equal(js.split(a).length,2,a);
  js=js.replace(a,()=>b);
};
replace('function Oy(',atlasStationScriptFrame.toString()+'\nfunction Oy(');
// Compute each shape's canonical point frame before collision or vertex creation.
// Style semantics, not station name/city, scope the prototype.
const before='for(const r of $){const s=i.horizontal[r];if(!I){O=ba(s.text);const t=l.layout.get("text-rotate").evaluate(w,{},A);I=new Ey(u,n,c,h,p,s,f,d,y,t);}';
replace(before,'for(const r of $){const s=i.horizontal[r], angle=l.layout.get("text-rotate").evaluate(w,{},A), basis=!y&&!e.allowVerticalPlacement&&!angle&&l.metadata?.["atlas:group"]==="stations"&&l.layout.get("symbol-placement")==="point"&&!s.iconsInText?'+(arm!=='basis-only'?'atlasStationScriptFrame(s,m)':'atlasStationScriptFrame(structuredClone(s),m)')+':null;if(!I){O=ba(s.text);I=new Ey(u,n,c,h,p,s,f,d,y,angle);if(basis&&(I.boxEndIndex>I.boxStartIndex)) (e.atlasStationTextBasis??={})[I.boxStartIndex]=[basis[0]*f+d[1]+d[3],basis[1]*f+d[0]+d[2]];}');
// Independent basis in ordinary worker-serialized bucket metadata, not collision
// bounds or depth/signed storage. The real collision env remains untouched here.
if(arm!=='shape-only')replace('const d=t.x2-t.x1,m=t.y2-t.y1,f=e.textBoxScale',
  'const basis=t===G?a.atlasStationTextBasis?.[e.textBoxStartIndex]:null,d=basis?.[0]??(t.x2-t.x1),m=basis?.[1]??(t.y2-t.y1),f=e.textBoxScale');
writeFileSync(target,js);
