"""Independent finite semantic witness; test facade is NOT native Mesa."""
from dataclasses import asdict, FrozenInstanceError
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
from compiler import compile_model, digest, Invalid
from ir import load_ir
from port import dispatch

SOURCE = (ROOT/'examples/counter.json').read_text(encoding='utf-8')
OPS = {'add': operator.add, 'sub': operator.sub, 'lt': operator.lt, 'le': operator.le, 'eq': operator.eq, 'ge': operator.ge, 'gt': operator.gt}


def evaluate(node, state, parameters):
    if isinstance(node, int):
        return node
    if 'state' in node:
        return state[node['state']]
    if 'param' in node:
        return parameters[node['param']]
    return OPS[node['op']](*(evaluate(x, state, parameters) for x in node['args']))


def reference_trace(raw, parameters, steps):
    # Read source JSON, not the IR, emitter, phase functions or reporter code.
    spec = json.loads(raw)
    groups = {g: [info['initial'].copy() for _ in range(info['count'])] for g, info in spec['groups'].items()}
    def snapshot():
        return {k: [s.copy() for s in states] for k, states in groups.items()}
    trace = [snapshot()]
    for _ in range(steps):
        for rule in spec['phases']:
            states = groups[rule['group']]
            for i, old in enumerate(states):
                if evaluate(rule['when'], old, parameters):
                    new = old.copy()
                    for key, value in rule['set'].items():
                        new[key] = evaluate(value, old, parameters)
                    states[i] = new
        trace.append(snapshot())
    return trace


def totals(trace):
    keys = [(g, key) for g, states in trace[0].items() for key in states[0]]
    return {g+'.'+key: [sum(s[key] for s in frame[g]) for frame in trace] for g, key in keys}


class FixtureModel:
    def __init__(self, rng):
        self.agents = []


class FixtureAgent:
    def __init__(self, model):
        model.agents.append(self)


class FixtureCollector:
    def __init__(self, model_reporters):
        self.model_reporters = model_reporters
        self.model_vars = {k: [] for k in model_reporters}

    def collect(self, model):
        for k, callback in self.model_reporters.items():
            self.model_vars[k].append(callback(model))


def generated_trace(code, parameters, steps, native=False):
    ns = {}
    if native:
        exec(code, ns)
    else:
        fixture = ModuleType('mesa')
        fixture.Model, fixture.Agent, fixture.DataCollector = FixtureModel, FixtureAgent, FixtureCollector
        with patch.dict(sys.modules, {'mesa': fixture}), patch('importlib.metadata.version', return_value='3.5.2'):
            exec(code, ns)
    model = ns['CompiledModel'](parameters, 17)
    def snapshot():
        return {k: [a.state.copy() for a in agents] for k, agents in model.groups.items()}
    trace = [snapshot()]
    for _ in range(steps):
        model.step()
        trace.append(snapshot())
    if len(model.agents) != sum(map(len, trace[0].values())):
        raise AssertionError('registered_population')
    return trace, model.datacollector.model_vars


def cases():
    rng = random.Random(20261215)
    state = lambda key: {'state': key}
    param = lambda key: {'param': key}
    expr = lambda op, a, b: {'op': op, 'args': [a, b]}
    guards = ('lt', 'le', 'eq', 'ge', 'gt')
    for i in range(240):
        groups = {g: {'count': rng.randint(1, 4), 'initial': {'x': rng.randint(-5, 5), 'y': rng.randint(-5, 5)}} for g in ('a', 'b')}
        phases = []
        for j in range(5):
            phases.append({'group': ('a', 'b')[(i+j)%2], 'source': f'synthetic#{i}-{j}', 'when': expr(guards[(i+j)%5], state('x'), param('limit')), 'set': {'x': expr(('add', 'sub')[(i+j)%2], state('x'), expr('add', param('delta'), j)), 'y': state('x')}})
        spec = {'schema': 'model-translator/1', 'id': 'witness', 'parameters': {'delta': 1, 'limit': 2}, 'groups': groups, 'phases': phases}
        parameters = {'delta': rng.randint(-3, 3), 'limit': rng.randint(-5, 5)}
        yield json.dumps(spec), parameters


class EquivalenceTests(unittest.TestCase):
    def check_case(self, source, parameters, steps, native=False):
        result = compile_model(source)
        expected = reference_trace(source, parameters, steps)
        actual, reported = generated_trace(result['code'], parameters, steps, native)
        self.assertEqual(actual, expected)
        self.assertEqual(reported, totals(expected))

    def test_ir_identity_and_target(self):
        original = compile_model(SOURCE)
        reformatted = compile_model(json.dumps(json.loads(SOURCE), indent=2))
        self.assertNotEqual(original['source_sha256'], reformatted['source_sha256'])
        self.assertEqual(original['ir_sha256'], reformatted['ir_sha256'])
        m = json.loads(SOURCE); m['phases'].reverse()
        self.assertNotEqual(original['ir_sha256'], compile_model(json.dumps(m))['ir_sha256'])
        with self.assertRaises(FrozenInstanceError): load_ir(SOURCE).id = 'changed'
        with self.assertRaises(Invalid): compile_model(SOURCE, 'simpy')
        r = dict(protocol='model-translator-port/1', operation='compile', source=SOURCE, source_sha256=digest(SOURCE), target='mesa')
        self.assertEqual(dispatch(json.dumps(r))['result'], original)
        r['target'] = 'simpy'
        self.assertEqual(dispatch(json.dumps(r))['diagnostics'][0]['code'], 'unsupported_target')

    def test_ir_fingerprint_matches_canonical_structure(self):
        for source, _ in cases():
            ir = load_ir(source)
            canonical = json.dumps(asdict(ir), ensure_ascii=True, sort_keys=True, separators=(',', ':'))
            self.assertEqual(ir.fingerprint(), digest(canonical))

    def test_240_synthetic_cases_without_mesa(self):
        for i, (source, parameters) in enumerate(cases()):
            with self.subTest(case=i): self.check_case(source, parameters, 8)

    def test_detect_mutated_output(self):
        code = compile_model(SOURCE)['code']
        expected = reference_trace(SOURCE, {'delta': 3}, 3)
        mutations = [
            ("(s['x'] + p['delta'])", "(s['x'] - p['delta'])"),
            ("s.update({'x': (s['x'] + p['delta']), 'y': s['x']})", "s['x'] = s['x'] + p['delta']; s['y'] = s['x']"),
            ("phase_0(agent.state, self.parameters)", "phase_1(agent.state, self.parameters)"),
            ("sum(a.state['y'] for a in", "sum(a.state['x'] for a in"),
            ("self.parameters = dict(parameters)", "self.parameters = {'delta': 0}"),
        ]
        for old, new in mutations:
            self.assertIn(old, code)
            actual, reported = generated_trace(code.replace(old, new), {'delta': 3}, 3)
            self.assertTrue(actual != expected or reported != totals(expected), old)

    def test_native_240_cases(self):
        try: installed = importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError: self.skipTest('native Mesa 3.5.2 not installed')
        if installed != '3.5.2': self.skipTest('exact native Mesa pin unavailable')
        for i, (source, parameters) in enumerate(cases()):
            with self.subTest(case=i): self.check_case(source, parameters, 8, native=True)
