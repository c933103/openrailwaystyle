import json, sys
from pathlib import Path
from math import hypot
root=Path(sys.argv[1])
def scenes(name): return json.loads((root/name/'receipt.json').read_text())
def first(scene): return next(a for a in scene['frame'] if a['rotated'])
def marker(scene): return scene['marker']['n']
def origin(a): return a['x'],a['y']
def signature(scene):
    frame=scene['frame']
    if not frame: return []
    x,y=origin(first(scene))
    return [(i['text'].strip(),i['rotated'], round(i['x']-x,4),round(i['y']-y,4)) for i in frame]
def displaced(data,subset=range(5)):
    x,y=origin(first(data[0]))
    return round(max(hypot(first(data[i])['x']-x,first(data[i])['y']-y) for i in subset),4)
def no_label(data):
    assert not data[-1]['frame']
    assert marker(data[-1])>=12 and data[-1]['marker']['rail']>=100
    return marker(data[-1])
def stats(data): return dict(marker=[marker(s) for s in data],painted=[bool(s['frame']) for s in data],noLabel=no_label(data))
old,ordered,untethered,g,top,edge,edgeguard,oldedge,alt,altordered,other,fold,ford,fg,fe=map(scenes,[
    'station','ordered','untethered-run','guard-run','guard-top','edge','guard-edge','edge-baseline','baseline2','ordered2','control','ffstation','ffordered','ffguard','ffguardedge'])
for arm in [old,ordered,untethered,g,top,edge,edgeguard,oldedge,alt,altordered,other,fold,ford,fg,fe]:
    no_label(arm)
    assert all(x['marker']['rail']>=100 for x in arm)
for stock, trial in [(old,ordered),(fold,ford)]:
    assert all('᠂' not in first(a)['text'] for a in stock[:7])
    assert all('᠂' in first(a)['text'] and '᠃' in first(a)['text'] for a in trial[:7])
    assert all(not any(not t['rotated'] and ('᠂' in t['text'] or '᠃' in t['text']) for t in a['frame']) for a in trial[:7])
    assert len(stock[5]['frame'])==2 and [t['rotated'] for t in trial[5]['frame']]==[True,False,True]
    assert displaced(trial)==0
    assert marker(trial[4])<marker(stock[4])
assert any(a['x'] < 0 for a in edge[2]['frame'] if not a['rotated'])
assert not edgeguard[2]['frame'] and not fe[2]['frame']
assert all(signature(a)==signature(b) for a,b in zip(ordered,untethered))
assert all(signature(a)==signature(b) for a,b in zip(ordered,g))
assert all(signature(a)==signature(b) for a,b in zip(ford,fg))
assert displaced(altordered)==0 and '᠑᠒' in first(altordered[0])['text']
assert marker(altordered[4])<marker(alt[4])
assert not top[4]['frame']
for arm in [g,top,edgeguard,fg,fe]:
    assert all(marker(a)==no_label(arm) for a in arm)
out = {
    'chromium' : {'stock':stats(old),'firstNativeMaxDisplacement':{
        'nonStationWithoutTetherCssPx':displaced(other),'orderedWithoutTetherCssPx':displaced(untethered),
        'orderedWithTetherCssPx':displaced(ordered)},
        'ordered':stats(ordered),'guarded':stats(g),'topOnlyGuarded':stats(top),
        'edgeBaseline':stats(oldedge),'edgeOrdered':stats(edge),'edgeGuarded':stats(edgeguard),
        'edgeLongPrefixStartCssX':round(next(a['x'] for a in edge[2]['frame'] if not a['rotated']),4),
        'secondSiteNativeDigitsOriginal':stats(alt),'secondSiteNativeDigitsOrdered':stats(altordered)},
    'firefox' : {'stock':stats(fold),'ordered':stats(ford),'guarded':stats(fg),'edgeGuarded':stats(fe)},
    'unchangedRelativePaintPositions' : 'ordered without/with the station tether in Chromium, and selected fallback vs tether-only in Chromium and Firefox, all seven label cases',
}
print(json.dumps(out,ensure_ascii=False,indent=2))
