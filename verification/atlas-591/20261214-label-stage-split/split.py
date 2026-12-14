from pathlib import Path
p=Path('styles/flat-labels.mjs')
s=p.read_text()
def one(a,b):
 global s
 assert s.count(a)==1,a
 s=s.replace(a,b)
one('  const acceptedStationAnchors=new Map();','''  const trace=globalThis.atlasFrameTrace?.active;
  const t=trace?{select:0, nativeMeasure:0, measures:0, collision:0, collisionCalls:0, emit:0, fillCalls:0, strokeCalls:0, sort:0}:null;
  const now=()=>t?performance.now():0;
  let stamp=now();
  const acceptedStationAnchors=new Map();''')
one('  const collides=rect=>visit(rect,key=>(buckets.get(key)??[]).some(o=>\n    rect.left<o.right&&rect.right>o.left&&rect.top<o.bottom&&rect.bottom>o.top));','''  const collides=rect=>{
    const start=now();
    const result=visit(rect,key=>(buckets.get(key)??[]).some(o=>
      rect.left<o.right&&rect.right>o.left&&rect.top<o.bottom&&rect.bottom>o.top));
    if(t){t.collision+=now()-start;t.collisionCalls++;}
    return result;
  };''')
one('  const add=rect=>visit(rect,key=>{\n    if(!buckets.has(key))buckets.set(key,[]);\n    buckets.get(key).push(rect);\n  });','''  const add=rect=>{
    const start=now();
    visit(rect,key=>{
      if(!buckets.has(key))buckets.set(key,[]);
      buckets.get(key).push(rect);
    });
    if(t){t.collision+=now()-start;t.collisionCalls++;}
  };''')
one('  context.save();\n  try {\n    const alpha=context.globalAlpha;', '''  const original=context.measureText, fill=context.fillText, stroke=context.strokeText;
  const metrics=t?new Map():null;
  let seen=0, calls=0;
  if(t){
    context.measureText=function(text){
      calls++;
      const font=context.font;
      let texts=metrics.get(font);
      if(!texts){texts=new Set();metrics.set(font,texts);}
      if(!texts.has(text)){texts.add(text);seen++;}
      const start=now();const result=original.call(this,text);
      t.nativeMeasure+=now()-start;t.measures++;
      return result;
    };
    context.fillText=function(...args){t.fillCalls++;return fill.apply(this,args);};
    context.strokeText=function(...args){t.strokeCalls++;return stroke.apply(this,args);};
  }
  context.save();
  try {
    const alpha=context.globalAlpha;''')
one('      for(const label of candidates.sort((a,b)=>(a.sort??0)-(b.sort??0))){','''      const beforeSort=now();
      candidates.sort((a,b)=>(a.sort??0)-(b.sort??0));
      if(t)t.sort+=now()-beforeSort;
      for(const label of candidates){''')
one('    for(const {label,lines,widths,width,x,y,lineHeight,font,layout,icon,iconRect,iconWidth,iconHeight,crossing,arrow,badgeRect} of drawn.reverse()){','''    if(t){t.select=now()-stamp;stamp=now();}
    for(const {label,lines,widths,width,x,y,lineHeight,font,layout,icon,iconRect,iconWidth,iconHeight,crossing,arrow,badgeRect} of drawn.reverse()){''')
one('  } finally {context.restore();}\n  return counts;', '''  } finally {
    context.restore();
    if(t){
      delete context.measureText;delete context.fillText;delete context.strokeText;
      t.emit=now()-stamp;t.distinctMeasureInputs=seen;t.measureInputs=calls;trace.text=t;
    }
  }
  return counts;''')
p.write_text(s)
