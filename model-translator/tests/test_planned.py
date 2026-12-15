"""Independent slot oracle for planned capacity, using native or fixture Mesa."""
from collections import Counter
import copy
import importlib.metadata
from itertools import groupby
import json
from pathlib import Path
import random
import subprocess
import sys
from types import ModuleType
import unittest
from unittest.mock import patch
from compiler import compile_model, digest, Invalid
from interval_projection import project_intervals
from port import dispatch
from test_equivalence import FixtureModel, FixtureCollector

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT/'examples/planned_requests.json').read_text(encoding='utf-8')


def reference(spec):
    # Independent, deliberately slow per-slot calculation, not endpoint sweep.
    booked, outcomes, works = [], [], set()
    frames = [(None, [], [])]
    for at, batch in groupby(enumerate(spec['requests']), key=lambda x:x[1]['submitted']):
        for i, r in batch:
            status, blocked = 'RESERVED', None
            if r['work'] in works:
                status = 'WORK_ALREADY_RESERVED'
            else:
                for need in sorted(r['needs'], key=lambda n:n['pool']):
                    pool, amount = need['pool'], need['amount']
                    if any(sum(b['amount'] for b in booked if b['pool']==pool and b['start']<=slot<b['end'])+amount > spec['capacities'][pool]['units'] for slot in range(r['start'],r['end'])):
                        status, blocked = 'INSUFFICIENT_CAPACITY', pool
                        break
            if status == 'RESERVED':
                works.add(r['work'])
                booked += [dict(request=r['id'],work=r['work'],pool=n['pool'],start=r['start'],end=r['end'],amount=n['amount']) for n in r['needs']]
            outcomes.append(dict(phase=i,request=r['id'],work=r['work'],submitted=at,status=status,blocked_pool=blocked))
        frames.append((at,copy.deepcopy(booked),copy.deepcopy(outcomes)))
    return frames


def run_case(source,native=False):
    p=project_intervals(source);result=compile_model(p['model_source']);ns={}
    if native:
        exec(result['code'],ns)
    else:
        fixture=ModuleType('mesa');fixture.Model=FixtureModel;fixture.DataCollector=FixtureCollector
        with patch.dict(sys.modules,{'mesa':fixture}),patch('importlib.metadata.version',return_value='3.5.2'):
            exec(result['code'],ns)
    model=ns['CompiledModel']({},17)
    frames=[]
    def snap(): frames.append(copy.deepcopy((model.decision_time,model.bookings,model.outcomes)))
    snap()
    for _ in range(p['observation_steps']):
        model.step();snap()
    return p,result,frames,model


def cases():
    rng=random.Random(7072)
    for i in range(240):
        m=json.loads(SOURCE)
        m['capacities']={k:dict(units=rng.randint(0,6),unit='slot') for k in ('a','b','c')}
        m['requests']=[]
        at=0
        for j in range(12):
            at+=rng.randint(0,2)
            start=rng.randint(0,12)
            needs=[dict(pool=k,amount=rng.randint(1,5)) for k in rng.sample(['a','b','c'],rng.randint(1,3))]
            m['requests'].append(dict(id=f'R{j}',work=f'W{rng.randint(0,8)}',source=f'synthetic#{i}-{j}',submitted=at,start=start,end=start+rng.randint(1,6),needs=needs))
        yield json.dumps(m)


