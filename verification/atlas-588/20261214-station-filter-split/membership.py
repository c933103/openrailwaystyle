"""Bounded diagnostic: memoize only the boolean output of vetted filters."""
from pathlib import Path
p=Path("styles/flat-labels.mjs"); s=p.read_text()
at="export function compileFlatTextLabel(layer) {"
assert s.count(at)==1
s=s.replace(at,"""// Experiment: verify a finite, feature-property-plus-zoom filter grammar.
function filterPropertyInputs(expr){
  const keys=new Set();
  const primitive=value=>value===null||['string','boolean','number'].includes(typeof value);
  function visit(a){
    if(!Array.isArray(a))return primitive(a);
    if(a[0]==='get'){if(a.length!==2||typeof a[1]!=='string')return false;keys.add(a[1]);return true;}
    if(a[0]==='zoom')return a.length===1;
    if(a[0]==='literal')return a.length===2&&primitive(a[1]);
    if(a[0]==='match'){
      if(a.length<5||a.length%2!==1||!visit(a[1])||!visit(a.at(-1)))return false;
      for(let i=2;i<a.length-1;i+=2)
        if(!(Array.isArray(a[i])?a[i].every(primitive):primitive(a[i]))||!visit(a[i+1]))return false;
      return true;
    }
    if(['==','!=','<','>','<=','>='].includes(a[0]) &&
        (a.length!==3||!Array.isArray(a[1])&&!Array.isArray(a[2])))return false;
    return ['all','any','==','!=','<','>','<=','>=','coalesce','case','!'].includes(a[0])
      && a.slice(1).every(visit);
  }
  return Array.isArray(expr)&&visit(expr)&&keys.size<=8?[...keys]:null;
}
function boundedMembership(filter,fields){
  if(!fields)return filter;
  let zoom;
  const memo=new Map();
  return (global,feature,canonical)=>{
    if(global.zoom!==zoom){memo.clear();zoom=global.zoom;}
    const tuple=[];
    for(const field of fields){
      const v=feature.properties[field]??null;
      if(!(v===null||typeof v==='boolean'||Number.isFinite(v)||typeof v==='string'&&v.length<=64))
        return filter(global,feature,canonical);
      tuple.push(v);
    }
    const key=JSON.stringify(tuple);
    if(memo.has(key))return memo.get(key);
    const result=filter(global,feature,canonical);
    if(memo.size<96)memo.set(key,result);
    return result;
  };
}
"""+at)
a="  const usesLegacyTokens=typeof layer.layout['text-field']==='string';"
assert s.count(a)==1
s=s.replace(a,"""  const matches=boundedMembership(filter,placement==='point'&&providerStation(layer.id)
    ?filterPropertyInputs(layer.filter):null);
"""+a)
a="""      if((placement==='point'?feature.type!==1:feature.type!==2&&feature.type!==3)||!filter(filterGlobal,feature,canonical)) return null;"""
assert s.count(a)==1
p.write_text(s.replace(a,a.replace("!filter(","!matches(")))
