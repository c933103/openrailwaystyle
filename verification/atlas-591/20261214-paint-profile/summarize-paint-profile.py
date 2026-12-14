import glob,json,math,os,statistics,sys
def pct(xs,p):
    return sorted(xs)[max(0,math.ceil(len(xs)*p)-1)]
def aggregate(f):
    data=json.load(open(f))
    out={'test':os.path.basename(f),'bundle':data['sha'],'window':[data['width'],data['height']],'cpu_throttle':data['throttle'],'chromium':data['version']}
    for name in ('pre','pending','post'):
        def row(rep):
            probe=rep[name]
            return {'paint_frames':len(probe['paint']),
                    'paint_callback_p50_ms':pct([p['ms'] for p in probe['paint']],.5),
                    'paint_callback_p95_ms':pct([p['ms'] for p in probe['paint']],.95),
                    'animation_interval_p95_ms':pct(probe['gaps'],.95),
                    'animation_interval_max_ms':max(probe['gaps']),
                    'frames_with_target_name':sum(any(label in p['names'] for label in ('AlphaMarker','BetaMarker')) for p in probe['paint']),
                    'max_background_labels':max(p['background'] for p in probe['paint'])}
        rows=[row(rep) for rep in data['runs']]
        out[name]={'replicates':rows,'median_of_replicates':{k:round(statistics.median(row[k] for row in rows),3) for k in rows[0]}}
    out['heap_delta_pending_MiB_by_run']=[round((r['heap']['waiting']['usedSize']-r['heap']['before']['usedSize'])/1048576,4) for r in data['runs']]
    out['heap_delta_settled_MiB_by_run']=[round((r['heap']['after']['usedSize']-r['heap']['before']['usedSize'])/1048576,4) for r in data['runs']]
    return out
print(json.dumps([aggregate(f) for f in sorted(glob.glob(sys.argv[1]+'/profile-*.json')) if os.path.getsize(f)],indent=2))
