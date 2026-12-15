"""Static importer witnesses; actual source module is never executed."""
import importlib.metadata
import builtins
import json
from pathlib import Path
import random
import subprocess
import sys
import unittest
from unittest.mock import patch

from compiler import compile_model, digest, Invalid
from python_projection import extract_python, SCHEMA
from port import dispatch
from test_planned import run_case, reference

ROOT=Path(__file__).resolve().parents[1]
SOURCE=(ROOT/'examples/capacity_fixture.py').read_text(encoding='utf-8')


def envelope(source=SOURCE, function='scenario', module='example_capacity', name='synthetic.py'):
    return json.dumps(dict(schema=SCHEMA,module=module,source_name=name,function=function,planned_unit='slot',python=source))


def check_extraction(raw, native=False):
    extraction=extract_python(raw)
    p,result,frames,model=run_case(extraction['structured_source'],native)
    assert p==extraction['projection']
    assert frames==reference(json.loads(extraction['structured_source']))
    assert [(x['request'],x['status']) for x in model.outcomes]==[(x['request'],x['status']) for x in extraction['expectations']]
    for check in extraction['checks']:
        count=check['after_requests']
        if check['kind']=='reservation_count': assert len(frames[count][1])==check['expected']
        else: assert frames[count][1]==frames[check['baseline_after_requests']][1]
    return extraction,frames,model


