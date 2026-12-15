"""Synthetic input-contract tests; no Python source import or model execution."""
import builtins
import json
from pathlib import Path
import random
import subprocess
import sys
import unittest
from unittest.mock import patch
from ir import Invalid, digest
from port import dispatch
from python_inputs import SCHEMA, check_python_inputs

ROOT = Path(__file__).resolve().parents[1]
SOURCE = '''from sample_contract import CapacityInputError, parse_resource_capacity as capacity, parse_resource_needs as needs
import pytest as pt

@pt.mark.parametrize('extra,reason', [
    ({'capacity_units': 2}, 'CAPACITY_UNITS_AND_UNIT_REQUIRED_TOGETHER'),
    ({'capacity_units': False, 'capacity_unit': 'slot'}, 'INVALID_CAPACITY_UNITS'),
    ({'capacity_units': 10**21, 'capacity_unit': 'slot'}, 'INVALID_CAPACITY_UNITS'),
    ({'capacity_units': 2.5, 'capacity_unit': 'slot'}, 'INVALID_CAPACITY_UNITS'),
    ({'owner': '', 'capacity_units': 2}, 'INVALID_RESOURCE_OWNER'),
])
def test_capacity(extra,reason):
    with pt.raises(CapacityInputError, match=reason):
        capacity({'id':'asset', 'owner':'operator', **extra})

@pt.mark.parametrize('rows,reason', [
    ([{'resource':'pool','units':1},{'resource':'pool','units':1}], 'DUPLICATE_RESOURCE_REQUIREMENT'),
    ([{'resource':'absent','units':1}], 'REQUIRED_RESOURCE_UNKNOWN'),
    ([{'resource':'aux','units':1}], 'PRIMARY_RESOURCE_REQUIREMENT_MISSING'),
    ([{'resource':'pool','units':-1}], 'INVALID_REQUIRED_RESOURCE_UNITS'),
])
def test_needs(rows,reason):
    with pt.raises(CapacityInputError, match=reason):
        needs({'resource_requirements':rows},'pool',{'pool':1,'aux':1})
'''


def envelope(source=SOURCE,names=None):
    return json.dumps(dict(schema=SCHEMA,module='sample_contract',source_name='sample.py',python=source,functions=['test_capacity','test_needs'] if names is None else names))


class InputCheckTests(unittest.TestCase):
    def test_source_and_provenance(self):
        raw=envelope();r=check_python_inputs(raw)
        self.assertEqual(r,check_python_inputs(raw));self.assertTrue(r['matched'])
        self.assertEqual(r['totals'],dict(selected=2,checked=2,needs_review=0,cases=9,matched=9))
        self.assertFalse(r['source_executed']);self.assertFalse(r['compiled']);self.assertFalse(r['accepted'])
        self.assertEqual(r['source_sha256'],digest(raw));self.assertEqual(r['python_sha256'],digest(SOURCE))
        cases=r['functions'][0]['cases'];self.assertEqual(cases[2]['arguments'][0]['capacity_units'],10**21)
        self.assertIs(type(cases[1]['arguments'][0]['capacity_units']),bool)
        self.assertEqual(cases[4]['arguments'][0]['owner'],'')
        for row in r['functions']:
            for case in row['cases']:
                line=int(case['source_locator'].split('#L')[1].split('-')[0]);self.assertIn(case['expected_reason'],SOURCE.splitlines()[line-1])

    def test_expectations_do_not_drive_parser(self):
        changed=SOURCE.replace("'INVALID_CAPACITY_UNITS'", "'INVALID_CAPACITY_UNIT'",1)
        r=check_python_inputs(envelope(changed));self.assertFalse(r['matched']);self.assertEqual(r['totals']['matched'],8)
        case=r['functions'][0]['cases'][1];self.assertEqual(case['actual_reason'],'INVALID_CAPACITY_UNITS');self.assertFalse(case['matched'])
        valid=SOURCE.replace("'capacity_units': False", "'capacity_units': 2",1)
        r=check_python_inputs(envelope(valid));self.assertFalse(r['matched']);self.assertIsNone(r['functions'][0]['cases'][1]['actual_reason'])

    def test_generated_boundaries(self):
        rng=random.Random(7077)
        for i in range(100):
            value=rng.choice([False,True,0,-rng.randint(1,10),1000001+rng.randint(0,100),rng.random(),10**20])
            s=SOURCE.replace("'capacity_units': False",f"'capacity_units': {value!r}",1)
            with self.subTest(i=i):
                r=check_python_inputs(envelope(s));self.assertTrue(r['matched'])
                self.assertEqual(r['functions'][0]['cases'][1]['actual_reason'],'INVALID_CAPACITY_UNITS')

    def test_unsupported_is_not_parser_rejection(self):
        cases=[("'capacity_units': False","'capacity_units': dynamic()",'unsupported_input_literal'),
               ("'capacity_units': False","'capacity_units': False, 'calendar': {}",'calendar_contract_not_supported'),
               ("'capacity_units': False","'capacity_units': 2**1000",'unsupported_input_literal'),
               ("'INVALID_CAPACITY_UNITS'","'.*'",'input_test_reason_literal'),
               ('match=reason','match=reason, check=None','input_test_raises')]
        for old,new,reason in cases:
            with self.subTest(reason=reason):
                r=check_python_inputs(envelope(SOURCE.replace(old,new,1)));self.assertFalse(r['matched'])
                row=r['functions'][0];self.assertEqual(row['status'],'NEEDS_REVIEW');self.assertEqual(row['diagnostic']['code'],reason);self.assertNotIn('cases',row)
                self.assertEqual(r['functions'][1]['status'],'CHECKED')
        large=SOURCE.replace("{'capacity_units': 2}",repr({'capacity_units':2,**{f'x{i}':'x'*1000 for i in range(20)}}),1)
        self.assertEqual(check_python_inputs(envelope(large))['functions'][0]['diagnostic']['code'],'input_test_argument_size')

    def test_port_selection_and_no_execution(self):
        raw=envelope();request=dict(protocol='model-translator-port/1',operation='check_python_inputs',source=raw,source_sha256=digest(raw));answer=dispatch(json.dumps(request))
        self.assertEqual(answer['status'],'CHECKED');self.assertFalse(answer['accepted']);self.assertNotIn('result',answer)
        p=subprocess.run([sys.executable,str(ROOT/'port.py'),'check_python_inputs'],input=raw,text=True,capture_output=True,check=True);self.assertEqual(json.loads(p.stdout),answer)
        request['target']='mesa';self.assertEqual(dispatch(json.dumps(request))['diagnostics'][0]['code'],'input_check_target_not_applicable')
        request.pop('target');request['source_sha256']='0'*64;self.assertEqual(dispatch(json.dumps(request))['diagnostics'][0]['code'],'source_digest_mismatch')
        for names,reason in [([], 'candidate_count'),(['test_capacity','test_capacity'],'duplicate_candidate'),(['missing'],'unknown_function'),([True],'invalid_identifier')]:
            with self.assertRaises(Invalid) as e:check_python_inputs(envelope(names=names))
            self.assertEqual(e.exception.code,reason)
        original=builtins.__import__
        def guarded(name,*args,**kwargs):
            if name=='sample_contract':raise AssertionError('source import')
            return original(name,*args,**kwargs)
        with patch('builtins.__import__',side_effect=guarded),patch('builtins.exec',side_effect=AssertionError('source exec')):
            self.assertEqual(check_python_inputs(raw),answer['report'])
