"""Public synthetic tests of the bounded chronological interval lowering."""
import importlib.metadata
import json
from pathlib import Path
import random
import sys
import subprocess
import unittest
from compiler import compile_model, digest, Invalid
from interval_projection import project_intervals
from port import dispatch
from test_capacity import generated

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT/'examples/interval_requests.json').read_text(encoding='utf-8')


def reference(spec):
    # Independent offline interval-overlap calculation on each original slot.
    accepted = []
    outcomes = {}
    for row in spec['requests']:
        can = all(row['amount'] + sum(r['amount'] for r in accepted if r['pool']==row['pool'] and r['start']<=t<r['end']) <= spec['capacities'][row['pool']]['units'] for t in range(row['start'],row['end']))
        outcomes[row['id']] = 'RESERVED' if can else 'INSUFFICIENT_CAPACITY'
        if can:
            accepted.append(row)
    return outcomes, accepted


def run_case(source,native=False):
    p = project_intervals(source)
    code = compile_model(p['model_source'])['code']
    frames, model = generated(code, {'projection':1}, p['observation_steps'], native)
    events = {e['key']:e['status'] for _,_,events in frames for e in events if e['status'] not in ('GUARD_FALSE','EXPIRED')}
    attempts = [e for _,_,events in frames for e in events if e['status'] not in ('GUARD_FALSE','EXPIRED')]
    return p, frames, model, events, attempts


def cases():
    rng=random.Random(7071)
    for i in range(180):
        spec=json.loads(SOURCE)
        spec['capacities']={'a':{'units':rng.randint(0,5),'unit':'unit'},'b':{'units':rng.randint(0,5),'unit':'slot'}}
        spec['requests']=[]
        starts=sorted(rng.randint(0,9) for _ in range(10))
        for j,t in enumerate(starts):
            spec['requests'].append(dict(id=f'R{j}',source=f'synthetic#{i}-{j}',pool=rng.choice(['a','b']),amount=rng.randint(1,5),start=t,end=t+rng.randint(1,5)))
        yield json.dumps(spec)


class ProjectionTests(unittest.TestCase):
    def compare(self,source,native=False):
        spec=json.loads(source)
        projection,frames,model,outcomes,attempts=run_case(source,native)
        expected,accepted=reference(spec)
        self.assertEqual(outcomes,expected)
        self.assertEqual(len(attempts),len(spec['requests']))
        self.assertEqual([e['key'] for e in attempts],[r['id'] for r in spec['requests']])
        for tick,active,_ in frames[1:]:
            original_slot=tick-1
            keys={r['id'] for r in accepted if r['start']<=original_slot<r['end']}
            self.assertEqual(set(active),keys)
            for pool,info in spec['capacities'].items():
                use=sum(r['amount'] for r in accepted if r['id'] in keys and r['pool']==pool)
                self.assertEqual(model.datacollector.model_vars['capacity.'+pool+'.reserved'][tick],use)
                self.assertEqual(model.datacollector.model_vars['capacity.'+pool+'.available'][tick],info['units']-use)
        return outcomes

    def test_example_and_same_tick_order(self):
        self.assertEqual(self.compare(SOURCE),{'r1':'RESERVED','r2':'RESERVED','r3':'INSUFFICIENT_CAPACITY','r4':'RESERVED'})
        m=json.loads(SOURCE);m['requests'][1].update(start=0,end=4);m['requests'][2].update(start=0,end=4)
        self.assertEqual(self.compare(json.dumps(m))['r3'],'INSUFFICIENT_CAPACITY')

    def test_180_cases(self):
        for i,source in enumerate(cases()):
            with self.subTest(case=i): self.compare(source)

    def test_port_and_provenance(self):
        p=project_intervals(SOURCE)
        self.assertEqual(p,project_intervals(SOURCE))
        self.assertEqual(p['source_sha256'],digest(SOURCE))
        self.assertEqual(p['model_source_sha256'],digest(p['model_source']))
        request=dict(protocol='model-translator-port/1',operation='compile_intervals',source=SOURCE,source_sha256=digest(SOURCE))
        response=dispatch(json.dumps(request));self.assertEqual(response['status'],'COMPILED');self.assertFalse(response['accepted'])
        self.assertEqual(response['projection'],p);self.assertEqual(response['result'],compile_model(p['model_source']))
        for i,row in enumerate(p['mapping']):
            self.assertEqual(row['source_locator'],response['result']['source_map'][i]['source_locator'])
            self.assertEqual(row['attempt_tick'],row['original_start']+1)
        proc=subprocess.run([sys.executable,str(ROOT/'port.py'),'compile_intervals'],input=SOURCE,text=True,capture_output=True,check=True)
        self.assertEqual(json.loads(proc.stdout),response)
        request['source_sha256']='0'*64;self.assertEqual(dispatch(json.dumps(request))['status'],'REJECTED')

    def test_refuses_outside_subset(self):
        def bad(edit,reason):
            m=json.loads(SOURCE);edit(m)
            with self.assertRaises(Invalid) as e: project_intervals(json.dumps(m))
            self.assertEqual(e.exception.code,reason)
        bad(lambda m:m['requests'][1].update(id='r1'),'duplicate_request')
        bad(lambda m:m['requests'][2].update(start=1),'nonchronological_requests')
        bad(lambda m:m['requests'][0].update(start=-1),'invalid_interval')
        bad(lambda m:m['requests'][0].update(end=0),'invalid_interval')
        bad(lambda m:m['requests'][0].update(amount=0),'positive_amount_required')
        bad(lambda m:m['requests'][0].update(amount=True),'integer_required')
        bad(lambda m:m['requests'][0].update(pool='missing'),'unknown_capacity_pool')
        bad(lambda m:m['requests'][0].update(other_pool='b'),'unsupported_fields')
        bad(lambda m:m['capacities']['pool'].update(calendar=[]),'unsupported_fields')
        bad(lambda m:m['requests'][0].update(source=''),'source_locator_required')
        bad(lambda m:m.update(requests=[]),'request_count')
        bad(lambda m:m.update(releases=[]),'unsupported_fields')

    def test_native_cases(self):
        try: version=importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError: self.skipTest('native Mesa 3.5.2 not installed')
        if version!='3.5.2': self.skipTest('exact native Mesa pin unavailable')
        for i,source in enumerate(cases()):
            with self.subTest(case=i):self.compare(source,True)