class PythonProjectionTests(unittest.TestCase):
    def test_exact_fixture(self):
        e,frames,m=check_extraction(envelope())
        self.assertFalse(e['source_executed']);self.assertEqual(len(m.bookings),3)
        self.assertEqual([x['kind'] for x in e['checks']],['snapshot_unchanged','reservation_count'])
        self.assertEqual([x['status'] for x in e['expectations']],['RESERVED','INSUFFICIENT_CAPACITY','RESERVED','WORK_ALREADY_RESERVED'])
        self.assertEqual([x['owner'] for x in e['resource_context']],['operator','operator'])
        self.assertEqual(e['python_sha256'],digest(SOURCE))
        for req in json.loads(e['structured_source'])['requests']:
            start=int(req['source'].split('#L')[1].split('-')[0]);self.assertIn('z.reserve(',SOURCE.splitlines()[start-1])

    def test_120_generated_sources(self):
        rng=random.Random(7074)
        for i in range(120):
            # Different hand-written syntax/aliases and quantities, not an execution of the source.
            cap=rng.randint(1,5); amount=rng.randint(1,cap); start=rng.randint(0,9); end=start+rng.randint(1,5)
            source=SOURCE[:SOURCE.index('def scenario():')].replace("from example_capacity import CapacityLedger,", "from example_capacity import CapacityLedger as Book,").replace('return CapacityLedger(', 'return Book(').replace("resource('a')",f"resource('a', {cap})")
            source+=f"def scenario():\n    q = setup()\n    q.reserve('x', bundle({amount}, False), {start}, {end})\n    q.reserve('y', (ResourceNeed('a',1),), {end}, {end+1})\n    assert len(q.reservations) == 2\n"
            with self.subTest(case=i):
                e,_,m=check_extraction(envelope(source));self.assertEqual(m.bookings[0]['amount'],amount);self.assertEqual(m.bookings[0]['start'],start);self.assertEqual(json.loads(e['structured_source'])['capacities']['a']['units'],cap)

    def test_port_and_determinism(self):
        raw=envelope();e=extract_python(raw);self.assertEqual(e,extract_python(raw))
        req=dict(protocol='model-translator-port/1',operation='compile_python',source=raw,source_sha256=digest(raw))
        answer=dispatch(json.dumps(req));self.assertEqual(answer['extraction'],e);self.assertEqual(answer['result'],compile_model(e['projection']['model_source']));self.assertFalse(answer['accepted'])
        proc=subprocess.run([sys.executable,str(ROOT/'port.py'),'compile_python'],input=raw,text=True,capture_output=True,check=True);self.assertEqual(json.loads(proc.stdout),answer)
        req['source_sha256']='0'*64;self.assertEqual(dispatch(json.dumps(req))['status'],'REJECTED')

    def test_no_source_execution_and_refusal(self):
        def bad(source,code,**kw):
            with self.assertRaises(Invalid) as e:extract_python(envelope(source,**kw))
            self.assertEqual(e.exception.code,code);self.assertTrue(e.exception.path.startswith('$'))
        bad(SOURCE+'\nopen("forbidden", "w")\n','unsupported_module_statement')
        bad(SOURCE.replace('z = setup()', 'z = __import__("os").system("echo x")'),'unsupported_expression')
        bad(SOURCE.replace('z = setup()', 'z = setup(unknown)'),'unresolved_name')
        bad(SOURCE.replace('z = setup()', 'z = setup()\n    z = setup()'),'unsupported_observation')
        bad(SOURCE.replace('assert len(z.reservations) == 3','assert z.reserve("bad", (), 0, 1)'),'unsupported_assertion')
        bad(SOURCE.replace("match='WORK_ALREADY_RESERVED'", "match='.*'"),'unsupported_expected_exception')
        bad(SOURCE.replace('with pytest.raises(CapacityBlocked', 'with pytest.raises(ValueError'),'unsupported_exception_block')
        bad(SOURCE.replace('def scenario():','@decorator\ndef scenario():'),'unsupported_selected_function')
        bad(SOURCE.replace('def setup():','@decorator\ndef setup():'),'unsupported_helper_signature')
        bad(SOURCE.replace('def setup():','def setup():\n    setup()'),'unsupported_helper_statement')
        bad(SOURCE.replace("return CapacityLedger({'a': resource('a'), 'b': resource('b', 1)})", 'return setup()'),'static_evaluation_limit')
        bad(SOURCE.replace("(ResourceNeed('b',1),)","(ResourceNeed('b',True),)"),'capacity_units_required')
        bad(SOURCE.replace("0, 7)","7, 0)"),'invalid_interval')
        bad(SOURCE.replace('from example_capacity import','from unknown_module import'),'unsupported_expression')
        bad(SOURCE+'\ndef setup():\n    pass\n','ambiguous_module_binding')
        bad(SOURCE,'unknown_function',function='missing')
        bad(SOURCE.replace('return CapacityLedger(', 'return arbitrary('),'unsupported_expression')
        bad(SOURCE.replace("z.reserve('later'", "z.cancel('later'",1),'unsupported_ledger_operation')
        bad(SOURCE.replace('    before = deepcopy(z.snapshot())','    for i in range(5):\n        pass'),'unsupported_statement')
        # Imported names are never resolved by importing the supplied module.
        original_import=builtins.__import__
        def guarded_import(name,*args,**kwargs):
            if name=='example_capacity': raise AssertionError('source import')
            return original_import(name,*args,**kwargs)
        with patch('builtins.__import__',side_effect=guarded_import), patch('builtins.exec',side_effect=AssertionError('source exec')):
            self.assertEqual(len(extract_python(envelope())['expectations']),4)

    def test_expectations_are_not_model_decisions(self):
        source=SOURCE.replace("match='RESOURCE_CAPACITY_EXCEEDED'", "match='WORK_ALREADY_RESERVED'")
        a=extract_python(envelope(SOURCE));b=extract_python(envelope(source));self.assertEqual(a['structured_source'],b['structured_source']);self.assertNotEqual(a['expectations'],b['expectations'])
        with self.assertRaises(AssertionError):check_extraction(envelope(source))

    def test_native_fixture(self):
        try:version=importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError:self.skipTest('native Mesa 3.5.2 not installed')
        if version!='3.5.2':self.skipTest('exact native Mesa pin unavailable')
        check_extraction(envelope(),True)
