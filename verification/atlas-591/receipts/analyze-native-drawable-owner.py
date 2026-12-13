#!/usr/bin/env python3
"""Analyze native candidates alongside RGB station crop measurements."""
import collections
import json
import sys
import unittest
from pathlib import Path

TARGET = '0/node-97002'
UPDATED = 'Central East'
PHASE = 'compatible-natural'


def frame(frame):
    p = frame['pixels']
    ink = bool(p['curated'] or p['provider'] or p['providerAtCurated'] or p['fallback'])
    provider_ink = bool(p['provider'] or p['providerAtCurated'])
    old_id = dict(frame['owners']).get(TARGET)
    assert isinstance(frame['renderable'], list), 'no snapshot of current native buckets'
    current = [v for v in frame['renderable'] if v['wrap'] == 0]
    return dict(ink=ink,
                neighbor=bool(p['neighbour']), duplicate=bool(provider_ink and p['curated']),
                old_owner=old_id is not None,
                old_drawable_bucket=old_id is not None and any(v['id']==old_id for v in current),
                newer_bucket=any(v['source']=='stationMajor' and v['text']==UPDATED for v in current),
                newer_committed=any(v['source']=='stationMajor' and v['text']==UPDATED and
                                    v['committedText'] for v in current),
                current_provider_bucket=any(v['source'] in ('stationLow','stationMed','stations')
                                            for v in current),
                old_query=any(z[0]=='stationMajor' and z[1]=='node-97002' for z in frame['names']))


def summarize(doc):
    rows = {v['test']:v for v in doc['rows']}
    assert all(not v.get('fixtureError') and not v.get('errors') for v in rows.values()), rows.keys()
    dense = rows['healthy-dense']['lifecycle']
    natural = [frame(x) for x in dense['frames'] if x['phase']==PHASE]
    assert natural and any(x['newer_bucket'] for x in natural), 'no native compatible-replacement witness'
    phases = {}
    for name in (PHASE, 'overlap-paced'):
        flags = [frame(x) for x in dense['frames'] if x['phase']==name]
        if not flags:
            continue
        blank = [x for x in flags if not x['ink'] and x['neighbor']]
        phases[name] = {
            'frames':len(flags), 'neighbor_visible':sum(x['neighbor'] for x in flags),
            'blank':len(blank), 'duplicated':sum(x['duplicate'] for x in flags),
            'replacement_native_bucket':sum(x['newer_bucket'] for x in flags),
            'replacement_committed_text':sum(x['newer_committed'] for x in flags),
            'blank_old_owner':sum(x['old_owner'] for x in blank),
            'blank_old_query':sum(x['old_query'] for x in blank),
            'blank_old_still_in_bucket':sum(x['old_drawable_bucket'] for x in blank),
            'blank_provider_bucket_available':sum(x['current_provider_bucket'] for x in blank),
            'active_placement_replacements':sum(x['phase']==name for x in dense['passReplacements']),
            'constructed_forced_after_active':sum(x['phase']==name and bool(x['constructedForce'])
                                                   for x in dense['passReplacements']),
        }
    return {'arm':doc['arm'],'native_witness':True, 'phases':phases}


class Controls(unittest.TestCase):
    def observed(self):
        return {'owners':[[TARGET,91]],'names':[['stationMajor','node-97002','node-97002']],
           'pixels':{'curated':0,'provider':0,'providerAtCurated':0,'fallback':0,'neighbour':11},
           'renderable':[{'id':92,'wrap':0,'source':'stationMajor','text':UPDATED,'committedText':False},
                         {'id':91,'wrap':1,'source':'stationMajor','text':'Central','committedText':True},
                         {'id':93,'wrap':0,'source':'stationMed','text':'Central','committedText':False}]}
    def test_phantom_query_is_not_native_availability(self):
        a=frame(self.observed())
        self.assertTrue(a['old_query'] and a['old_owner'] and a['current_provider_bucket'])
        self.assertFalse(a['old_drawable_bucket'] or a['ink'] or a['newer_committed'])
    def test_native_owner_does_not_substitute_for_paint(self):
        x=self.observed()
        x['renderable'][1]['wrap']=0
        self.assertTrue(frame(x)['old_drawable_bucket'])
        self.assertFalse(frame(x)['ink'])
    def test_rgb_and_native_evidence_are_independent(self):
        x=self.observed()
        x['pixels']['curated']=50
        x['pixels']['provider']=91
        self.assertTrue(frame(x)['duplicate'])
        self.assertFalse(frame(x)['newer_committed'])
    def test_lacks_native_snapshot(self):
        x=self.observed()
        x['renderable']=None
        with self.assertRaises(AssertionError):
            frame(x)

if __name__=='__main__':
    if sys.argv[1:]==['--self-test']:
        unittest.main(argv=[sys.argv[0]])
    else:
        assert len(sys.argv)>1,'supply one or more exact fixture JSON outputs'
        for f in sys.argv[1:]:
            print(json.dumps(summarize(json.loads(Path(f).read_bytes())),sort_keys=True))
