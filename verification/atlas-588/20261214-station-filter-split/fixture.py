from pathlib import Path
p=Path("scripts/phase-rgba-fixture.mjs"); s=p.read_text()
s=s.replace("({lean, clocks})", "({lean, clocks, split})")
a="probe.position=[];window.atlasPhase="
assert s.count(a)==1
s=s.replace(a,"probe.position=[];window.atlasSplit={enabled:split,batchMs:0,batches:0,filterMs:0,filters:0,filterRejected:0,expressionMs:0,expressions:0,pointFeatureScans:0,pointScans:0,pointResolve:0,emitted:0};window.atlasPhase=")
a="phaseTime:window.atlasPhase"
assert s.count(a)==1
s=s.replace(a,"phaseTime:window.atlasPhase,candidateBreakdown:window.atlasSplit")
a="clocks:process.env.ATLAS_SUBPHASE_CLOCKS!=='0'"
assert s.count(a)==1
s=s.replace(a,"clocks:false,split:process.env.ATLAS_SPLIT==='1'")
p.write_text(s)
