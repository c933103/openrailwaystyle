import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {patchStationComposition} from './native-station-compose.mjs';

const stock = await readFile(process.argv[2], 'utf8');
assert.equal(createHash('sha256').update(stock).digest('hex'),
  '270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038');
const scoped = patchStationComposition(stock);
const expose = 't.ae=Co,t.af=kp';
assert.equal(scoped.split(expose).length, 2);
const src = scoped.replace(expose, () =>
  'globalThis.stationProbe={Formatted:ze,shape:sp,forms:atlasMongolianShapeText,compose:atlasComposeNativeStation};'+expose);
const context = vm.createContext({URL, Blob, AbortSignal, AbortController, DOMException,
  TextDecoder, TextEncoder, ImageData:class ImageData{}, setTimeout, clearTimeout});
vm.runInContext(src, context, {filename:'atlas.7.stations.local.js'});
const result = JSON.parse(vm.runInContext(`(() => {
 const {Formatted,shape,forms,compose}=stationProbe;
 const station={id:'station-test-names'}, other={id:'city-names'};
 const isForm=x=>x>=0xf0000&&x<0xf0db0;
 const glyphs=shape=>shape.positionedLines.flatMap(x=>x.positionedGlyphs);
 const mg=s=>glyphs(s).filter(g=>isForm(g.glyph)).map(g=>[g.glyph,g.x,g.y,g.sectionIndex]);
 const media=[];
 let originalMoved=0, newMoved=0, protectedSections=0, checks=0, centersChanged=0;
 for(const word of ['ᠲᠠᠪᠠᠨ','ᠤᠯᠠᠭᠠᠨᠪᠠᠭᠠᠲᠤᠷ'])for(const fontScale of [1,1.2])
   for(const max of [72,168,300])for(const justify of ['left','center','right']){
     const native=forms(word);
     const variants=[['',''],['Таван ',''],['',' Улаанбаатар'],['北側\\nТаван шар\\n',''],['Таван шар ',' Хойд']];
     for(const [p,s] of variants){
       const text=new Formatted([]);
       for(const [token,textColor] of [[p,'purple'],[native,'green'],[s,'purple']]){
         const sec=Formatted.fromString(token).sections[0];
         sec.textColor=textColor; sec.scale=textColor==='green'?fontScale:1;
         if(token)text.sections.push(sec);
       }
       const font={};
       for(const ch of text.toString()){
         const id=ch.codePointAt(0), style=isForm(id);
         if(id===10) continue;
         font[id]={id,metrics:{advance:ch===' '?6:style?11:14,left:1,top:17,width:ch===' '?0:style?10:13,height:ch===' '?0:19}};
       }
       const params=[{fixture:font},{},{},'fixture',max,26,'center',justify,0,[0,0],1,false,24,24];
       const base=new Formatted([text.sections.find(x=>x.text===native)]);
       const pure=shape(base,...params), normalized=compose(station,base,shape,...params), old=shape(text,...params), fixed=compose(station,text,shape,...params), nonStation=compose(other,text,shape,...params);
       const ref=s=>JSON.stringify(mg(s).map(g=>g.slice(0,3)));
       if(ref(old)!==ref(pure))originalMoved++;
       if(ref(fixed)!==ref(normalized))newMoved++;
       const extrema=s=>{
         const list=glyphs(s).filter(g=>isForm(g.glyph)&&g.metrics.width>0);
         return [(Math.min(...list.map(g=>g.x+g.metrics.left*g.scale))+Math.max(...list.map(g=>g.x+(g.metrics.left+g.metrics.width)*g.scale)))/2,list.length];
       };
       if(Math.abs(extrema(pure)[0])>1e-7)centersChanged++;
       if(Math.abs(extrema(fixed)[0])>1e-7||extrema(fixed)[1]!==extrema(pure)[1])throw Error('wrong visual center or lost a glyph');
       if(ref(nonStation)!==ref(old)||!!nonStation.atlasStationReference)throw Error('unchanged non-station control');
       if(fixed.text!==text.toString())throw Error('changed worker text key');
       if(p||s){
         const expected=normalized.atlasStationReference;
         if(JSON.stringify(fixed.atlasStationReference)!==JSON.stringify(expected))throw Error('wrong independent reference frame');
         const traditional=glyphs(fixed).filter(g=>isForm(g.glyph));
         const ordinary=glyphs(fixed).filter(g=>!isForm(g.glyph)&&g.metrics.width>0);
         if(!ordinary.length||ordinary.some(g=>text.sections[g.sectionIndex]?.textColor!=='purple')||traditional.some(g=>text.sections[g.sectionIndex]?.textColor!=='green'))
           throw Error('formatted sections lost');
         const ext=g=>[g.x+(g.metrics.left-1)*g.scale,g.y-(g.metrics.top+1)*g.scale,g.x+(g.metrics.left+g.metrics.width-1)*g.scale,g.y+(g.metrics.height-g.metrics.top-1)*g.scale];
         const left=Math.min(...ordinary.map(g=>ext(g)[0])),right=Math.max(...traditional.map(g=>ext(g)[2]));
         if(left<=right)throw Error('overlapping glyphs');
         for(const g of [...traditional,...ordinary]) {
           const e=ext(g);
           if(e[0]<fixed.left-1e-7||e[1]<fixed.top-1e-7||e[2]>fixed.right+1e-7||e[3]>fixed.bottom+1e-7)
             throw Error('collision footprint loses glyph ink');
         }
         protectedSections++;
       }
       checks++;
     }
   }
 return JSON.stringify({checks,oldMoved:originalMoved,newMoved,protectedSections,centersChanged});
})()`,context));
assert.equal(result.checks,180);
assert.ok(result.oldMoved>0);
assert.equal(result.newMoved,0);
assert.ok(result.centersChanged>0);
assert.equal(result.protectedSections,144);
console.log(JSON.stringify(result,null,2));
