from pathlib import Path
P=Path("flat-style.mjs")
s=P.read_text()
a="    resolve(global, feature, state = {}, canonical, filterGlobal=global) {\n      if (!filter(filterGlobal,feature,canonical)) return null;\n      const paint"
b="    resolve(global, feature, state = {}, canonical, filterGlobal=global) {\n      if (!filter(filterGlobal,feature,canonical)) return null;\n      return this.resolveKnownIncluded(global,feature,state,canonical);\n    },\n    resolveKnownIncluded(global, feature, state, canonical) {\n      const paint"
assert s.count(a)==1
P.write_text(s.replace(a,b))
for P in map(Path,("frame-stock.mjs","frame-next.mjs")):
 s=P.read_text()
 anchor="    const probeFrameStart=performance.now(), stage="
 assert s.count(anchor)==1
 s=s.replace(anchor,"    const detail=new URLSearchParams(location.search).has('coarse');\n    const coarse={lookup:0,sort:0,membership:0,style:0,submit:0,input:0,admitted:0,tiles:0};\n"+anchor)
 a="              const name = geometry.sourceLayer,features=decodedLayer(vector,name); counts.geometry+=features.length;\n              drawFlatVectorTile"
 b="""              const observeRail=detail&&type==='line';
              const name=geometry.sourceLayer;
              const begin=observeRail?performance.now():0;
              const features=decodedLayer(vector,name);
              counts.geometry+=features.length;
              if(observeRail){
                let start=performance.now();
                coarse.lookup+=start-begin;
                const orderedFeatures=flatGeometryOrder(geometry,features,global,canonical);
                let finish=performance.now();
                coarse.sort+=finish-start;
                coarse.input+=orderedFeatures.length;
                const included=[];
                start=performance.now();
                for(const feature of orderedFeatures){
                  if(allowFeature&&!allowFeature(id,feature,tile))continue;
                  const state=featureState(source,name,feature.id)??{};
                  if(geometry.includes(filterGlobal,feature,canonical))included.push({feature,state});
                }
                finish=performance.now();
                coarse.membership+=finish-start;
                start=performance.now();
                const ready=included.map(({feature,state})=>({feature,paint:geometry.resolveKnownIncluded(global,feature,state,canonical)}));
                finish=performance.now();
                coarse.style+=finish-start;
                start=performance.now();
                drawFlatVectorTile(context,camera,tile,drawFeature=>{
                  for(const {feature,paint} of ready){
                    const count=drawFeature(feature,paint);
                    draws+=count;
                    if(observe&&count&&flatLineIntersectsViewport(camera,tile,feature,
                      paint.width+2*Math.abs(paint.offset)+(paint.gapWidth>0?paint.gapWidth+paint.width:0)))
                      observe(feature.properties);
                  }
                });
                coarse.submit+=performance.now()-start;
                coarse.tiles++;
                coarse.admitted+=ready.length;
                continue;
              }
              drawFlatVectorTile"""
 assert s.count(a)==1
 P.write_text(s.replace(a,b).replace("stage,cpuMs:","stage,coarse,cpuMs:"))
P=Path('check.mjs')
s=P.read_text()
assert s.count('stage:v.stage,intervalMs')==1
P.write_text(s.replace('stage:v.stage,intervalMs','stage:v.stage,coarse:v.coarse,intervalMs'))
P=Path('run.cjs')
s=P.read_text()
assert s.count("if(path==='/')")==1
P.write_text(s.replace("if(path==='/')","if(path==='/'||path==='/?coarse')").replace("await p.goto(origin,","await p.goto(origin+(process.env.COARSE==='1'?'/?coarse':''),"))
