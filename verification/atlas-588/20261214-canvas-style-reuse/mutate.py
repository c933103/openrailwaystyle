from pathlib import Path
p=Path('styles/flat-labels.mjs')
s=p.read_text()
i=s.index('  return {\n    sourceLayer:layer[\'source-layer\'],placement,\n    resolve(')
s=s[:i]+s[i:].replace('  return {\n', '  const compiled={\n', 1)
end='''  };
}

export function flatLabelCandidates'''
assert s.count(end)==1
s=s.replace(end,'''  };
  // Diagnostic only: reuse normal point-label style results for immutable
  // decoded features, never projected candidates or screen layout.
  if(placement==='point'&&!badgeImage&&!iconName&&
      expressions.every(([,expr])=>expr.kind==='constant'||expr.isStateDependent===false)){
    const memo=new WeakMap();
    compiled.resolveDecoded=(global,feature,canonical,state,filterGlobal)=>{
      const zoom=global.zoom, filterZoom=filterGlobal.zoom;
      const {x,y,z}=canonical;
      const previous=memo.get(feature);
      if(previous&&previous.zoom===zoom&&previous.filterZoom===filterZoom&&
        previous.x===x&&previous.y===y&&previous.z===z)return previous.label;
      const label=compiled.resolve(global,feature,canonical,state,filterGlobal);
      memo.set(feature,{zoom,filterZoom,x,y,z,label});
      return label;
    };
  }
  return compiled;
}

export function flatLabelCandidates''')
s=s.replace('filterGlobal=global) {\n  const [a,b,c,d,tx,ty]', 'filterGlobal=global,fromDecodedPainter=false) {\n  const resolvePoint=fromDecodedPainter&&compiled.resolveDecoded||compiled.resolve;\n  const [a,b,c,d,tx,ty]')
s=s.replace('if(label===undefined)label=compiled.resolve(', 'if(label===undefined)label=resolvePoint(')
p.write_text(s)
p=Path('styles/flat-frame.mjs')
s=p.read_text().replace('featureId=>featureState(source,name,featureId),filterGlobal)) candidates.push(candidate);','featureId=>featureState(source,name,featureId),filterGlobal,true)) candidates.push(candidate);')
assert 'filterGlobal,true))' in s
p.write_text(s)