class PlannedTests(unittest.TestCase):
    def compare(self,source,native=False):
        spec=json.loads(source);p,result,frames,model=run_case(source,native)
        self.assertEqual(frames,reference(spec))
        self.assertFalse(model.running)
        self.assertEqual([r['request'] for r in model.outcomes],[r['id'] for r in spec['requests']])
        self.assertEqual(p['observation_steps'],len(frames)-1)
        self.assertEqual(model.datacollector.model_vars['booking.decision_time'],[f[0] for f in frames])
        self.assertEqual(model.datacollector.model_vars['booking.accepted'],[sum(r['status']=='RESERVED' for r in f[2]) for f in frames])
        self.assertEqual(model.datacollector.model_vars['booking.rejected'],[sum(r['status']!='RESERVED' for r in f[2]) for f in frames])
        for pool,info in spec['capacities'].items():
            for slot in range(max(r['end'] for r in spec['requests'])+1):
                q=sum(b['amount'] for b in frames[-1][1] if b['pool']==pool and b['start']<=slot<b['end'])
                self.assertEqual(model.planned_reserved(pool,slot),q)
                self.assertLessEqual(q,info['units'])
        before=copy.deepcopy((model.bookings,model.outcomes,model.datacollector.model_vars))
        model.step()
        self.assertEqual((model.bookings,model.outcomes,model.datacollector.model_vars),before)
        return model

    def test_future_order_atomic_and_retry(self):
        model=self.compare(SOURCE)
        self.assertEqual([(r['status'],r['blocked_pool']) for r in model.outcomes],[('RESERVED',None),('INSUFFICIENT_CAPACITY','equipment'),('RESERVED',None),('WORK_ALREADY_RESERVED',None)])
        self.assertEqual([r['request'] for r in model.bookings],['r1','r3','r3'])
        self.assertEqual(model.planned_reserved('equipment',5),2)
        self.assertEqual(model.planned_reserved('team',5),0)
        self.assertEqual(model.planned_reserved('team',4),1)

    def test_atomic_secondary_pool_and_tie_order(self):
        m=json.loads(SOURCE);r=m['requests'];r[0].update(needs=[dict(pool='team',amount=1)]);r[1]['needs'].reverse();r[1]['submitted']=0
        model=self.compare(json.dumps(m))
        self.assertEqual(model.outcomes[1]['blocked_pool'],'team')
        self.assertNotIn('r2',[r['request'] for r in model.bookings])
        self.assertEqual(model.outcomes[2]['status'],'RESERVED')

    def test_large_horizon_without_tick_loop(self):
        m=json.loads(SOURCE);m['requests'][0].update(submitted=0,start=999999990,end=1000000000)
        for i,r in enumerate(m['requests'][1:],1): r['submitted']=999999999
        p,_,frames,model=run_case(json.dumps(m))
        self.assertEqual(p['observation_steps'],2)
        self.assertEqual(len(frames),3)
        self.assertEqual(model.planned_reserved('equipment',999999999),2)
        self.assertEqual(model.planned_reserved('equipment',1000000000),0)

    def test_240_cases(self):
        counts=Counter()
        for i,source in enumerate(cases()):
            with self.subTest(case=i):counts.update(r['status'] for r in self.compare(source).outcomes)
        self.assertEqual(sum(counts.values()),2880)
        self.assertEqual(set(counts),{'RESERVED','INSUFFICIENT_CAPACITY','WORK_ALREADY_RESERVED'})

    def test_port_and_provenance(self):
        p=project_intervals(SOURCE);r=compile_model(p['model_source'])
        self.assertEqual(p,project_intervals(SOURCE));self.assertEqual(p['source_sha256'],digest(SOURCE));self.assertEqual(p['model_source_sha256'],digest(p['model_source']))
        req=dict(protocol='model-translator-port/1',operation='compile_intervals',source=SOURCE,source_sha256=digest(SOURCE))
        response=dispatch(json.dumps(req));self.assertEqual(response['projection'],p);self.assertEqual(response['result'],r);self.assertFalse(response['accepted'])
        for i,row in enumerate(p['mapping']):
            self.assertEqual(row['source_locator'],r['source_map'][i]['source_locator'])
            self.assertEqual(r['code'].splitlines()[r['source_map'][i]['line_start']-1],f'def phase_{i}(m):')
        proc=subprocess.run([sys.executable,str(ROOT/'port.py'),'compile_intervals'],input=SOURCE,text=True,capture_output=True,check=True)
        self.assertEqual(json.loads(proc.stdout),response)

    def test_rejected_inputs(self):
        def bad(edit,code):
            m=json.loads(SOURCE);edit(m)
            with self.assertRaises(Invalid) as e:project_intervals(json.dumps(m))
            self.assertEqual(e.exception.code,code)
        bad(lambda m:m['requests'][1].update(id='r1'),'duplicate_request')
        bad(lambda m:m['requests'][2].update(submitted=0),'nonchronological_submissions')
        bad(lambda m:m['requests'][0].update(submitted=-1),'negative_submission')
        bad(lambda m:m['requests'][0].update(submitted=True),'integer_required')
        bad(lambda m:m['requests'][0].update(start=-1),'invalid_interval')
        bad(lambda m:m['requests'][0].update(end=5),'invalid_interval')
        bad(lambda m:m['requests'][0].update(needs=[]),'need_count')
        bad(lambda m:m['requests'][0]['needs'].append(m['requests'][0]['needs'][0]),'duplicate_pool')
        bad(lambda m:m['requests'][0]['needs'][0].update(amount=0),'positive_amount_required')
        bad(lambda m:m['requests'][0]['needs'][0].update(pool='unknown'),'unknown_capacity_pool')
        bad(lambda m:m['requests'][0]['needs'][0].update(start=1),'unsupported_fields')
        bad(lambda m:m['requests'][0].update(source=''),'source_locator_required')
        bad(lambda m:m['capacities']['team'].update(calendar=[]),'unsupported_fields')
        bad(lambda m:m['time'].update(decision_unit=''),'unit_required')
        bad(lambda m:m.update(releases=[]),'unsupported_fields')

    def test_mutations(self):
        original=compile_model
        mutations=[
            ("max(start, row['start'])", "max(start, row['start']-1)"),
            ("if work in self.accepted_works:","if False:"),
            ("if used > self.capacity_limits[pool]:","if used >= self.capacity_limits[pool]:"),
            ("self.bookings.extend(rows)","self.bookings.extend(rows[:1])"),
        ]
        for old,new in mutations:
            def altered(source):
                result=original(source)
                self.assertIn(old,result['code'])
                result['code']=result['code'].replace(old,new)
                return result
            with patch(__name__+'.compile_model',side_effect=altered):
                _,_,actual,_=run_case(SOURCE)
            self.assertNotEqual(actual,reference(json.loads(SOURCE)),old)

    def test_native_cases(self):
        try: version=importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError: self.skipTest('native Mesa 3.5.2 not installed')
        if version!='3.5.2':self.skipTest('exact native Mesa pin unavailable')
        for i,source in enumerate(cases()):
            with self.subTest(case=i):self.compare(source,True)
