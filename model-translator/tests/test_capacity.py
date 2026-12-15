"""Independent source-level interval oracle; no production simulation engine."""
from collections import Counter
import copy
import importlib.metadata
import json
import operator
from pathlib import Path
import random
import sys
from types import ModuleType
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from compiler import compile_model, Invalid, digest
from port import dispatch
from test_equivalence import FixtureModel, FixtureAgent, FixtureCollector

SOURCE = (ROOT/'examples/capacity.json').read_text(encoding='utf-8')
OPS = {'add':operator.add, 'sub':operator.sub, 'lt':operator.lt, 'le':operator.le, 'eq':operator.eq, 'ge':operator.ge, 'gt':operator.gt}


def evaluate(node, state, params, tick):
    if type(node) is int:
        return node
    if 'state' in node:
        return state[node['state']]
    if 'param' in node:
        return params[node['param']]
    if 'clock' in node:
        return tick
    return OPS[node['op']](*(evaluate(a, state, params, tick) for a in node['args']))


def reference(source, parameters, steps):
    spec = json.loads(source)
    # Store half-open intervals as a list; expiry is interval filtering.
    active = []
    trace = [(0, {}, [])]
    for tick in range(1, steps+1):
        events = []
        def event(i, key, status, amount=0, until=None):
            events.append(dict(phase=i, tick=tick, key=key, status=status, amount=amount, until=until))
        for key, pool, holder, amount, start, end in sorted(active):
            if not start <= tick < end:
                event(None, key, 'EXPIRED', amount, end)
        active = [row for row in active if row[4] <= tick < row[5]]
        for i, rule in enumerate(spec['phases']):
            key = rule['key']
            h = rule['holder']; holder = (h['group'], h['index'])
            state = spec['groups'][h['group']]['initial']
            existing = next((row for row in active if row[0] == key), None)
            def ev(expr): return evaluate(expr, state, parameters, tick)
            if not ev(rule['when']):
                event(i, key, 'GUARD_FALSE')
            elif rule['kind'] == 'release':
                if existing is None:
                    event(i, key, 'NOT_ACTIVE')
                else:
                    active.remove(existing)
                    event(i, key, 'RELEASED', existing[3], existing[5])
            elif existing is not None:
                event(i, key, 'ALREADY_RESERVED')
            else:
                quantity, duration = ev(rule['amount']), ev(rule['duration'])
                pool = rule['pool']
                used = sum(row[3] for row in active if row[1] == pool)
                if quantity <= 0:
                    event(i, key, 'INVALID_AMOUNT')
                elif not 1 <= duration <= 10**9:
                    event(i, key, 'INVALID_DURATION')
                elif used + quantity > spec['capacities'][pool]['units']:
                    event(i, key, 'INSUFFICIENT_CAPACITY')
                else:
                    active.append((key, pool, holder, quantity, tick, tick+duration))
                    event(i, key, 'RESERVED', quantity, tick+duration)
        records = {key: dict(pool=pool, holder=h, amount=amount, start=start, until=end) for key,pool,h,amount,start,end in active}
        trace.append((tick, records, events))
    return trace


def generated(code, parameters, steps, native=False):
    ns = {}
    if native:
        exec(code, ns)
    else:
        fixture = ModuleType('mesa')
        fixture.Model, fixture.Agent, fixture.DataCollector = FixtureModel, FixtureAgent, FixtureCollector
        with patch.dict(sys.modules, {'mesa':fixture}), patch('importlib.metadata.version', return_value='3.5.2'):
            exec(code, ns)
    model = ns['CompiledModel'](parameters, 17)
    def snap():
        return model.logical_tick, copy.deepcopy(model.reservations), copy.deepcopy(model.capacity_outcomes)
    trace = [snap()]
    for _ in range(steps):
        model.step(); trace.append(snap())
    return trace, model


