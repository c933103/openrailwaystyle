import sys
from pathlib import Path
src=Path(sys.argv[1]); out=Path(sys.argv[2]);out.mkdir(parents=True,exist_ok=True)
(out/'flat-mongolian-label.mjs').write_bytes((src/'flat-mongolian-label.mjs').read_bytes())
p=src/'flat-labels.mjs'
s=p.read_text()
a="export function drawFlatTextLabels("
helper=r'''// Fixture only. Try the original shaped label first. If it cannot fit, a
// breakable horizontal outer run may use adjacent rows without changing any
// character or switching the order of native and companion runs.
function breakOuterCompanion(context,text,font,maxWidth,trailing) {
  if(!(maxWidth>0))return null;
  const rows=text.split('\n');
  const i=trailing?rows.findLastIndex(row=>hasMongolian(row)):rows.findIndex(row=>hasMongolian(row));
  if(i<0)return null;
  const runs=flatMongolianRuns(rows[i],{nativeMarks:true});
  const leading=trailing?runs.at(-1):runs[0];
  if(!leading||leading.mongolian||!leading.text.trim())return null;
  context.font=font;
  if(context.measureText(leading.text.trim()).width<=maxWidth)return null;
  const {lines,widths}=flatMeasuredLines(context,leading.text.trim(),maxWidth);
  if(lines.length<2||widths.some(w=>w>maxWidth))return null;
  rows[i]=(trailing?[rows[i].slice(0,-leading.text.length),...lines]:[...lines,rows[i].slice(leading.text.length)]).join('\n');
  return rows.join('\n');
}

'''
assert a in s
s=s.replace(a,helper+a,1)
a='''        let textRects;
        for(const anchor of anchors){
'''
b='''        let textRects;
        const layouts=[{layout,ref:nativeReference,width,height}];
        if(!onLine&&nativeReference&&label.measuredFixtureRadius>0){
          const maxWidth=2*(Math.min(px,camera.width-px)-Math.max(margin,1));
          const font=context.font;
          for(const trailing of [false,true]){
            const modified=breakOuterCompanion(context,text,font,maxWidth,trailing);
            if(!modified)continue;
            const wrapped=flatMongolianLayout(context,modified,size,font,mongolianFont,label.maxWidth,{nativeMarks:true});
            const ref=wrapped?.pieces.find(piece=>piece.rotated)?.rect;
            if(ref)layouts.push({layout:wrapped,ref,width:wrapped.width,height:wrapped.height});
          }
        }
        placement: for(const row of layouts)for(const anchor of anchors){
          const {layout,ref:nativeReference,width,height}=row;
'''
assert s.count(a)==1
s=s.replace(a,b)
a='''          if(!icon&&label.feature)onSymbol(id,label,hits);
          break;'''
assert a in s
s=s.replace(a,a.replace('break;','break placement;'))
(out/p.name).write_text(s)
