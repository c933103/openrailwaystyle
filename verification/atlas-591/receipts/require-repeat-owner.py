"""Verify repeat updates against one committed native station owner, not paint."""
from pathlib import Path
import argparse,json,unittest

def gate(observation):
    if not all(observation.get(k) == v for k,v in (
        ('activeSends',3),('repeatedCommitted',True),('repeatAcknowledged',[1,2,3]))):
        return 'three separately observed writes against one committed placement required'
    writes=observation.get('handoffWrites',[])
    if len(writes)!=3 or [w.get('token') for w in writes]!=[1,2,3]:
        return 'writes not distinct and ordered'
    last=0
    for i,w in enumerate(writes,1):
        if (w.get('phase'),w.get('layer'),w.get('identity'),w.get('ordinal'))!=(
             'overlap-paced','station-major-6-names','0/node-97002',i):
            return 'unexpected target or write order'
        if any(type(w.get(key)) is not int or w[key]<1 or w[key]!=writes[0][key]
               for key in ('generation','owner')):
            return 'committed owner or generation changed'
        if type(w.get('at')) not in (int,float) or not last < w['at']:
            return 'write arrived before prior acknowledgement'
        hit=[b for b in observation.get('bucketChanges',[]) if
              b.get('active') is True and b.get('lostOwner')==w['owner'] and
              all(b.get(k)==w.get(k) for k in ('phase','layer','identity','generation','token')) and
              type(b.get('at')) in (int,float) and b['at']>w['at']]
        if len(hit)!=1:
            return 'missing or ambiguous native receipt'
        if i==1 and not all(x is True for x in
                (w.get('alreadyPlaced'),hit[0].get('alreadyPlaced'),hit[0].get('sameActivePass'))):
            return 'first mutation missed the already-placed active owner'
        last=hit[0]['at']

class Controls(unittest.TestCase):
    def sample(self):
        writes=[dict(phase='overlap-paced',layer='station-major-6-names',identity='0/node-97002',
                     alreadyPlaced=i==1,ordinal=i,token=i,at=i*10,generation=5,owner=42) for i in (1,2,3)]
        return dict(activeSends=3,repeatedCommitted=True,repeatAcknowledged=[1,2,3],handoffWrites=writes,
                    bucketChanges=[dict(w,at=w['at']+1,active=True,lostOwner=w['owner'],
                                        sameActivePass=w['ordinal']==1) for w in writes])
    def test_good(self): self.assertIsNone(gate(self.sample()))
    def test_collapsed(self): self.assertIsNotNone(gate(dict(self.sample(),repeatAcknowledged=[1,3])))
    def test_changed_commit(self):
        x=self.sample(); x['handoffWrites'][2]['generation']=6
        self.assertIsNotNone(gate(x))
    def test_changed_copy(self):
        x=self.sample(); x['bucketChanges'][1]['identity']='1/node-97002'
        self.assertIsNotNone(gate(x))
    def test_first_missed(self):
        x=self.sample(); x['bucketChanges'][0]['sameActivePass']=False
        self.assertIsNotNone(gate(x))
    def test_second_overlaps_earlier_ack(self):
        x=self.sample(); x['handoffWrites'][1]['at']=10.5
        self.assertIsNotNone(gate(x))

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--self-test',action='store_true')
    p.add_argument('files',nargs='*',type=Path)
    a=p.parse_args()
    if a.self_test: unittest.main(argv=['gate'])
    if not a.files: p.error('Supply one or more receipts')
    failed=False
    for f in a.files:
        r=json.loads(f.read_text())
        rows=[o for o in r['rows'] if o.get('test')=='healthy-dense']
        reason=gate(rows[0]['lifecycle']) if len(rows)==1 and 'lifecycle'in rows[0] else 'no dense result'
        failed |= bool(reason)
        print(r['arm'],reason or 'three native writes exercised; assess pixels separately')
    raise SystemExit(int(failed))
