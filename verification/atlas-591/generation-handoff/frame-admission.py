#!/usr/bin/env python3
"""Separate not-yet-admitted native labels from rejected and painted labels."""
import collections
import json
from pathlib import Path
import sys
import unittest

TARGET = '0/node-97002'
PREFIX = 'station-station'
PROVIDER_SOURCES = ('stationLow','stationMed','stations')


def is_provider(v):
    return v['wrap']==0 and v['layer'].startswith(PREFIX)


def blank(f):
    p=f['pixels']
    return p['neighbour']>0 and not any(p[k] for k in ('provider','providerAtCurated','curated','fallback'))


def stage(f, generation, require_same_bucket=False):
    rows=[v for v in f['admission'][generation] if is_provider(v)]
    if require_same_bucket:
        matches={(x['layer'],x['tile'],x['id']) for x in f['renderable'] or []
                 if x['source'] in PROVIDER_SOURCES and x['wrap']==0}
        rows=[v for v in rows if (v['layer'],v['tile'],v['id']) in matches]
    if any(v['decision']=='accepted' and not v.get('offscreen') for v in rows):
        return 'accepted'
    if any(v['decision']=='native-rejected' and 'grid-collision' in v['boxes'] for v in rows):
        if not any(v['decision']=='native-rejected' and 'available' in v['boxes'] for v in rows):
            return 'grid-rejected'
    if any(v['decision']=='typed-owner' for v in rows):
        return 'typed-owner'
    if any(v['decision']=='native-rejected' for v in rows):
        return 'other-native-rejection'
    if rows:
        return 'native-seen-or-fade'
    return 'not-admitted'


def recent(frames, phase, min_age_ms=500):
    rows=[f for f in frames if f['phase']==phase]
    if not rows:return []
    origin=rows[0]['ms']
    return [f for f in rows if f['ms']-origin>=min_age_ms]


def summarize(doc):
    assert all(not r.get('fixtureError') and not r.get('errors') for r in doc['rows'])
    lc=next(r['lifecycle'] for r in doc['rows'] if r['test']=='healthy-dense')
    fs=lc['frames']
    b=recent(fs,'provider-control-blocked',min_age_ms=900)
    u=recent(fs,'provider-control-unblocked')
    assert b and u, 'missing settled controls'
    blocked=collections.Counter(stage(f,'committed') for f in b)
    cleared=collections.Counter(stage(f,'committed') for f in u)
    blocked_was_painted=sum(bool(f['pixels']['provider'] or f['pixels']['providerAtCurated']) for f in b)
    painted=sum(bool(f['pixels']['provider'] or f['pixels']['providerAtCurated']) for f in u)
    paced=[f for f in fs if f['phase']=='overlap-paced']
    mismatch=[]
    for f in paced:
        if not blank(f):continue
        old=dict(f['owners']).get(TARGET)
        available=[x for x in f['renderable'] or [] if x['wrap']==0 and x['source'] in PROVIDER_SOURCES]
        if old is not None and available and not any(x['id']==old and x['wrap']==0 for x in f['renderable']):
            mismatch.append(f)
    natural=[f for f in fs if f['phase']=='compatible-natural']
    return {
      'arm':doc['arm'],'blocked_control':blocked,'unblocked_control':cleared,
      'unblocked_provider_paint':painted,
      'controls_pass':blocked['grid-rejected']==len(b) and not blocked_was_painted and cleared['accepted']>0 and painted>0,
      'natural':[len(natural),sum(blank(f) for f in natural),sum(bool((f['pixels']['provider'] or f['pixels']['providerAtCurated']) and f['pixels']['curated']) for f in natural)],
      'held_writes_acked':len(lc['repeatAcknowledged']), 'held_same_commit':lc['repeatedCommitted'],
      'held_total':len(paced),'held_blanks':sum(blank(f) for f in paced),
      'held_blanks_old_retired_provider_current':len(mismatch),
      'current_provider_active_outcomes':collections.Counter(stage(f,'active',True) for f in mismatch),
      'current_provider_active_pending':sum(f['admission']['activePending'] for f in mismatch),
      'current_provider_committed_outcomes':collections.Counter(stage(f,'committed',True) for f in mismatch)
    }


class Controls(unittest.TestCase):
    def record(self, decision, boxes, **kw):
        return {'layer':'station-stationLow-normal-names','wrap':0,'tile':'490','id':23,
                'decision':decision,'boxes':boxes,**kw}
    def frame(self, q):
        return {'admission':{'active':q,'committed':[]},
                'renderable':[{'layer':'station-stationLow-normal-names','source':'stationLow',
                               'tile':'490','id':23,'wrap':0}]}
    def test_pass_pending(self):
        self.assertEqual(stage(self.frame([]),'active',True),'not-admitted')
    def test_native_collision_vs_projection(self):
        for src, dst in [('grid-collision','grid-rejected'),('outside-grid-or-perspective','other-native-rejection')]:
            self.assertEqual(stage(self.frame([self.record('native-rejected',[src])]),'active',True),dst)
    def test_alias_only(self):
        self.assertEqual(stage(self.frame([self.record('typed-owner',[])]),'active',True),'typed-owner')
    def test_wrong_world_or_old_bucket(self):
        for field,value in [('wrap',1),('tile','478')]:
            self.assertEqual(stage(self.frame([self.record('accepted',['available'],**{field:value})]),'active',True),'not-admitted')
    def test_stage_distinct(self):
        f=self.frame([self.record('accepted',['available'])])
        self.assertEqual(stage(f,'active',True),'accepted')
        self.assertEqual(stage(f,'committed',True),'not-admitted')


if __name__=='__main__':
    if sys.argv[1:]==['--self-test']:
        unittest.main(argv=[sys.argv[0]])
    else:
        assert len(sys.argv)>1
        for path in sys.argv[1:]:
            print(json.dumps(summarize(json.loads(Path(path).read_bytes())),sort_keys=True))
