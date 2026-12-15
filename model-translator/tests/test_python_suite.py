"""Separate source projections from declaration and input checks."""
import builtins
import json
from pathlib import Path
import random
import subprocess
import sys
import unittest
from unittest.mock import patch
from ir import digest
from port import dispatch
from python_suite import SCHEMA, inspect_python_suite
from python_static import reservation_reason
from python_projection import Need
from test_python_inputs import SOURCE as NEGATIVE
from test_python_projection import SOURCE as FIXTURE

ROOT=Path(__file__).resolve().parents[1]
SOURCE=FIXTURE[:FIXTURE.index('def scenario():')]+FIXTURE[FIXTURE.index('def scenario():'):].replace('def scenario():','def test_model():',1)+'''
from example_capacity import CapacityInputError

def test_legacy():
    x = parse_resource_capacity({'id':'asset','owner':'person'})
    assert (x.units,x.unit,x.basis,x.site) == (1,'UNSPECIFIED','LEGACY_FIXTURE_DEFAULT',None)

def test_explicit():
    x = resource('a', 2, 'operator')
    assert (x.owner,x.units,x.basis,x.key) == ('operator',2,'MODEL_DECLARED','a')

def test_needs_default():
    assert parse_resource_needs({},'a',{'a':1}) == (ResourceNeed('a',1),)

def test_intervals():
    z = setup()
    for interval in [(1,1),(2,1),(-1,1),(True,1)]:
        with pytest.raises(CapacityInputError):
            z.reserve('w',(ResourceNeed('a',1),),*interval)
    assert z.reservations == []

def test_bundle():
    z = setup()
    for needs in ([], (ResourceNeed('a',1),ResourceNeed('a',1)), (ResourceNeed('absent',1),), (ResourceNeed('a',-1),)):
        with pytest.raises(CapacityInputError,match='INVALID_RESOURCE_REQUIREMENTS'):
            z.reserve('w',needs,1,2)
    assert not z.reservations

def test_outside():
    z = setup()
    assert z.original_owners(bundle()) == {'operator'}
'''


def envelope(source=SOURCE, functions=None):
    return json.dumps(dict(schema=SCHEMA,module='example_capacity',source_name='example.py',planned_unit='slot',python=source,functions=[] if functions is None else functions))


