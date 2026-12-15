"""Catalog decisions must match individual extraction, without executing input."""
import builtins
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

from compiler import Invalid, digest, compile_model
from port import dispatch
from python_catalog import SCHEMA, inspect_python, encode_selected
from python_projection import extract_python
from test_python_projection import SOURCE

ROOT = Path(__file__).resolve().parents[1]
PREFIX = SOURCE[:SOURCE.index('def scenario():')]
BODY = SOURCE[SOURCE.index('def scenario():'):]
MIXED = PREFIX + BODY.replace('def scenario():','def test_good():',1) + '''

def test_bad():
    z = setup()
    z.reserve('x', (ResourceNeed('a',1),), 0, 1)
    for i in range(2):
        pass


def test_good_again():
    z = setup()
    z.reserve('one', (ResourceNeed('a',1),), 0, 1)
    assert len(z.reservations) == 1
'''


def envelope(source=MIXED, functions=None):
    return json.dumps(dict(schema=SCHEMA,module='example_capacity',source_name='mixed.py',planned_unit='slot',python=source,functions=[] if functions is None else functions))


class CatalogTests(unittest.TestCase):
    def test_automatic_discovery_and_isolated_rejection(self):
        raw=envelope();r=inspect_python(raw)
        self.assertEqual(r,inspect_python(raw))
        self.assertEqual(r['totals'],dict(candidates=3,projectable=2,needs_review=1,requests=5,checks=3))
        self.assertEqual([x['function'] for x in r['candidates']],['test_good','test_bad','test_good_again'])
        self.assertEqual([x['status'] for x in r['candidates']],['PROJECTABLE','NEEDS_REVIEW','PROJECTABLE'])
        self.assertEqual(r['diagnostic_categories'],{'CONTROL_FLOW':1})
        self.assertEqual(r['diagnostic_codes'],{'unsupported_statement':1})
        self.assertEqual([x['function'] for x in r['not_assessed']],['resource','setup','bundle'])
        self.assertEqual(r['source_sha256'],digest(raw));self.assertEqual(r['python_sha256'],digest(MIXED))
        self.assertFalse(r['compiled']);self.assertFalse(r['source_executed'])
        self.assertNotIn('compile_source_sha256',r['candidates'][1])
        self.assertEqual(r['candidates'][1]['diagnostic']['path'],f'$.python:L{MIXED.splitlines().index("    for i in range(2):")+1}')

    def test_catalog_matches_single_function_and_codegen(self):
        raw=envelope();r=inspect_python(raw)
        for row in r['candidates']:
            text=encode_selected(json.loads(raw),row['function'])
            if row['status']=='NEEDS_REVIEW':
                with self.assertRaises(Invalid) as e:extract_python(text)
                self.assertEqual((row['diagnostic']['path'],row['diagnostic']['code']),(e.exception.path,e.exception.code))
            else:
                e=extract_python(text)
                self.assertEqual(row['compile_source_sha256'],digest(text))
                self.assertEqual(row['structured_source_sha256'],e['structured_source_sha256'])
                self.assertEqual(row['model_source_sha256'],e['projection']['model_source_sha256'])
                self.assertEqual(row['request_count'],len(e['expectations']))
                self.assertEqual(row['check_count'],len(e['checks']))
                result=compile_model(e['projection']['model_source'])
                self.assertEqual(result['source_sha256'],row['model_source_sha256'])

    def test_explicit_selection_and_rejection(self):
        r=inspect_python(envelope(functions=['test_good_again','test_good']))
        self.assertEqual(r['selection'],'EXPLICIT')
        self.assertEqual([x['function'] for x in r['candidates']],['test_good_again','test_good'])
        self.assertIn('test_bad',[x['function'] for x in r['not_assessed']])
        self.assertEqual(inspect_python(envelope(SOURCE,['scenario']))['totals']['projectable'],1)
        for raw,reason in [(envelope(functions=['test_good','test_good']),'duplicate_candidate'),(envelope(functions=['missing']),'unknown_function'),(envelope(functions=[True]),'invalid_identifier'),(envelope(functions=['test_good']*65),'candidate_count'),(envelope(SOURCE),'candidate_count'),(envelope(MIXED+'\nopen("forbidden", "w")\n'),'unsupported_module_statement')]:
            with self.subTest(reason=reason):
                with self.assertRaises(Invalid) as e:inspect_python(raw)
                self.assertEqual(e.exception.code,reason)

    def test_per_candidate_evaluation_budget(self):
        source=PREFIX+'''\n\ndef recursive():\n    return recursive()\n\ndef test_limit():\n    z = recursive()\n'''+BODY.replace('def scenario():','def test_after():',1)
        r=inspect_python(envelope(source))
        self.assertEqual(r['candidates'][0]['diagnostic']['code'],'static_evaluation_limit')
        self.assertEqual(r['candidates'][1]['status'],'PROJECTABLE')

    def test_port_and_no_execution(self):
        raw=envelope();req=dict(protocol='model-translator-port/1',operation='inspect_python',source=raw,source_sha256=digest(raw))
        expected=dispatch(json.dumps(req));self.assertEqual(expected['status'],'INSPECTED');self.assertFalse(expected['accepted']);self.assertNotIn('result',expected)
        proc=subprocess.run([sys.executable,str(ROOT/'port.py'),'inspect_python'],input=raw,text=True,capture_output=True,check=True)
        self.assertEqual(json.loads(proc.stdout),expected)
        req['target']='mesa';self.assertEqual(dispatch(json.dumps(req))['diagnostics'][0]['code'],'inspection_target_not_applicable')
        req.pop('target');req['source_sha256']='0'*64;self.assertEqual(dispatch(json.dumps(req))['diagnostics'][0]['code'],'source_digest_mismatch')
        original=builtins.__import__
        def guarded(name,*args,**kwargs):
            if name=='example_capacity':raise AssertionError('source import')
            return original(name,*args,**kwargs)
        with patch('builtins.__import__',side_effect=guarded),patch('builtins.exec',side_effect=AssertionError('source exec')):
            self.assertEqual(inspect_python(raw),expected['catalog'])


if __name__=='__main__':unittest.main()
