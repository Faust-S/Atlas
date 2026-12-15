"""Source-level bundle oracle; fixture Mesa is not native qualification."""
from collections import Counter
import copy
import importlib.metadata
import json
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
from test_transfers import value

SOURCE = (ROOT/'examples/transaction.json').read_text(encoding='utf-8')


def reference(source, parameters, steps):
    spec = json.loads(source)
    state = {(g, i, k): v for g, info in spec['groups'].items() for i in range(info['count']) for k, v in info['initial'].items()}
    trace = [(state.copy(), [])]
    for _ in range(steps):
        outcomes = []
        for phase, rule in enumerate(spec['phases']):
            old = state.copy()
            plan = []
            status, failed = 'APPLIED', None
            for j, leg in enumerate(rule['legs']):
                a = (leg['from']['group'], leg['from']['index'])
                b = (leg['to']['group'], leg['to']['index'])
                s = {k: v for (g, i, k), v in old.items() if (g, i) == a}
                r = {k: v for (g, i, k), v in old.items() if (g, i) == b}
                if not value(leg['when'], s, r, parameters):
                    status, failed = 'GUARD_FALSE', j
                    break
                q = value(leg['amount'], s, r, parameters)
                if q <= 0:
                    status, failed = 'INVALID_AMOUNT', j
                    break
                plan.append((a+(leg['resource'],), b+(leg['resource'],), q))
            if failed is None:
                # Check each prefix against opening funds, never against net balances.
                for j, (a, _, _) in enumerate(plan):
                    if sum(q for x, _, q in plan[:j+1] if x == a) > old[a]:
                        status, failed = 'INSUFFICIENT_RESOURCE', j
                        break
            if failed is None:
                state = {k: v + sum(q for _, b, q in plan if b == k) - sum(q for a, _, q in plan if a == k) for k, v in old.items()}
            outcomes.append(dict(phase=phase, status=status, failed_leg=failed, amounts=[q for _, _, q in plan] if failed is None else []))
        trace.append((state.copy(), outcomes))
    return trace


def generated(code, parameters, steps, native=False):
    ns = {}
    if native:
        exec(code, ns)
    else:
        fixture = ModuleType('mesa')
        fixture.Model, fixture.Agent, fixture.DataCollector = FixtureModel, FixtureAgent, FixtureCollector
        with patch.dict(sys.modules, {'mesa': fixture}), patch('importlib.metadata.version', return_value='3.5.2'):
            exec(code, ns)
    model = ns['CompiledModel'](parameters, 17)
    def snap():
        return ({(g, i, k): v for g, agents in model.groups.items() for i, a in enumerate(agents) for k, v in a.state.items()}, copy.deepcopy(model.transaction_outcomes))
    trace = [snap()]
    for _ in range(steps):
        model.step()
        trace.append(snap())
    return trace, model.datacollector.model_vars


def cases():
    rng = random.Random(49217)
    for i in range(400):
        m = json.loads(SOURCE)
        for g in m['groups'].values():
            for k in g['initial']:
                g['initial'][k] = rng.randint(0, 20)
        p = {k: rng.randint(-2, 12) for k in m['parameters']}
        legs = m['phases'][0]['legs']
        if i % 3 == 0:
            legs[1]['when'] = {'op':'lt','args':[{'receiver':'goods'}, 7]}
        if i % 4 == 0:
            legs[2]['amount'] = {'op':'sub','args':[{'state':'cash'}, {'param':'price'}]}
        if i % 5 == 0:
            legs.append(dict(legs[0], **{'source':'synthetic#reverse', 'from':legs[0]['to'], 'to':legs[0]['from'], 'amount':1}))
        rng.shuffle(legs)
        m['phases'].append(copy.deepcopy(m['phases'][0]))
        m['phases'][1]['legs'].reverse()
        yield json.dumps(m), p