def cases():
    rng = random.Random(28054)
    for i in range(360):
        m = json.loads(SOURCE)
        m['capacities']['machine']['units'] = rng.randint(0, 6)
        m['capacities']['room'] = dict(units=rng.randint(0, 4), unit='seat')
        a,b,release = m['phases']
        b['duration'] = rng.randint(-1, 5)
        if i%2 == 0: b['when'] = {'op':'le','args':[{'clock':'tick'}, rng.randint(1, 12)]}
        c = dict(b, key='jobC', pool='room', source='synthetic#room', amount=rng.randint(-1, 5), duration=rng.randint(1, 4))
        m['phases'].append(c)
        if i%4 == 0:
            a['duration'] = {'op':'add','args':[{'param':'length'}, 10**9]}
        if i%3 == 0:
            a['when'] = {'op':'ge','args':[{'clock':'tick'}, 3]}
        if i%5 == 0:
            m['groups']['job']['initial']['enabled'] = 0
        if i%7 == 0:
            m['phases'].append(dict(release, source='synthetic#releaseB', key='jobB', holder=b['holder']))
        rng.shuffle(m['phases'])
        p = dict(length=rng.randint(-2, 5), quantity=rng.randint(-1, 6), early=rng.randint(1, 12))
        yield json.dumps(m), p


