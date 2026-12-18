from pathlib import Path
import os
source=Path('source-app.mjs').read_text()
def part(a,b):
  assert source.count(a)==1 and source.count(b)==1
  return source.split(a,1)[1].split(b,1)[0]
def extract(a,b): return a+part(a,b)
prefix="""import {CJK_FONTS, familyNames, probeSets, chooseCjkFont} from '/unused.mjs';\n"""
prefix="""import {CJK_FONTS, familyNames, PROBE_SETS, PROBE_FAMILY, PROBE_FONT, chooseCjkFont} from '/cjk-font.mjs';
import {RARE_HAN_FAMILY, rareHanBlocks} from '/rare-han.mjs';
const settings={language: new URLSearchParams(location.search).get('language')||'ja'};
const useFlat=true, ready=false, map=null;
const events=[];
const rareHanFonts={ensure:blocks=>{events.push(['rare-request', [...blocks]])}};
const updateDetailGlyphs=()=>{};
const reloadLanguage=()=>{};
let refreshFlatLabels=()=>{events.push(['invalidate',performance.now()])};
"""
blocks=[
  extract('function cjkScript(lang) {','// Frequency periods that'),
  extract('const withRareHan =','// Named fonts are missing'),
  extract('    const getCjkFont=text=>{','    // The committed catalogue'),
]
Path('font-boot.mjs').write_text(prefix+'\n'.join(blocks)+"""
globalThis.atlasFonts={getCjkFont, wire:f=>{refreshFlatLabels=()=>{events.push(['invalidate',performance.now()]);f()}},
 get state(){return {events,script:cjkScript(settings.language),choice:cjkChoices.get(cjkScript(settings.language)),loaded:[...loadedCjkFonts],failures:[...cjkFontFailures.keys()],faces:[...document.fonts].map(f=>[f.family,f.status])}}};
""")
cjk=Path('source-cjk-font.mjs').read_text()
Path('cjk-font.mjs').write_text(cjk)
Path('rare-han.mjs').write_text(Path('source-rare-han.mjs').read_text())
old=Path(os.environ.get('ATLAS_TRACE_JS','check-0040-trace.js')).read_text()
needle='      requestedView: { zoom: 13.1, center, bearing: 0 },'
assert old.count(needle)==1
old=old.replace(needle,'      getCjkFont: new URLSearchParams(location.search).has("production")? globalThis.atlasFonts.getCjkFont: undefined,\n'+needle)
needle='    const results = [];\n    const inspect ='
assert old.count(needle)==1
old=old.replace(needle,'    globalThis.atlasFonts.wire(renderer.invalidateLabels);\n'+needle)
old=old.replace("      style: style_default,", """      style: new URLSearchParams(location.search).has("korean")
        ? {...style_default,layers:style_default.layers.map(layer=>layer.type==="symbol"&&layer.layout?.["text-field"]
         ? {...layer,layout:{...layer.layout,"text-field":["match",["to-string",layer.layout["text-field"]],"原宿","하라주쿠","明治神宮前","메이지진구마에",layer.layout["text-field"]]}}
         :layer)}
        :style_default,""")

needle='count:frames.length,center:target2.dataset.flatCenter'
assert old.count(needle)==1
old=old.replace(needle,'count:frames.length,fonts:structuredClone(globalThis.atlasFonts.state),center:target2.dataset.flatCenter')
needle='        motion.first=out;break;'
assert old.count(needle)==1
old=old.replace(needle,'''        if(new URLSearchParams(location.search).has("hold")){
          out.push(await snap("before release"));
          await fetch("/release");
          let n=0;
          while(n++<100 && !globalThis.atlasFonts.state.loaded.length && !globalThis.atlasFonts.state.failures.length)await raf();
          await raf();await raf();
          out.push(await snap("after release no motion"));
          renderer.moveTo({center:d,zoom});await raf();
          renderer.moveTo({center:here,zoom});await raf();await raf();
          out.push(await snap("late pan return"));
        }
'''+'''        if(new URLSearchParams(location.search).has("probe")){
          out.push(await snap("before probe release"));
          globalThis.releaseProbe();
          for(let i=0;i<90&&!globalThis.atlasFonts.state.choice;i++)await raf();
          for(let i=0;i<5;i++)await raf();
          out.push(await snap("after probe no motion"));
        }
'''+needle)
Path('check.js').write_text(old)
