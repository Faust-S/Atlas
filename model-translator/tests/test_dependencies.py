"""Source-level prerequisite witness, with explicit fixture/native distinction."""
from collections import Counter
import copy
import importlib.metadata
import json
from pathlib import Path
import random
import unittest
from compiler import compile_model, Invalid, digest
from port import dispatch
from test_work import reference, generated

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT/'examples/dependencies.json').read_text(encoding='utf-8')


def cases():
    rng=random.Random(7072026)
    for i in range(280):
        m=json.loads(SOURCE)
        m['capacities']['machine']['units']=rng.randint(0,6)
        m['groups']['buyer']['initial']['cash']=rng.randint(0,20)
        m['groups']['seller']['initial']['goods']=rng.randint(0,12)
        for rule in m['phases']:
            if rule['kind']=='reserve': rule['amount']=rng.randint(1,3)
            if rule['kind']=='start_work' and rule['work']!='delivery':
                rule['duration']=rng.randint(1,3)
                if i%4==0 and rule['work']=='financial': rule['requires'][0]['milestone']='completed'
        if i%2: rng.shuffle(m['phases'])
        p=dict(m['parameters'], length=rng.randint(1,5), work_duration=rng.randint(1,4), early=rng.randint(0,6),price=rng.randint(1,10),quantity=rng.randint(1,6),fee=rng.randint(1,4))
        yield json.dumps(m),p


