from pathlib import Path
def edit(name, rules):
 p=Path(name); s=p.read_text()
 for a,b in rules:
  assert s.count(a)==1, (name,a)
  s=s.replace(a,b)
 p.write_text(s)
edit("flat-vector.mjs",[
 ("      const prior = layers.get(name);","""      const diag=frame!==undefined&&globalThis.cacheDiag;
      const stats=diag ? (diag[name]??={hit:0,miss:0,oversize:0,protected:0,kept:0,peakUnits:0}) : null;
      const prior = layers.get(name);"""),
 ("      if (prior) {","      if (prior) {\n        if(stats)stats.hit++;"),
 ("      const features = decode();","      if(stats)stats.miss++;\n      const features = decode();"),
 ("        if (units > maxUnits) return features;","        if (units > maxUnits) {if(stats)stats.oversize++;return features;}"),
 ("        if(currentUnits+previousUnits+units>maxUnits)return features;","        if(currentUnits+previousUnits+units>maxUnits){if(stats)stats.protected++;return features;}"),
 ("      used += units;","      used += units;\n      if(stats){stats.kept++;stats.peakUnits=Math.max(stats.peakUnits,used);}")])
edit("flat-source-loader.mjs",[("const decodedLayers = createFlatVectorLayerCache();","const decodedLayers = createFlatVectorLayerCache(new URLSearchParams(location.search).has('big')?262144:65536);")])
for n in ("frame-stock.mjs","frame-next.mjs"):
 edit(n,[("    const detail=new URLSearchParams", "    const cacheDiag={}; globalThis.cacheDiag=cacheDiag;\n    const detail=new URLSearchParams"),("stage,coarse,cpuMs:","stage,coarse,cacheDiag,cpuMs:")])
edit("check.mjs",[("stage:v.stage,coarse:v.coarse,intervalMs","stage:v.stage,coarse:v.coarse,cache:v.cacheDiag,intervalMs")])
edit("run.cjs",[("[[900,640,1],[390,660,2]]","[[390,660,2]]"),
(" (process.env.REVERSE==='1'?['next','stock']:['stock','next'])"," ['stock']"),
("path==='/'||path==='/?coarse'","path==='/?coarse'||path==='/?coarse&big'"),
("origin+(process.env.COARSE==='1'?'/?coarse':'')","origin+(process.env.BIG==='1'?'/?coarse&big':'/?coarse')")])
