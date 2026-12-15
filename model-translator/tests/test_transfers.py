"""Independent source-level finite witnesses, not a second production engine."""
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
from compiler import compile_model, Invalid
from test_equivalence import FixtureModel, FixtureAgent, FixtureCollector, OPS

SOURCE = (ROOT/'examples/transfer.json').read_text(encoding='utf-8')


def value(node, s, r, p):
    if type(node) is int:
        return node
    for name, table in [('state', s), ('receiver', r), ('param', p)]:
        if name in node:
            return table[node[name]]
    return OPS[node['op']](*(value(x, s, r, p) for x in node['args']))


def reference(raw, parameters, steps):
    spec = json.loads(raw)
    groups = {k: [g['initial'].copy() for _ in range(g['count'])] for k, g in spec['groups'].items()}
    frames = [(copy.deepcopy(groups), [])]
    for _ in range(steps):
        events = []
        for i, rule in enumerate(spec['phases']):
            if rule['kind'] == 'local':
                for s in groups[rule['group']]:
                    if value(rule['when'], s, {}, parameters):
                        s.update({k: value(v, s, {}, parameters) for k, v in rule['set'].items()})
                continue
            a, b, k = rule['from'], rule['to'], rule['resource']
            s, r = groups[a['group']][a['index']], groups[b['group']][b['index']]
            quantity = 0
            if not value(rule['when'], s, r, parameters):
                status = 'GUARD_FALSE'
            else:
                q = value(rule['amount'], s, r, parameters)
                if q <= 0:
                    status = 'INVALID_AMOUNT'
                elif q > s[k]:
                    status = 'INSUFFICIENT_RESOURCE'
                else:
                    status, quantity = 'APPLIED', q
                    s[k] -= q
                    r[k] += q
            events.append({'phase': i, 'status': status, 'amount': quantity})
        frames.append((copy.deepcopy(groups), events))
    return frames


def generated(code, parameters, steps, native=False):
    ns = {}
    if native:
        exec(code, ns)
    else:
        fixture = ModuleType('mesa')
        fixture.Model, fixture.Agent, fixture.DataCollector = FixtureModel, FixtureAgent, FixtureCollector
        with patch.dict(sys.modules, {'mesa': fixture}), patch('importlib.metadata.version', return_value='3.5.2'):
            exec(code, ns)
    m = ns['CompiledModel'](parameters, 17)
    def frame():
        return ({k: [a.state.copy() for a in agents] for k, agents in m.groups.items()}, copy.deepcopy(m.transfer_outcomes))
    frames = [frame()]
    for _ in range(steps):
        m.step()
        frames.append(frame())
    return frames, m.datacollector.model_vars


def totals(frame, resource):
    return sum(s.get(resource, 0) for states in frame[0].values() for s in states)


def cases():
    rng = random.Random(314159)
    ref = lambda k, v: {k: v}
    op = lambda kind, a, b: {'op': kind, 'args': [a, b]}
    for i in range(320):
        model = json.loads(SOURCE)
        model['groups']['supply']['initial']['stock'] = rng.randint(0, 12)
        model['groups']['demand']['initial']['stock'] = rng.randint(0, 12)
        model['groups']['demand']['initial']['threshold'] = rng.randint(0, 15)
        model['phases'].insert(1, {'kind': 'local', 'group': 'demand', 'source': 'synthetic#threshold', 'when': op('ge', ref('state', 'threshold'), 0), 'set': {'threshold': op('sub', ref('state', 'threshold'), 1)}})
        rule = model['phases'][0]
        if i % 4 == 0:
            rule['amount'] = op('sub', ref('receiver', 'threshold'), ref('receiver', 'stock'))
        elif i % 4 == 1:
            rule['amount'] = op('add', ref('state', 'stock'), ref('param', 'quantity'))
        if i % 3 == 0:
            model['phases'].reverse()
        yield json.dumps(model), {'quantity': rng.randint(-4, 14)}