class DependencyTests(unittest.TestCase):
    def compare(self, source,p,steps,native=False):
        result=compile_model(source);expected=reference(source,p,steps);actual,model=generated(result['code'],p,steps,native)
        self.assertEqual(actual,expected)
        spec=json.loads(source)
        deps={r['work']:r['requires'] for r in spec['phases'] if r['kind']=='start_work'}
        reports=model.datacollector.model_vars
        for status in ('PENDING','RUNNING','COMPLETED','ABORTED','SETTLED'):
            self.assertEqual(reports['work.'+status.lower()],[sum(w['status']==status for w in f[1].values()) for f in expected])
        for tick,jobs,reserves,_,events,caps in actual:
            self.assertTrue(all(sum(r['amount'] for r in reserves.values() if r['pool']==pool)<=row['units'] for pool,row in spec['capacities'].items()))
            for key,work in jobs.items():
                if work['start'] is not None:
                    for dep in deps[key]:
                        state=jobs[dep['work']]['status']
                        self.assertIn(state,('COMPLETED','SETTLED') if dep['milestone']=='completed' else ('SETTLED',))
                if work['reservation'] in reserves:
                    for dep in deps[key]:
                        self.assertIn(jobs[dep['work']]['status'],('COMPLETED','SETTLED') if dep['milestone']=='completed' else ('SETTLED',))
        return actual

    def test_fork_join_and_capacity(self):
        p=json.loads(SOURCE)['parameters'];actual=self.compare(SOURCE,p,8)
        jobs=actual[-1][1]
        self.assertEqual({k:(w['start'],w['end'],w['status']) for k,w in jobs.items()}, {'physical':(3,4,'COMPLETED'),'financial':(4,5,'COMPLETED'),'joined':(5,6,'COMPLETED'),'delivery':(1,3,'SETTLED')})
        self.assertEqual(list(actual[1][2]),['jobA'])
        self.assertEqual([e['status'] for e in actual[1][5][:3]],['DEPENDENCY_WAIT']*3)

    def test_completed_not_settled_and_aborted(self):
        p=json.loads(SOURCE)['parameters']; actual=self.compare(SOURCE,dict(p,price=99),8)
        jobs=actual[-1][1]
        self.assertEqual(jobs['delivery']['status'],'COMPLETED')
        self.assertEqual(jobs['physical']['status'],'COMPLETED')
        self.assertEqual(jobs['financial']['status'],'PENDING')
        self.assertEqual(jobs['joined']['status'],'PENDING')
        self.assertEqual(actual[-1][2],{})
        actual=self.compare(SOURCE,dict(p,early=2),8)
        self.assertEqual(actual[-1][1]['delivery']['status'],'ABORTED')
        self.assertTrue(all(e['status']=='PREDECESSOR_ABORTED' for e in actual[-1][4] if e['work'] in ('physical','financial')))
        self.assertEqual(actual[-1][1]['joined']['status'],'PENDING')
        self.assertEqual(actual[-1][2],{})

    def test_280_cases(self):
        statuses=Counter();caps=Counter()
        for i,(source,p) in enumerate(cases()):
            with self.subTest(case=i):
                trace=self.compare(source,p,9)
                statuses.update(e['status'] for f in trace for e in f[4]);caps.update(e['status'] for f in trace for e in f[5])
        self.assertTrue({'DEPENDENCY_WAIT','PREDECESSOR_ABORTED','STARTED','COMPLETED','SETTLED','SETTLEMENT_BLOCKED'}<=set(statuses))
        self.assertTrue({'DEPENDENCY_WAIT','PREDECESSOR_ABORTED','RESERVED'}<=set(caps))

    def test_rejections_and_provenance(self):
        result=compile_model(SOURCE)
        self.assertEqual(result['source_map'][1]['requires'],[dict(path='$.phases[1].requires[0]',source_locator='synthetic#physicalDependsdelivery')])
        request=dict(protocol='model-translator-port/1',operation='compile',source=SOURCE,source_sha256=digest(SOURCE))
        self.assertEqual(dispatch(json.dumps(request))['result'],result)
        def bad(edit,reason):
            m=json.loads(SOURCE);edit(m)
            with self.assertRaises(Invalid) as e:compile_model(json.dumps(m))
            self.assertEqual(e.exception.code,reason)
        bad(lambda m:m['phases'][1].pop('requires'),'unsupported_fields')
        bad(lambda m:m['phases'][1]['requires'][0].update(work='physical'),'self_dependency')
        bad(lambda m:m['phases'][1]['requires'][0].update(work='unknown'),'unknown_predecessor')
        bad(lambda m:m['phases'][1]['requires'][0].update(milestone='done'),'unsupported_milestone')
        bad(lambda m:m['phases'][1]['requires'][0].update(source=''),'source_locator_required')
        bad(lambda m:m['phases'][1]['requires'].append(m['phases'][1]['requires'][0]),'duplicate_dependency')
        bad(lambda m:m['phases'][1].update(requires=m['phases'][1]['requires']*17),'dependency_count')
        bad(lambda m:m['phases'][5]['requires'][0].update(milestone='settled'),'predecessor_has_no_settlement')
        bad(lambda m:m['phases'][7]['requires'].append(dict(work='joined',milestone='completed',source='synthetic#cycle')),'dependency_cycle')
        bad(lambda m:m.update(schema='model-translator/5'),'unsupported_fields')

    def test_mutations(self):
        code=compile_model(SOURCE)['code'];p=json.loads(SOURCE)['parameters']
        for params,old,new in [(dict(p,price=99),"milestone == 'settled' and status != 'SETTLED'","milestone == 'settled' and status not in ('COMPLETED','SETTLED')"),(p,"elif linked_work is not None and (blocked := self._dependency_status(linked_work)) is not None:","elif False:"),(dict(p,early=2),"return 'PREDECESSOR_ABORTED'","return 'DEPENDENCY_WAIT'"),(p,"if milestone == 'completed' and status not in ('COMPLETED', 'SETTLED'):","if False:")]:
            self.assertIn(old,code);actual,_=generated(code.replace(old,new),params,8);self.assertNotEqual(actual,reference(SOURCE,params,8))

    def test_native_cases(self):
        try: installed=importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError: self.skipTest('native Mesa 3.5.2 not installed')
        if installed!='3.5.2':self.skipTest('exact native Mesa pin unavailable')
        for i,(source,p) in enumerate(cases()):
            with self.subTest(case=i):self.compare(source,p,9,native=True)