class SuiteTests(unittest.TestCase):
    def test_separate_classes_and_values(self):
        raw=envelope();r=inspect_python_suite(raw)
        self.assertEqual(r,inspect_python_suite(raw));self.assertEqual(r['source_sha256'],digest(raw))
        self.assertEqual(r['totals'],dict(candidates=7,model_projectable=1,parameterized_input=0,declaration=3,reservation_input=2,needs_review=1,static_cases=8,static_assertions=5,matched_cases=8,matched_assertions=5))
        rows={x['function']:x for x in r['candidates']}
        self.assertEqual(rows['test_legacy']['checks'][0]['actual'],[1,'UNSPECIFIED','LEGACY_FIXTURE_DEFAULT',None])
        self.assertEqual(rows['test_needs_default']['checks'][0]['actual'],[dict(pool='a',amount=1)])
        self.assertEqual([x['actual_reason'] for x in rows['test_intervals']['cases']],['INVALID_RESERVATION_WINDOW']*4)
        self.assertEqual([x['actual_reason'] for x in rows['test_bundle']['cases']],['INVALID_RESOURCE_REQUIREMENTS']*4)
        self.assertEqual(rows['test_intervals']['checks'][0]['basis'],'all_calls_rejected_before_booking')
        self.assertEqual(rows['test_model']['kind'],'MODEL_PROJECTION');self.assertNotIn('matched',rows['test_model'])
        self.assertIn('static_diagnostic',rows['test_outside']);self.assertFalse(r['compiled']);self.assertFalse(r['source_executed']);self.assertFalse(r['accepted'])

    def test_parameterized_cases_stay_distinct(self):
        text=json.dumps(dict(schema=SCHEMA,module='sample_contract',source_name='negative.py',planned_unit='slot',python=NEGATIVE,functions=[]))
        r=inspect_python_suite(text);self.assertEqual(r['totals']['parameterized_input'],2);self.assertEqual(r['totals']['matched_cases'],9);self.assertEqual(r['totals']['model_projectable'],0)
        self.assertTrue(all(c['matched'] for c in r['candidates']))

    def test_expected_value_not_actual(self):
        raw=envelope(SOURCE.replace("'LEGACY_FIXTURE_DEFAULT',None)","'MODEL_DECLARED',None)"),['test_legacy'])
        r=inspect_python_suite(raw);row=r['candidates'][0]
        self.assertEqual(row['status'],'STATIC_CHECKED');self.assertFalse(row['matched']);self.assertEqual(row['checks'][0]['actual'][2],'LEGACY_FIXTURE_DEFAULT')
        self.assertEqual(r['totals']['matched_assertions'],0)

    def test_valid_booking_is_not_input_rejection(self):
        r=inspect_python_suite(envelope(SOURCE.replace('(1,1),(2,1)','(0,1),(2,1)'),['test_intervals']))
        self.assertEqual(r['candidates'][0]['static_diagnostic']['code'],'reservation_requires_model_execution')
        self.assertEqual(r['totals']['needs_review'],1);self.assertEqual(r['totals']['static_cases'],0)
        r=inspect_python_suite(envelope(SOURCE.replace("match='INVALID_RESOURCE_REQUIREMENTS'","match='INVALID_RESERVATION_WINDOW'"),['test_bundle']))
        self.assertFalse(r['candidates'][0]['matched']);self.assertEqual(r['totals']['matched_cases'],0)

    def test_generated_input_precedence(self):
        rng=random.Random(7078)
        for i in range(120):
            start,end=rng.choice([(0,1),(1,1),(-1,2),(True,2),(0,False)])
            needs=rng.choice([[],[Need('a',1),Need('a',2)],[Need('absent',1)],[Need('a',True)],[Need('a',1)]])
            actual=reservation_reason({'a'},needs,start,end)
            expected='INVALID_RESERVATION_WINDOW' if type(start) is not int or type(end) is not int or not 0<=start<end else 'INVALID_RESOURCE_REQUIREMENTS' if needs!=[Need('a',1)] or any(type(n.amount) is not int for n in needs) else None
            self.assertEqual(actual,expected)

    def test_refusal_and_port(self):
        for old,new,reason in [("x.units,x.unit,x.basis,x.site","x.units,x.unit,x.unknown,x.site",'unsupported_declaration_field'),("x.units,x.unit,x.basis,x.site","x.units,x.unit,x.basis,x.id",'unsupported_declaration_field'),("'LEGACY_FIXTURE_DEFAULT',None)","parse_resource_capacity({}),None)",'static_expected_literal_required')]:
            row=inspect_python_suite(envelope(SOURCE.replace(old,new,1),['test_legacy']))['candidates'][0];self.assertEqual(row['static_diagnostic']['code'],reason)
        raw=envelope();req=dict(protocol='model-translator-port/1',operation='inspect_python_suite',source=raw,source_sha256=digest(raw));r=dispatch(json.dumps(req));self.assertEqual(r['status'],'INSPECTED');self.assertEqual(r['suite'],inspect_python_suite(raw));self.assertFalse(r['accepted'])
        p=subprocess.run([sys.executable,str(ROOT/'port.py'),'inspect_python_suite'],input=raw,text=True,capture_output=True,check=True);self.assertEqual(json.loads(p.stdout),r)
        req['target']='mesa';self.assertEqual(dispatch(json.dumps(req))['diagnostics'][0]['code'],'inspection_target_not_applicable')
        with patch('builtins.exec',side_effect=AssertionError('source exec')):
            self.assertEqual(inspect_python_suite(raw),r['suite'])