class CapacityTests(unittest.TestCase):
    def compare(self, source, p, steps, native=False):
        spec = json.loads(source)
        expected = reference(source, p, steps)
        actual, model = generated(compile_model(source)['code'],p,steps,native)
        self.assertEqual(actual,expected)
        self.assertEqual(model.time_unit,spec['time']['unit'])
        self.assertEqual(model.capacity_units,{k:v['unit'] for k,v in spec['capacities'].items()})
        reports = model.datacollector.model_vars
        self.assertEqual(reports['clock.tick.value'], list(range(steps+1)))
        for pool, info in spec['capacities'].items():
            used = [sum(r['amount'] for r in rows.values() if r['pool']==pool) for _,rows,_ in expected]
            self.assertTrue(all(0 <= q <= info['units'] for q in used))
            self.assertEqual(reports['capacity.'+pool+'.reserved'], used)
            self.assertEqual(reports['capacity.'+pool+'.available'], [info['units']-q for q in used])
        for tick, rows, _ in actual:
            self.assertTrue(all(r['start'] <= tick < r['until'] for r in rows.values()))
        return Counter(e['status'] for _,_,events in actual for e in events)

    def test_exact_expiry_and_early_release(self):
        p = {'length':2,'quantity':2,'early':4}
        actual, model = generated(compile_model(SOURCE)['code'],p,5)
        self.assertEqual([list(rows) for _,rows,_ in actual], [[], ['jobA'], ['jobA'], ['jobA'], [], ['jobA']])
        self.assertEqual(actual[3][2][0],dict(phase=None,tick=3,key='jobA',status='EXPIRED',amount=2,until=3))
        self.assertEqual(actual[4][2][-1]['status'],'RELEASED')
        self.assertEqual(model.datacollector.model_vars['capacity.machine.available'],[3,1,1,1,3,1])
        # A one-tick reservation expires before the next phase, and may be renewed.
        actual,_ = generated(compile_model(SOURCE)['code'],dict(p,length=1),2)
        self.assertEqual(actual[2][2][0]['status'],'EXPIRED')
        self.assertEqual(actual[2][1]['jobA']['start'],2)

    def test_release_reuse_in_same_tick_and_sorted_expiry(self):
        m=json.loads(SOURCE);a,b,r=m['phases'];r['when']={'op':'eq','args':[1,1]}
        m['phases']=[a,r,b]
        frames,_=generated(compile_model(json.dumps(m))['code'],m['parameters'],1)
        self.assertEqual([e['status'] for e in frames[1][2]],['RESERVED','RELEASED','RESERVED'])
        self.assertEqual(list(frames[1][1]),['jobB'])
        m['phases']=[dict(b,duration=1),dict(a,duration=1)]
        m['capacities']['machine']['units']=4
        frames,_=generated(compile_model(json.dumps(m))['code'],m['parameters'],2)
        self.assertEqual([e['key'] for e in frames[2][2][:2]],['jobA','jobB'])
        self.assertTrue(all(e['status']=='EXPIRED' for e in frames[2][2][:2]))

    def test_360_cases(self):
        outcomes=Counter()
        for i,(source,p) in enumerate(cases()):
            with self.subTest(case=i): outcomes.update(self.compare(source,p,12))
        self.assertEqual(set(outcomes),{'EXPIRED','RESERVED','RELEASED','NOT_ACTIVE','GUARD_FALSE','ALREADY_RESERVED','INVALID_AMOUNT','INVALID_DURATION','INSUFFICIENT_CAPACITY'})

    def test_rejected_inputs_and_source_map(self):
        result=compile_model(SOURCE)
        r=dict(protocol='model-translator-port/1',operation='compile',source=SOURCE,source_sha256=digest(SOURCE))
        self.assertEqual(dispatch(json.dumps(r))['result'],result)
        for i,row in enumerate(result['source_map']):
            self.assertEqual(result['code'].splitlines()[row['line_start']-1],f'def phase_{i}(m, p):')
        def bad(edit,code):
            m=json.loads(SOURCE);edit(m)
            with self.assertRaises(Invalid) as e: compile_model(json.dumps(m))
            self.assertEqual(e.exception.code,code)
        bad(lambda m:m['time'].update(unit=''),'unit_required')
        bad(lambda m:m['time'].update(step=2),'unsupported_fields')
        bad(lambda m:m['capacities']['machine'].update(units=-1),'capacity_range')
        bad(lambda m:m['capacities']['machine'].update(units=True),'capacity_range')
        bad(lambda m:m.update(capacities={}), 'capacity_map_size')
        bad(lambda m:m['phases'][0].update(pool='unknown'),'unknown_capacity_pool')
        bad(lambda m:m['phases'][0].update(duration=True),'expression_required')
        bad(lambda m:m['phases'][0].update(when={'op':'eq','args':[{'clock':'wall'},1]}),'unsupported_clock_reference')
        bad(lambda m:m['phases'][1].update(key='jobA'),'duplicate_reservation_key')
        bad(lambda m:m['phases'][2].update(key='unknown'),'unknown_reservation_key')
        bad(lambda m:m['phases'][2]['holder'].update(index=1),'reservation_holder_mismatch')
        bad(lambda m:m['phases'][0]['holder'].update(index=2),'unknown_agent_index')
        bad(lambda m:m['phases'][0].update(kind='queue'),'unsupported_phase')
        bad(lambda m:m['phases'].append(dict(kind='local',group='job',source='synthetic#bad',when={'op':'eq','args':[{'clock':'tick'},1]},set={'enabled':0})),'unsupported_clock_reference')

    def test_mixed_with_transaction_and_transfer(self):
        m=json.loads((ROOT/'examples/transaction.json').read_text())
        c=json.loads(SOURCE)
        m.update(schema='model-translator/4', time=c['time'], capacities=c['capacities'])
        m['parameters'].update(c['parameters']);m['groups'].update(c['groups'])
        m['phases'].insert(0,c['phases'][0]);m['phases'].extend(c['phases'][1:])
        m['phases'].append(dict(m['phases'][1]['legs'][0],kind='transfer',amount=1))
        frames,model=generated(compile_model(json.dumps(m))['code'],m['parameters'],2)
        self.assertEqual(model.groups['buyer'][0].state['cash'],1)
        self.assertEqual(model.transaction_outcomes[0]['status'],'INSUFFICIENT_RESOURCE')
        self.assertEqual(model.transfer_outcomes[0]['status'],'APPLIED')
        self.assertEqual(model.datacollector.model_vars['resource.cash'],[12,12,12])
        self.assertEqual(frames[2][1]['jobA']['start'],1)
        self.assertEqual(model.datacollector.model_vars['capacity.machine.available'],[3,1,1])

    def test_mutations(self):
        code=compile_model(SOURCE)['code'];p={'length':2,'quantity':2,'early':4}
        expected=reference(SOURCE,p,5)
        for old,new in [("record['until'] <= self.logical_tick","record['until'] < self.logical_tick"),('amount > m.capacity_available(pool)','amount > m.capacity_limits[pool]'),('m.reservations.pop(key)','m.reservations[key]'),('until = t + duration','until = t + duration + 1'),('self.logical_tick += 1','self.logical_tick += 2')]:
            self.assertIn(old,code)
            actual,_=generated(code.replace(old,new),p,5)
            self.assertNotEqual(actual,expected)

    def test_native_cases(self):
        try: installed=importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError: self.skipTest('native Mesa 3.5.2 not installed')
        if installed!='3.5.2': self.skipTest('exact native Mesa pin unavailable')
        for i,(source,p) in enumerate(cases()):
            with self.subTest(case=i): self.compare(source,p,12,native=True)
