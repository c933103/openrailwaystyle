from pathlib import Path
p=Path('styles/flat-labels.mjs')
s=p.read_text()
a="import {featureFilter,latest,normalizePropertyExpression}"
b="import {featureFilter,isExpression,isFunction,latest,normalizePropertyExpression}"
assert s.count(a)==1
s=s.replace(a,b)
a="""  const expressions=Object.entries(properties).map(([key,[section,name]])=>{
    const spec=latest[section+'_symbol'][name];
    return [key,normalizePropertyExpression(layer[section]?.[name]??spec.default,spec)];
  });"""
b="""  const literalValues={}, expressions=[];
  for(const [key,[section,name]] of Object.entries(properties)){
    const spec=latest[section+'_symbol'][name];
    const raw=layer[section]?.[name]??spec.default;
    const expression=normalizePropertyExpression(raw,spec);
    if(!isExpression(raw)&&!isFunction(raw))literalValues[key]=expression.evaluate({});
    else expressions.push([key,expression]);
  }"""
assert s.count(a)==1
s=s.replace(a,b)
a="      const values=Object.fromEntries(expressions.map(([k,e])=>[k,e.evaluate(global,feature,state,canonical)]));"
b="""      const values={...literalValues};
      for(const [k,e] of expressions)values[k]=e.evaluate(global,feature,state,canonical);"""
assert s.count(a)==1
p.write_text(s.replace(a,b))
