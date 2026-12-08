import json, pathlib, collections, hashlib, gzip
p=pathlib.Path('.')
data=json.loads((p/'pwa-motion-0440.json').read_text())
assert len(data['result'])==16 and len(data['motions'])==60
stage_ids=['sw-first-path','sw-repeat-path','sw-shell-connection-drop']
labels=['drag-out','drag-back','fractional-zoom','threshold-zoom','detail-plus-one']
nav={(n['renderer'],n['viewport']['width'],n['stage']):n for n in data['result']}
move=collections.defaultdict(list)
for m in data['motions']:
    move[(m['renderer'],m['viewport']['width'],m['stage'])].append(m)
report=[]
for r in ('webgl','canvas'):
    for w in (1024,390):
        seqs = []
        for s in stage_ids:
            n=nav[r,w,s]
            assert n['status']==200 and n['stable'] and n['snapshot']['controller']
            assert n['snapshot']['paint']['station'] is not None and n['railInk']>25
            a=move[r,w,s]
            assert [m['label'] for m in a]==labels
            counts=[m['fixtureProvider']['requestCount'] for m in a]
            cache=[sum(bool(x.get('browserCache') or x.get('diskCache')) for x in m['browserTiles']) for m in a]
            sw=[sum(x.get('worker') is True for x in m['browserTiles']) for m in a]
            assert not any(sw),(r,w,s,sw)
            expected=[15,0,0,16,64 if w==1024 else 32]
            if s=='sw-repeat-path':
                assert counts==[0]*5 and cache==expected,(r,w,s,counts,cache)
            else:
                assert counts==expected,(r,w,s,counts)
            seqs.append([m['sample']['roiHash'] for m in a])
            report.append(dict(renderer=r,width=w,stage=s,requests=counts,cache=cache,worker=sw,station=n['snapshot']['paint']['station'],startup=n['roiHash'],drops=sum(x['status']=='dropped' for x in n['requests']),shell_sw=sum(x['sw'] for x in n['net']),longest_raf_by_leg=[round(max(m['rafIntervalsMs'],default=0),1) for m in a]))
        assert seqs[0]==seqs[1],(r,w,seqs[:2])
        report[-1]['gesture_roi_equal_to_online']=[a==b for a,b in zip(seqs[0],seqs[2])]
        assert nav[r,w,stage_ids[0]]['roiHash']==nav[r,w,stage_ids[1]]['roiHash']
        report[-1]['startup_roi_equal_to_online']=nav[r,w,stage_ids[0]]['roiHash']==nav[r,w,stage_ids[2]]['roiHash']
d=json.dumps(dict(navigations=data['result'],gestures=data['motions']),separators=(',',':')).encode()
c=gzip.compress(d,mtime=0)
(p/'pwa-motion-traces.json.gz').write_bytes(c)
(p/'pwa-motion-summary.json').write_text(json.dumps(report,indent=2)+'\n')
print(len(c),hashlib.sha256(c).hexdigest())
for q in report: print(q)