class TransferTests(unittest.TestCase):
    def compare(self, source, parameters, steps, native=False):
        result = compile_model(source)
        expected = reference(source, parameters, steps)
        actual, reports = generated(result['code'], parameters, steps, native)
        self.assertEqual(actual, expected)
        for key in json.loads(source)['resources']:
            expected_total = totals(expected[0], key)
            self.assertEqual(reports['resource.'+key], [expected_total]*(steps+1))
            for frame in actual:
                self.assertEqual(totals(frame, key), expected_total)
                self.assertTrue(all(s.get(key, 0) >= 0 for states in frame[0].values() for s in states))
        for g, states in expected[0][0].items():
            for k in states[0]:
                self.assertEqual(reports[g+'.'+k], [sum(s[k] for s in frame[0][g]) for frame in expected])
        return {event['status'] for _, events in actual for event in events}

    def test_hand_calculated_and_refusals(self):
        result = compile_model(SOURCE)
        frames, _ = generated(result['code'], {'quantity': 4}, 4)
        self.assertEqual([(f[0]['supply'][0]['stock'], f[0]['supply'][1]['stock'], f[0]['demand'][0]['stock']) for f in frames], [(10, 10, 0), (6, 10, 4), (4, 8, 8), (2, 6, 12), (4, 4, 12)])
        for q, outcome in [(0, 'INVALID_AMOUNT'), (-1, 'INVALID_AMOUNT'), (11, 'INSUFFICIENT_RESOURCE')]:
            frames, _ = generated(result['code'], {'quantity': q}, 1)
            self.assertEqual(frames[1][1][0]['status'], outcome)
            self.assertEqual(frames[0][0], frames[1][0])
        for row in result['source_map']:
            lines = result['code'].splitlines()[row['line_start']-1:row['line_end']]
            self.assertIn("return ('APPLIED', amount)", '\n'.join(lines))

    def test_320_finite_cases(self):
        coverage = set()
        for i, (source, parameters) in enumerate(cases()):
            with self.subTest(case=i):
                coverage |= self.compare(source, parameters, 10)
        self.assertEqual(coverage, {'GUARD_FALSE', 'INVALID_AMOUNT', 'INSUFFICIENT_RESOURCE', 'APPLIED'})

    def test_reject_ambiguous_or_illegal_inputs(self):
        def bad(edit, reason):
            spec = json.loads(SOURCE)
            edit(spec)
            with self.assertRaises(Invalid) as e:
                compile_model(json.dumps(spec))
            self.assertEqual(e.exception.code, reason)
        bad(lambda m: m['resources'].update(stock=''), 'unit_required')
        bad(lambda m: m['groups']['supply']['initial'].update(stock=-1), 'nonnegative_resource_required')
        bad(lambda m: m['phases'][0].update(to=m['phases'][0]['from']), 'same_endpoint')
        bad(lambda m: m['phases'][0]['to'].update(index=1), 'unknown_agent_index')
        bad(lambda m: m['phases'][0]['to'].update(index=True), 'unknown_agent_index')
        bad(lambda m: m['phases'][0].update(resource='cash'), 'unknown_resource')
        bad(lambda m: m['groups']['demand']['initial'].pop('stock'), 'resource_missing_at_endpoint')
        bad(lambda m: m['phases'][0].update(amount={'receiver': 'missing'}), 'unknown_reference')
        bad(lambda m: m['phases'][0].update(when=1), 'boolean_required')
        bad(lambda m: m['phases'][0].update(kind='unknown'), 'unsupported_phase')
        bad(lambda m: m['phases'].append({'kind': 'local', 'source': 'synthetic#bad', 'group': 'supply', 'when': {'op': 'eq', 'args': [1,1]}, 'set': {'stock': 0}}), 'conserved_resource_write')
        bad(lambda m: m['phases'][0].update(authority='approved'), 'unsupported_fields')

    def test_mutation_witnesses(self):
        code = compile_model(SOURCE)['code']
        expected = reference(SOURCE, {'quantity': 4}, 5)
        for old, new in [("s['stock'], r['stock'] = debit, credit", "s['stock'], r['stock'] = debit, debit"), ("r['stock'] + amount", "r['stock'] - amount"), ("self.groups['supply'][1].state", "self.groups['supply'][0].state"), ("return ('APPLIED', amount)", "return ('INSUFFICIENT_RESOURCE', 0)")]:
            self.assertIn(old, code)
            frames, _ = generated(code.replace(old,new), {'quantity': 4}, 5)
            self.assertNotEqual(frames, expected)

    def test_native_320_cases(self):
        try: version = importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError: self.skipTest('native Mesa 3.5.2 not installed')
        if version != '3.5.2': self.skipTest('exact native Mesa pin unavailable')
        for i, (source, parameters) in enumerate(cases()):
            with self.subTest(case=i): self.compare(source, parameters, 10, native=True)
