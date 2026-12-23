import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {atlasUnits, atlasSpan, atlasKey, atlasSections} from './clusters.mjs';
const root = resolve(process.env.ATLAS_PROJECT || '../..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const {restoreAtlas12} = await import(root + '/tests/fixtures/maplibre-historical.mjs');
const current = readFileSync(root + '/styles/vendor/maplibre-gl-5.24.0-atlas.14.js', 'utf8');
const source = restoreAtlas12(current).toString('utf8');
const expected='2c31b14c4accedfdc629ca6b0dd3cf0139cf8c6167cd6fec79beef27369a781c';
export function patch(input) {
    assert.equal(sha(input), expected, 'requires the exact Atlas .12 build');
    let code = input;
    function edit(before, after) {
        assert.equal(code.split(before).length, 2, 'missing or ambiguous: '+before);
        code = code.replace(before, () => after);
    }
    // Shared module: both dependency collection and layout see the same units.
    edit('class Vh{constructor(t="",e=[],n=[])', [atlasUnits,atlasSpan,atlasKey,atlasSections].join('\n')+'\nclass Vh{constructor(t="",e=[],n=[])');
    edit('for(const t of v.sections)if(t.image)f[t.image.name]', 'for(const t of atlasSections(v.sections))if(t.image)f[t.image.name]');
    edit('for(const s of t)if(e[s.codePointAt(0)]=!0,(n||r)&&i)', 'for(const s of atlasUnits(t))if(e[atlasKey(s)]=!0,(n||r)&&i)');
    // A selector with a different formatted scale must not increase line height.
    edit('n.addTextSection(r,e);return n}length()', `n.addTextSection(r,e);
        if(n.sections.length>1){
            const units=atlasUnits(n.text);
            if(Array.isArray(units)){
                let offset=0;
                for(const u of units){
                    if(atlasSpan(u)===2)n.sectionIndex[offset+1]=n.sectionIndex[offset];
                    offset+=atlasSpan(u);
                }
            }
        }
        return n}length()`);
    // Retain scalar offsets for substring, formatted sections and bidi code-unit conversion.
    const start = code.indexOf('determineLineBreaks(t,e,n,r,i){');
    const end = code.indexOf('const Lh=',start);
    assert.ok(start>0 && end-start<1100);
    edit(code.slice(start,end), code.slice(start,end)
        .replace('const c=this.text', 'const units=atlasUnits(this.text),c=units')
        .replaceAll('=this.text[Symbol.iterator]', '=units[Symbol.iterator]')
        .replace('Ph(m,e,n,r,t,i)','Ph(atlasKey(h.value),e,n,r,t,i)')
        .replace('Bh(u+1,','Bh(u+atlasSpan(h.value),')
        .replace('u++,h=c.next()', 'u+=atlasSpan(h.value),h=c.next()')
        .replace('of this.text)', 'of atlasUnits(this.text))')
        .replace('Ph(e.codePointAt(0),a,n,r,t,i),o++','Ph(atlasKey(e),a,n,r,t,i),o+=atlasSpan(e)'));
    // Orientation, Mongolian handling and script classification still use the base.
    edit('for(const s of o.text){const a=o.getSection(w)', 'for(const s of atlasUnits(o.text)){const a=o.getSection(w)');
    edit('let x;if("fontStack"in a){if(x=cp(a,d,y,b,e,n)', 'w+=atlasSpan(s);let x;if("fontStack"in a){if(x=cp(a,atlasKey(s),y,b,e,n)');
    edit('p+=S.advance*a.scale+u,w++;}', 'p+=S.advance*a.scale+u;}');
    // Alias identical nominal fallbacks within a stack, including a pair-only
    // tile. Never allocate a separate texture slot for an unsupported selector.
    // Numeric object keys are enumerated in ascending order (all fit uint32).
    edit('const g=e.bY(d.glyphDependencies,(e=>Object.keys(e).map(Number)))',
         'let hasIVS=false;const g=e.bY(d.glyphDependencies,(e=>{const ids=Object.keys(e).map(Number);if(ids[ids.length-1]>=0x110000)hasIVS=true;return ids}))');
    edit('k=new i(w),x=new e.cN(b,I)', 'k=hasIVS?('+pack.toString()+')(w,i):new i(w),x=new e.cN(b,I)');
    // A provisional result retains the underlying nominal id. Only installed
    // worker results can mark a tile. Late promises cannot own geometry.
    edit('glyphAtlasImage:k.image,imageAtlas:x', 'atlasMissing:hasIVS?('+missing.toString()+')(w):undefined,glyphAtlasImage:k.image,imageAtlas:x');
    edit('loadVectorData(e,i,o){if(!0!==', 'loadVectorData(e,i,o){if(!e?.etagUnmodified)this.atlasMissing=e?.atlasMissing;if(!0!==');
    // Resolve a key before any scalar cache lookup or remote range calculation.
    edit('_getAndCacheGlyphsPromise(e,i){return t._(', `_getAndCacheGlyphsPromise(e,i){
        if(i>=0x110000){
            const base=Math.floor((i-0x110000)/256);
            const selected=this.atlasSelect?.(e,i);
            if(selected)return Promise.resolve({stack:e,id:i,glyph:selected});
            return this._getAndCacheGlyphsPromise(e,base).then(row=>({...row,id:i}));
        }
        return t._(`);
    edit('_drawGlyph(e,i,o){const a=i===w', '_drawGlyph(e,i,o,unit){const a=i===w');
    edit('const s=e[r].draw(String.fromCodePoint(o)),n=', 'const s=e[r].draw(unit??String.fromCodePoint(o)),n=');
    return code;
}
function pack(map,Atlas) {
    const packed=Object.create(null), aliases=[];
    for (const stack in map) {
        const entries=packed[stack]=Object.create(null);
        for(const key in map[stack]) {
            const glyph=map[stack][key];
            if (+key>=0x110000 && glyph && glyph.id!==+key) {
                entries[glyph.id]=glyph;
                aliases.push([stack,key,glyph.id]);
            } else entries[key]=glyph;
        }
    }
    const atlas=new Atlas(aliases.length?packed:map);
    for(const [stack,key,id] of aliases)atlas.positions[stack][key]=atlas.positions[stack][id];
    return atlas;
}
function missing(map) {
    let rows;
    for (const stack in map) for (const id in map[stack])
        if (+id>=0x110000 && map[stack][id]?.id!==+id) (rows??=[]).push([stack,+id]);
    return rows;
}
const candidate=patch(source);
assert.throws(()=>patch(source+' '));
assert.throws(()=>patch(candidate));
mkdirSync('generated',{recursive:true});
assert.equal(sha(candidate),sha(current));
writeFileSync('generated/stock.js',source);
writeFileSync('generated/candidate.js',candidate);
console.log(JSON.stringify({input:sha(source),candidate:sha(candidate),bytes:Buffer.byteLength(candidate),guards:'changed input and reapplication rejected'}));
