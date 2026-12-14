from pathlib import Path
p=Path("styles/flat-labels.mjs")
s=p.read_text()
point='function flatMeasuredLines(context,text,maxWidth) {'
assert s.count(point)==1
s=s.replace(point,'''// Bounded diagnostic for horizontal measurements, not a production cache.
const widthPilot=new WeakMap();
function makeWidthPilot(context){
  const canvas=context.canvas, document=canvas.ownerDocument, fonts=document?.fonts;
  if(!fonts||fonts.status!=='loaded')return null;
  const settings=[context.direction, context.lang, context.textAlign,
    context.textBaseline, context.fontKerning, context.fontStretch, context.fontVariantCaps,
    context.letterSpacing, context.wordSpacing, context.textRendering, canvas.lang,
    document.documentElement?.lang];
  let state=widthPilot.get(context);
  if(!state){state={faceIds:new WeakMap(), nextId:1, signature:'', values:new Map()};widthPilot.set(context,state);}
  const faceKey=[...fonts].map(face=>{
    if(!state.faceIds.has(face))state.faceIds.set(face,state.nextId++);
    return state.faceIds.get(face)+':'+face.status;
  });
  const signature=JSON.stringify([settings,faceKey]);
  if(state.signature!==signature){state.signature=signature;state.values.clear();}
  return state.values;
}
function memoLines(context,text,maxWidth,memo){
  if(!memo||text.length>256)return flatMeasuredLines(context,text,maxWidth);
  const key=JSON.stringify([context.font,maxWidth,text]);
  const found=memo.get(key);
  if(found)return found;
  const next=flatMeasuredLines(context,text,maxWidth);
  if(memo.size>=4096)memo.clear();
  memo.set(key,next);
  return next;
}
function flatMeasuredLines(context,text,maxWidth) {''')
a="    context.textBaseline='middle';context.textAlign='left';"
b=a+"\n    const memo=makeWidthPilot(context);"
assert s.count(a)==1
s=s.replace(a,b)
a="flatMeasuredLines(context,text,label.angle===undefined?label.maxWidth*size:0);"
assert s.count(a)==1
s=s.replace(a,"memoLines(context,text,label.angle===undefined?label.maxWidth*size:0,memo);")
p.write_text(s)
