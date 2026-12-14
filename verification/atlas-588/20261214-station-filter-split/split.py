"""Patch exact draft source into a diagnostic build. No return values change."""
from pathlib import Path
p=Path("styles/flat-labels.mjs"); s=p.read_text()
def replace(a,b):
    global s
    assert s.count(a)==1, a
    s=s.replace(a,b)
replace("""      if((placement==='point'?feature.type!==1:feature.type!==2&&feature.type!==3)||!filter(filterGlobal,feature,canonical)) return null;
      const values=Object.fromEntries(expressions.map(([k,e])=>[k,e.evaluate(global,feature,state,canonical)]));""",
"""      const stat=globalThis.atlasSplit?.enabled?globalThis.atlasSplit:null;
      const start=stat?performance.now():0;
      const admitted=!(placement==='point'?feature.type!==1:feature.type!==2&&feature.type!==3)&&filter(filterGlobal,feature,canonical);
      const endFilter=stat?performance.now():0;
      if(stat){stat.filterMs+=endFilter-start;stat.filters++;if(!admitted)stat.filterRejected++;}
      if(!admitted)return null;
      const values=Object.fromEntries(expressions.map(([k,e])=>[k,e.evaluate(global,feature,state,canonical)]));
      if(stat){stat.expressionMs+=performance.now()-endFilter;stat.expressions++;}""")
replace("""  const [a,b,c,d,tx,ty]=camera.tileTransform(tile);
  const {x,y,z}=tile,canonical={x,y,z};""","""  const stat=globalThis.atlasSplit?.enabled?globalThis.atlasSplit:null;
  const batch=stat?performance.now():0;
  const [a,b,c,d,tx,ty]=camera.tileTransform(tile);
  const {x,y,z}=tile,canonical={x,y,z};""")
replace("""    if(feature.type!==1)continue;
    let label;
    for(const path of paths) for(const p of path){
      const u=p.x/extent,v=p.y/extent;""","""    if(feature.type!==1)continue;
    if(stat)stat.pointFeatureScans++;
    let label;
    for(const path of paths) for(const p of path){
      if(stat)stat.pointScans++;
      const u=p.x/extent,v=p.y/extent;""")
replace("""      if(label===undefined)label=compiled.resolve(global,feature,canonical,featureState(id)??{},filterGlobal);
      if(label)candidates.push""","""      if(label===undefined){
        if(stat)stat.pointResolve++;
        label=compiled.resolve(global,feature,canonical,featureState(id)??{},filterGlobal);
      }
      if(label)candidates.push""")
replace("""  return candidates;
}""","""  if(stat){stat.batchMs+=performance.now()-batch;stat.batches++;stat.emitted+=candidates.length;}
  return candidates;
}""")
p.write_text(s)
