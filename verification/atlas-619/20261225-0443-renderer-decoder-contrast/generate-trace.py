"""Generate a separate diagnostic trace, preserving the original driver itself."""
import hashlib,sys
from pathlib import Path
src,dst=map(Path,sys.argv[1:3])
arm=sys.argv[3]
assert arm in ("pooled","direct")
raw=src.read_bytes()
assert hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()=="01fed9a9878a00dc2764dc7f5b103d48958645b0"
s=raw.decode()
changes=[
("  await screenshot(page,{path:reportPath(`mainline-${profile.name}.png`)});","  await screenshot(page,{path:reportPath(`mainline-${profile.name}.png`)});\n  console.log('DIAGNOSTIC_IDLE_PLATEAU_BEGIN',JSON.stringify({profile:profile.name,at:new Date().toISOString(),failed:false}));\n  await new Promise(resolve=>setTimeout(resolve,30000));\n  console.log('DIAGNOSTIC_IDLE_PLATEAU_END',JSON.stringify({profile:profile.name,at:new Date().toISOString(),failed:false}));\n  const idle=await evaluate(page,()=>({zoom:testMap.getZoom(),loaded:testMap.loaded(),sourceLoaded:testMap.isSourceLoaded('railReference')}));\n  await writeFile(reportPath('idle-witness.json'),JSON.stringify({idle,runner:witness.snapshot()},null,2)+String.fromCharCode(10));\n  assert.equal(idle.zoom,samples.at(-1).cameraZoom,'Same live browser page must survive the idle observation');"),
("readFile('browser-review/mainline-failure.json')","readFile('browser-review/diagnostic-paired/trace-selector.json')"),
("join('browser-review','diagnostic-replay',replay.mode)","join('browser-review','diagnostic-paired','traced-prefix')"),
("   try{await withinDeadline(()=>page.waitForFunction(expected=>testMap.loaded()", "   const readyStart=Date.now();\n   try{await withinDeadline(()=>page.waitForFunction(expected=>testMap.loaded()"),
("   checkpoint={...checkpoint,phase:'render and pixel evidence'};", "   const readyEnd=Date.now();\n   checkpoint={...checkpoint,phase:'render and pixel evidence'};"),
("return {ids:[...new Set(found.map(f=>f.properties.id))],painted,zoom:testMap.getZoom(),errors:sourceErrors.length};","return {ids:[...new Set(found.map(f=>f.properties.id))],painted,zoom:testMap.getZoom(),errors:sourceErrors.length,reader:referenceReader.statistics(),demand:referenceReader.demandStatistics(),failures:sourceErrors.filter(e=>e.source!=='missingLive').map(e=>e.message?.includes('Reference decode timed out')?'decode-timeout':e.message?.includes('Reference integrity check timed out')?'digest-timeout':e.message?.includes('Map asset timed out')?'asset-timeout':'other').slice(-32),mapLoaded:testMap.loaded(),sourceLoaded:testMap.isSourceLoaded('railReference')};"),
("    samples.push(sample);","    const traceEnd=Date.now();\n    await appendFile(reportPath('case-witness.ndjson'),JSON.stringify({sample,expected,timing:{started,readyStart,readyEnd,traceEnd},reader:result.reader,demand:result.demand,failures:result.failures,mapLoaded:result.mapLoaded,sourceLoaded:result.sourceLoaded,errors:result.errors,runner:witness.snapshot()})+'\\n');\n    samples.push(sample);"),
]
for old,new in changes:
    assert s.count(old)==1,old
    s=s.replace(old,new,1)
restored=s
for old,new in changes[::-1]:
    assert restored.count(new)==1
    restored=restored.replace(new,old,1)
assert restored.encode()==raw
if arm=="direct":
    old="const decoder=typeof Worker==='function'?createReferenceDecodePool({size:2,maxQueued:6}):decompressReference;"
    new="const decoder=decompressReference;"
    assert s.count(old)==1
    s=s.replace(old,new,1)
dst.write_text(s)