class TransactionTests(unittest.TestCase):
    def compare(self, source, p, steps, native=False):
        expected = reference(source, p, steps)
        actual, reports = generated(compile_model(source)['code'], p, steps, native)
        self.assertEqual(actual, expected)
        for resource in json.loads(source)['resources']:
            total = sum(v for (_, _, k), v in expected[0][0].items() if k == resource)
            self.assertEqual(reports['resource.'+resource], [total]*(steps+1))
            self.assertTrue(all(v >= 0 for state, _ in actual for (_, _, k), v in state.items() if k == resource))
        return Counter(e['status'] for _, events in actual for e in events)

    def test_hand_calculated(self):
        code = compile_model(SOURCE)['code']
        frames, _ = generated(code, {'price':7,'quantity':3,'fee':2}, 1)
        self.assertEqual(frames[1][0], {('buyer',0,'cash'):3, ('buyer',0,'goods'):3, ('seller',0,'cash'):7, ('seller',0,'goods'):5, ('carrier',0,'cash'):2})
        self.assertEqual(frames[1][1], [dict(phase=0,status='APPLIED',failed_leg=None,amounts=[7,3,2])])
        for p, failed, status in [({'price':7,'quantity':3,'fee':6},2,'INSUFFICIENT_RESOURCE'),({'price':7,'quantity':9,'fee':2},1,'INSUFFICIENT_RESOURCE'),({'price':7,'quantity':0,'fee':2},1,'INVALID_AMOUNT')]:
            frames, _ = generated(code,p,1)
            self.assertEqual(frames[1][0],frames[0][0])
            self.assertEqual(frames[1][1],[dict(phase=0,status=status,failed_leg=failed,amounts=[])])
        frames, _ = generated(code, {'price':10,'quantity':8,'fee':2},1)
        self.assertEqual(frames[1][0][('buyer',0,'cash')],0)
        self.assertEqual(frames[1][0][('seller',0,'goods')],0)

    def test_gross_funding_and_prestate(self):
        m = json.loads(SOURCE)
        legs = m['phases'][0]['legs']
        legs[2].update({'from':{'group':'seller','index':0}})
        p = m['parameters']
        frames, _ = generated(compile_model(json.dumps(m))['code'],p,1)
        self.assertEqual(frames[1][0],frames[0][0])
        self.assertEqual(frames[1][1][0]['failed_leg'],2)
        legs[2].update({'from':{'group':'buyer','index':0},'when':{'op':'eq','args':[{'state':'cash'},12]}})
        frames, _ = generated(compile_model(json.dumps(m))['code'],p,1)
        self.assertEqual(frames[1][1][0]['status'],'APPLIED')
        legs[2]['when']['args'][1] = 5
        frames, _ = generated(compile_model(json.dumps(m))['code'],p,1)
        self.assertEqual(frames[1][0],frames[0][0])
        self.assertEqual(frames[1][1][0]['status'],'GUARD_FALSE')

    def test_finite_cases(self):
        coverage = Counter()
        for i, (source,p) in enumerate(cases()):
            with self.subTest(case=i): coverage.update(self.compare(source,p,6))
        self.assertEqual(set(coverage),{'APPLIED','GUARD_FALSE','INVALID_AMOUNT','INSUFFICIENT_RESOURCE'})
        self.assertEqual(sum(coverage.values()),4800)

    def test_schema_and_provenance(self):
        result = compile_model(SOURCE)
        phase = result['source_map'][0]
        self.assertEqual(len(phase['legs']),3)
        for i, row in enumerate(phase['legs']):
            self.assertIn(f"return ('GUARD_FALSE', {i}, [])", '\n'.join(result['code'].splitlines()[row['line_start']-1:row['line_end']]))
        r = dict(protocol='model-translator-port/1',operation='compile',source=SOURCE,source_sha256=digest(SOURCE))
        self.assertEqual(dispatch(json.dumps(r))['result'],result)
        def bad(edit, reason):
            m = json.loads(SOURCE); edit(m)
            with self.assertRaises(Invalid) as e: compile_model(json.dumps(m))
            self.assertEqual(e.exception.code,reason)
        bad(lambda m:m.update(schema='model-translator/2'),'unsupported_phase')
        bad(lambda m:m['phases'][0].update(legs=[]),'transaction_leg_count')
        bad(lambda m:m['phases'][0].update(legs=m['phases'][0]['legs']*11),'transaction_leg_count')
        bad(lambda m:m['phases'][0]['legs'][0].update(source=''),'source_locator_required')
        bad(lambda m:m['phases'][0]['legs'][0].update(approval=True),'unsupported_fields')
        bad(lambda m:m['phases'][0]['legs'][0].update(amount={'receiver':'missing'}),'unknown_reference')
        bad(lambda m:m['phases'][0]['legs'][0].update(to=m['phases'][0]['legs'][0]['from']),'same_endpoint')
        bad(lambda m:m['phases'][0]['legs'][0].update(resource='unknown'),'unknown_resource')

    def test_mixed_phases(self):
        m = json.loads(SOURCE)
        m['groups']['buyer']['initial']['enabled'] = 0
        m['phases'][0]['legs'][0]['when'] = {'op':'eq','args':[{'state':'enabled'},1]}
        m['phases'].insert(0, {'kind':'local','source':'synthetic#enable','group':'buyer','when':{'op':'eq','args':[1,1]},'set':{'enabled':1}})
        m['phases'].append(dict(m['phases'][1]['legs'][0], kind='transfer', amount=1))
        frames, reports = generated(compile_model(json.dumps(m))['code'],m['parameters'],2)
        self.assertEqual(frames[1][0][('buyer',0,'cash')],2)
        self.assertEqual(frames[1][1][0]['phase'],1)
        self.assertEqual(frames[2][1][0]['status'],'INSUFFICIENT_RESOURCE')
        self.assertEqual(frames[2][0][('buyer',0,'cash')],1)
        self.assertEqual(reports['resource.cash'],[12,12,12])

    def test_mutations(self):
        code = compile_model(SOURCE)['code']
        for p, old, new in [({'price':7,'quantity':3,'fee':6},'outgoing.get(a, 0) + amount','amount'),({'price':7,'quantity':3,'fee':2},'delta.get(b, 0) + amount','delta.get(b, 0) - amount'),({'price':7,'quantity':3,'fee':2},"return ('APPLIED', None, [amount for a, b, amount in plan])","return ('APPLIED', None, [])"),({'price':7,'quantity':9,'fee':2},'if outgoing[a] > account(a):','if False:')]:
            self.assertIn(old,code)
            expected = reference(SOURCE,p,1)
            actual, _ = generated(code.replace(old,new),p,1)
            self.assertNotEqual(actual,expected)

    def test_native_cases(self):
        try: installed = importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError: self.skipTest('native Mesa 3.5.2 not installed')
        if installed != '3.5.2': self.skipTest('exact native Mesa pin unavailable')
        for i, (source,p) in enumerate(cases()):
            with self.subTest(case=i): self.compare(source,p,6,native=True)
