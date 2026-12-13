import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const [source,target]=process.argv.slice(2);
let js=readFileSync(source,'utf8');
assert.equal(createHash('sha256').update(js).digest('hex'),'98d7b12d97fbb597467e4f27c74bbcb69909ff3f1c51760953311eb083adf698');
const replace=(a,b)=>{assert.equal(js.split(a).length,2,a);js=js.replace(a,()=>b);};
replace('basis[1]*f+d[0]+d[2]]','basis[1]*f+d[0]+d[2],[Number(l.metadata?.["atlas:fixture-marker-outer-radius"]??0),basis[2].map(b=>b.map(a=>a*f))]]');
// Geometry for the synthetic, flat, viewport-aligned, same-point fixture only.
// Border box includes glyph shaping/halo allowance. The marker is not inserted
// globally into the collision grid; it constrains this placement candidate.
replace('u,d,_,p,m,f,g,v,x,b){var','u,d,_,p,m,f,g,v,x,b,k){var');
replace('&&I.placeable){let e;', '&&I.placeable){if(k?.[0]>0&&!n&&!s){const J=this.collisionIndex.projectAndGetPerspectiveRatio(i.anchorPointX,i.anchorPointY,h,x,b),ratio=l*J.perspectiveRatio;for(const [gx,gy,hx,hy] of k[1]){const dx=Math.max((gx+M.x)*ratio,-(hx+M.x)*ratio,0),dy=Math.max((gy+M.y)*ratio,-(hy+M.y)*ratio,0);if(dx*dx+dy*dy<k[0]*k[0])return null;}}let e;');
replace('I,l,p,C,e,a,r,s,n,v,E);if(c', 'I,l,p,C,e,a,r,s,n,v,E,void 0,basis?.[2]);if(c');
writeFileSync(target,js);
