import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {atlasMongolianVerticalize} from '../../../styles/map-controls.mjs';
const [prior,output,mode='full']=process.argv.slice(2);
let js=readFileSync(prior,'utf8');
const digest=createHash('sha256').update(js).digest('hex');
assert.equal(digest,'238983b39055f97728c9cbcb7cd5728d111b6cbfd281a7c8f7ffcc2afc0bc950');
const change=(s,from,to)=>{
  assert.equal(s.split(from).length,2,from);
  return s.replace(from,()=>to);
};
const baseline=atlasMongolianVerticalize.toString();
let sh=change(baseline, '  const isGlue = code =>', `  // Native Mongolian hard punctuation and decimal digits belong to a
  // native span only if it contains real traditional text. Common digits
  // and soft hyphen are not promoted into such a span.
  const isScriptSymbol = code => (code>=0x1800&&code<=0x1809&&code!==0x1806)||(code>=0x1810&&code<=0x1819);
  const isInk = code => isForm(code) || isScriptSymbol(code);
  const isGlue = code =>`);
sh=change(sh, '  let i = 0;', '  const spans = shaping.atlasMongolianSpans = [];\n  let i = 0;');
sh=change(sh,'if (!isForm(glyphs[i].glyph) && !isGlue(glyphs[i].glyph))','if (!isInk(glyphs[i].glyph) && !isGlue(glyphs[i].glyph))');
sh=change(sh,'let end = i, first = -1, last = -1;', 'let end = i, first = -1, last = -1, letters = 0;');
sh=change(sh,'while (end < glyphs.length && (isForm(glyphs[end].glyph) || isGlue(glyphs[end].glyph)))',
  'while (end < glyphs.length && (isInk(glyphs[end].glyph) || isGlue(glyphs[end].glyph)))');
sh=change(sh,'if (isForm(glyphs[end].glyph)) { if (first < 0) first = end; last = end; }',
  'if (isForm(glyphs[end].glyph)) letters++;\n      if (isInk(glyphs[end].glyph)) { if (first < 0) first = end; last = end; }');
sh=change(sh,'if (first >= 0) {','if (letters > 0) {\n      spans.push([first,last]);');
sh=sh.replaceAll('isForm(glyph.glyph)','isInk(glyph.glyph)').replaceAll('isForm(glyphs[at].glyph)','isInk(glyphs[at].glyph)');
js=change(js,baseline,sh);
const before=`  const isForm = code => (code >= 0xf0000 && code < 0xf02ac) || (code >= 0xf0300 && code < 0xf0db0);
  const isGlue = code => [0x20,0x180e,0x202f,0x200c,0x200d,0x180a].includes(code);
  const gs=shaping.positionedLines.flatMap(line=>line.positionedGlyphs);
  const start=gs.findIndex(g=>isForm(g.glyph)), end=gs.findLastIndex(g=>isForm(g.glyph));
  if(start<0||gs.slice(start,end+1).some(g=>!isForm(g.glyph)&&!isGlue(g.glyph))||
      gs.some(g=>g.imageName||g.vertical)) return null;`;
const after=`  const gs=shaping.positionedLines.flatMap(line=>line.positionedGlyphs);
  if(shaping.atlasMongolianSpans?.length!==1||gs.some(g=>g.imageName||g.vertical)) return null;
  const [start,end]=shaping.atlasMongolianSpans[0];`;
assert.ok(['layout-only','full'].includes(mode));
if(mode==='full')js=change(js,before,after);
writeFileSync(output,js);
