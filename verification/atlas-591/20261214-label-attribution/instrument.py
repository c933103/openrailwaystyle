from pathlib import Path
p=Path('styles/flat-frame.mjs')
s=p.read_text()
def once(a,b):
 global s
 assert s.count(a)==1,a
 s=s.replace(a,b)
once('    const unsupported = [];','''    const trace=globalThis.atlasFrameTrace, prev=trace?.active;
    const times=trace?{prepare:0,density:0,geometry:0,candidates:0,layout:0,capture:0,decode:0}:null;
    const now=()=>times?performance.now():0;
    let stamp=now(),start=stamp;
    if(trace)trace.active=times;
    const unsupported = [];''')
once('if(!cache.has(name))cache.set(name,vector.layer(name,frame));','if(!cache.has(name)){const t=now();cache.set(name,vector.layer(name,frame));if(times)times.decode+=now()-t;}')
once('    let stationGrowth=1;','    if(times){times.prepare=now()-stamp;stamp=now();}\n    let stationGrowth=1;')
once('    context.save();\n    try {\n      context.clearRect', '    if(times)times.density=now()-stamp;\n    context.save();\n    try {\n      context.clearRect')
once('          const candidates=[];','          const section=now();\n          const candidates=[];')
once('          labels.push({id,candidates,source,sourceLayer:layer.label.sourceLayer});','          labels.push({id,candidates,source,sourceLayer:layer.label.sourceLayer});\n          if(times)times.candidates+=now()-section;')
once("          const currentStationPaint=", "          const section=now();\n          const currentStationPaint=")
once('          } finally {if(clip)context.restore();}', '          } finally {if(clip)context.restore();if(times)times.geometry+=now()-section;}')
once('      labels.sort(', '      stamp=now();\n      labels.sort(')
once('      }))layerDraws.set(id,count);','      }))layerDraws.set(id,count);\n      if(times)times.layout=now()-stamp;')
once('    onDecodedFrame?.','    stamp=now();\n    onDecodedFrame?.')
once('    return {layerDraws,unsupported};','''    if(times){times.capture=now()-stamp;times.total=now()-start;trace.last=times;trace.active=prev;}
    return {layerDraws,unsupported};''')
p.write_text(s)
