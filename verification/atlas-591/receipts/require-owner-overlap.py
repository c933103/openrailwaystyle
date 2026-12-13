"""Reject a label handoff receipt that never exercised the claimed transition.

This is a gate for the synthetic full-app pressure phase, not a production
performance check. The harness must emit a common observation token both
when initiating the controlled source write and at the actual bucket event.
"""
import argparse
import json
from pathlib import Path
import unittest

PHASE = 'overlap-paced'
LAYER = 'station-major-6-names'
IDENTITY = '0/node-97002'  # Typed fixture identity and wrapped world copy.

def gate(lifecycle):
    if lifecycle.get('activeSends', 0) < 1:
        return 'no controlled source write during an active pass'
    writes = lifecycle.get('handoffWrites', [])
    mutations = lifecycle.get('bucketChanges', [])
    matching = []
    for write in writes:
        if write.get('phase') != PHASE or write.get('layer') != LAYER:
            continue
        if write.get('identity') != IDENTITY or write.get('alreadyPlaced') is not True:
            continue
        handoff, generation, owner = (write.get(k) for k in ('token', 'generation', 'owner'))
        if any(type(v) is not int or v < 1 for v in (handoff, generation, owner)):
            continue
        wt = write.get('at')
        if type(wt) not in (int, float):
            continue
        matching.extend(b for b in mutations
                        if b.get('phase') == PHASE and b.get('layer') == LAYER
                        and b.get('identity') == IDENTITY and b.get('token') == handoff
                        and b.get('generation') == generation and b.get('lostOwner') == owner
                        and b.get('active') is True and b.get('alreadyPlaced') is True
                        and type(b.get('at')) in (int, float) and b['at'] > wt)
    if not matching:
        return 'no exact placed-owner mutation in the initiating pass'
    return None  # Only verifies exercise of the mechanism; pixel checks follow.

class TestGate(unittest.TestCase):
    def sample(self):
        w = dict(phase=PHASE, layer=LAYER, identity=IDENTITY,
                 token=7, generation=42, owner=4170, at=14, alreadyPlaced=True)
        b = dict(w, at=19, lostOwner=w['owner'], active=True)
        return dict(activeSends=1, handoffWrites=[w], bucketChanges=[b])
    def test_same_pass(self):
        self.assertIsNone(gate(self.sample()))
    def test_missing_write(self):
        self.assertIsNotNone(gate(dict(self.sample(), activeSends=0)))
    def test_bucket_seen_before_source_update(self):
        a = self.sample()
        a['bucketChanges'][0]['at'] = 13
        self.assertIsNotNone(gate(a))
    def test_unrelated_layer_or_new_pass(self):
        for key, value in [('layer','fixture-dense-background'),
                           ('generation',43),('lostOwner',4171),
                           ('token',8),('identity','1/node-97002'),
                           ('alreadyPlaced',False),('active',False)]:
            with self.subTest(key=key):
                a = self.sample()
                a['bucketChanges'][0][key] = value
                self.assertIsNotNone(gate(a))

if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--self-test', action='store_true')
    p.add_argument('receipt', nargs='*', type=Path)
    args = p.parse_args()
    if args.self_test:
        unittest.main(argv=['gate'])
    if not args.receipt:
        p.error('provide at least one receipt')
    bad = False
    for receipt in args.receipt:
        r = json.loads(receipt.read_text())
        row = [x for x in r['rows'] if x.get('test') == 'healthy-dense']
        reason = gate(row[0]['lifecycle']) if len(row) == 1 and not row[0].get('fixtureError') else 'missing dense fixture'
        bad |= bool(reason)
        print(f'{r["arm"]}: {reason or "mechanism exercised; inspect pixels separately"}')
    raise SystemExit(1 if bad else 0)
