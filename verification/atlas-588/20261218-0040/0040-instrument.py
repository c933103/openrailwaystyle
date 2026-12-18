from pathlib import Path
s=Path('check-first-diff.js').read_text()
s=s.replace('let h=2166136261,n=0,by={},rows=[],base;', '''let h=2166136261,n=0,by={},rows=[],base,measure=[],layout=[];
 const nativeMeasure=p.measureText;
 const tracked=c=>c.canvas.parentElement?.id==='map';
 globalThis.atlasLayout=(c,r)=>{if(tracked(c))layout.push(r);};
 p.measureText=function(t){const m=nativeMeasure.apply(this,arguments);if(tracked(this)){measure.push({t:String(t),f:this.font,w:m.width,box:[m.actualBoundingBoxLeft,m.actualBoundingBoxRight,m.actualBoundingBoxAscent,m.actualBoundingBoxDescent]});}return m;};
 globalThis.atlasInput=()=>({measure,layout,font:{status:document.fonts.status,size:document.fonts.size}});''')
s=s.replace("n=0;by={};rows=[];}","n=0;by={};rows=[];measure=[];layout=[];}")
anchor='''            drawn.push({ label, lines, widths, width: width2, x, y, lineHeight, font: context.font, layout: actualLayout });'''
assert s.count(anchor)==2
s=s.replace(anchor,'''             globalThis.atlasLayout(context,{id,text,px,py,x,y,sideX,sideY,radial,size,anchor,width:width2,widths,font:context.font});
'''+anchor)
s=s.replace('frame:frames.at(-1),calls:globalThis.cHash(),count:', 'frame:frames.at(-1),calls:globalThis.cHash(),input:globalThis.atlasInput(),count:')
s=s.replace('const out=[await snap("initial")]; await raf();', 'const out=[await snap("initial")]; await raf();')
Path('check-0040-trace.js').write_text(s)
needle='      requestedView: { zoom: 13.1, center, bearing: 0 },'
assert s.count(needle)==1
for variant, pattern, stack in [
    ('named', r'\p{Script=Han}', '"Noto Sans CJK JP", sans-serif'),
    ('initial-ja', r'[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]', '"Noto Sans JP","Noto Sans CJK JP","Source Han Sans JP","Hiragino Kaku Gothic ProN","Hiragino Sans","Yu Gothic","Meiryo","Atlas Rare Han",sans-serif'),
]:
    addition=f"      getCjkFont: (text) => /{pattern}/u.test(text) ? '{stack}' : null,\n"
    Path(f'check-0040-{variant}.js').write_text(s.replace(needle,addition+needle))
