from pathlib import Path
p=Path('styles/flat-labels.mjs')
s=p.read_text()
point="  const iconExpressions=iconName?Object.entries({"
assert s.count(point)==1
s=s.replace(point,"""  // Measurement arm: resolve only style-spec constants at compile time.
  // Allocate one fresh paint object per resolve, with no feature memoization.
  const hoist=placement==='point'&&!badgeImage&&!iconName;
  const fixed=hoist?Object.fromEntries(expressions.filter(([,e])=>e.kind==='constant')
    .map(([k,e])=>[k,e.evaluate({zoom:0})])):null;
  const variable=hoist?expressions.filter(([,e])=>e.kind!=='constant'):null;
"""+point)
old="      const values=Object.fromEntries(expressions.map(([k,e])=>[k,e.evaluate(global,feature,state,canonical)]));"
assert s.count(old)==1
s=s.replace(old,"""      const values=fixed?{...fixed}:Object.fromEntries(expressions.map(([k,e])=>[k,e.evaluate(global,feature,state,canonical)]));
      if(variable)for(const [k,e] of variable)values[k]=e.evaluate(global,feature,state,canonical);""")
p.write_text(s)
