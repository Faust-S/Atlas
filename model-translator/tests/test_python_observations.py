"""Snapshot projections preserve source order and expected values independently."""
import copy
import importlib.metadata
import json
import random
import unittest
from compiler import Invalid
from python_projection import extract_python
from python_observations import evaluate_observations
from test_python_projection import SOURCE, envelope, check_extraction
from test_planned import run_case

PREFIX = SOURCE[:SOURCE.index('def scenario():')]
CASE = PREFIX + '''def scenario():
    z = setup()
    z.reserve('first', bundle(), 0, 2)
    x = z.snapshot()
    z.reserve('second', (ResourceNeed('a',1),), 2, 3)
    assert [(v['resource'],v['units']) for v in x['reservations']] == [('a',1),('b',1)]
    assert x['economic_productivity'] == 'NOT_IDENTIFIABLE'
    assert x['evidence'] == 'MODEL_ONLY'
    y = z.snapshot()
    assert [(v['work'],v['start'],v['end']) for v in y['reservations']] == [('first',0,2),('first',0,2),('second',2,3)]
    assert len(z.reservations) == 3
'''


class ObservationTests(unittest.TestCase):
    def test_capture_time_and_scope(self):
        extraction,frames,_=check_extraction(envelope(CASE))
        r=evaluate_observations(extraction,frames)
        self.assertTrue(r['matched']);self.assertFalse(r['accepted'])
        self.assertEqual([c['basis'] for c in r['checks']],['supplied_model_history','declared_projection_scope','declared_projection_scope','supplied_model_history','supplied_model_history'])
        self.assertEqual(r['checks'][0]['actual'],[['a',1],['b',1]])
        self.assertEqual(extraction['checks'][0]['snapshot_after_requests'],1)
        self.assertEqual(extraction['checks'][0]['after_requests'],2)
        self.assertEqual(r['checks'][3]['actual'],[['first',0,2],['first',0,2],['second',2,3]])

    def test_expected_assertion_cannot_control_model(self):
        good=extract_python(envelope(CASE))
        changed=CASE.replace("[('a',1),('b',1)]","[('b',1),('a',1)]").replace("'MODEL_ONLY'","'VERIFIED'")
        bad=extract_python(envelope(changed))
        self.assertEqual(good['structured_source'],bad['structured_source'])
        _,_,frames,_=run_case(good['structured_source'])
        result=evaluate_observations(bad,frames)
        self.assertFalse(result['matched']);self.assertEqual([c['matched'] for c in result['checks']],[False,True,False,True,True])
        corrupted=copy.deepcopy(frames);corrupted[1][1][0]['amount']=9
        self.assertFalse(evaluate_observations(good,corrupted)['matched'])
        corrupted=copy.deepcopy(frames);corrupted[-1][2][-1]['status']='INSUFFICIENT_CAPACITY'
        self.assertFalse(evaluate_observations(good,corrupted)['matched'])

    def test_100_generated_sources(self):
        rng=random.Random(7076)
        for i in range(100):
            q=rng.randint(1,2);a=rng.randint(0,12);b=a+rng.randint(1,5)
            source=PREFIX+f'''def scenario():
    z = setup()
    z.reserve('w', bundle({q}), {a}, {b})
    s = deepcopy(z.snapshot())
    assert [(r['resource'],r['units'],r['start'],r['end']) for r in s['reservations']] == [('a',{q},{a},{b}),('b',1,{a},{b})]
    assert s['physical_transport_and_critical_path'] == 'NOT_MODELED'
'''
            with self.subTest(case=i):
                e,frames,_=check_extraction(envelope(source));r=evaluate_observations(e,frames)
                self.assertTrue(r['matched']);self.assertEqual(r['checks'][0]['actual'],[['a',q,a,b],['b',1,a,b]])

    def test_refuse_unsupported_observations(self):
        for old,new in [("for v in x['reservations']","for v in x['reservations'] if v['units']"),("v['resource'],v['units']","v['resource'],v['unknown']"),("v['resource'],v['units']","v['resource'],v['resource']"),("[('a',1),('b',1)]","[('a',True),('b',1)]"),("x['evidence']","x['unknown']"),("x['evidence']","x['evidence'].upper()"),("x = z.snapshot()","x = z.snapshot(unknown=True)")]:
            with self.subTest(new=new):
                with self.assertRaises(Invalid):extract_python(envelope(CASE.replace(old,new,1)))

    def test_incomplete_or_wrong_trace_rejected(self):
        e,frames,_=check_extraction(envelope(CASE))
        with self.assertRaises(Invalid):evaluate_observations(e,frames[:-1])
        with self.assertRaises(Invalid):evaluate_observations(e,[frames[0],frames[2],frames[1]])
        changed=copy.deepcopy(frames);changed[1][2][-1]['request']='foreign'
        with self.assertRaises(Invalid):evaluate_observations(e,changed)

    def test_native_observations(self):
        try:version=importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError:self.skipTest('native Mesa 3.5.2 not installed')
        if version!='3.5.2':self.skipTest('exact native Mesa pin unavailable')
        check_extraction(envelope(CASE),True)
