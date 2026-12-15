import ast
import importlib.metadata
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from compiler import compile_model, digest, Invalid
from port import dispatch

SOURCE = (ROOT/'examples/counter.json').read_text(encoding='utf-8')


def request(source=SOURCE, operation='compile'):
    return json.dumps(dict(protocol='model-translator-port/1', operation=operation, source=source, source_sha256=digest(source)))


class CompilerTests(unittest.TestCase):
    def test_stable_output(self):
        a = compile_model(SOURCE)
        self.assertEqual(a, compile_model(SOURCE))
        self.assertEqual(a['code_sha256'], digest(a['code']))
        self.assertEqual(a['source_sha256'], digest(SOURCE))
        for i, row in enumerate(a['source_map']):
            self.assertEqual(a['code'].splitlines()[row['line_start']-1], f'def phase_{i}(s, p):')

    def test_pure_generated_phases(self):
        # Only generated pure functions are executed; this is not Mesa evidence.
        tree = ast.parse(compile_model(SOURCE)['code'])
        funcs = ast.Module(body=[n for n in tree.body if isinstance(n, ast.FunctionDef)], type_ignores=[])
        ns = {}
        exec(compile(funcs, '<generated phases>', 'exec'), ns)
        s = {'x': 1, 'y': 4}
        for expected in [(4, 1), (7, 5), (7, 6)]:
            ns['phase_0'](s, {'delta': 3})
            ns['phase_1'](s, {'delta': 3})
            self.assertEqual((s['x'], s['y']), expected)

    def test_negative_inputs(self):
        for field, val in [('count', True), ('count', 1001)]:
            m = json.loads(SOURCE); m['groups']['worker'][field] = val
            with self.assertRaises(Invalid): compile_model(json.dumps(m))
        for val in [{'op': 'exec', 'args': [1, 2]}, {'state': 'missing'}, True, {'op': 'lt', 'args': [1, 2]}]:
            m = json.loads(SOURCE); m['phases'][0]['set']['x'] = val
            with self.assertRaises(Invalid): compile_model(json.dumps(m))
        with self.assertRaises(Invalid): compile_model(SOURCE.replace('"id":"counter"', '"id":"counter","id":"other"'))
        m = json.loads(SOURCE); m['phases'][0]['extra'] = 'unsupported'
        with self.assertRaises(Invalid): compile_model(json.dumps(m))

    def test_port(self):
        good = dispatch(request())
        self.assertEqual(good['status'], 'COMPILED')
        self.assertFalse(good['accepted'])
        self.assertNotIn('code', dispatch(request(operation='validate'))['result'])
        wrong = json.loads(request()); wrong['source_sha256'] = '0'*64
        self.assertEqual(dispatch(json.dumps(wrong))['diagnostics'][0]['code'], 'source_digest_mismatch')
        wrong = json.loads(request()); wrong['path'] = '/tmp/anything'
        self.assertEqual(dispatch(json.dumps(wrong))['status'], 'REJECTED')
        self.assertEqual(dispatch(request(operation='run'))['status'], 'REJECTED')
        proc = subprocess.run([sys.executable, str(ROOT/'port.py')], input=request(), text=True, capture_output=True, check=True)
        self.assertEqual(json.loads(proc.stdout), good)
        human = subprocess.run([sys.executable, str(ROOT/'port.py'), 'compile'], input=SOURCE, text=True, capture_output=True, check=True)
        self.assertEqual(json.loads(human.stdout), good)
        malformed = json.loads(request()); malformed['source'] = '\ud800'
        self.assertEqual(dispatch(json.dumps(malformed))['status'], 'REJECTED')
        self.assertEqual(dispatch('{'+' '*131072)['status'], 'REJECTED')

    def test_native_mesa(self):
        try: installed = importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError: self.skipTest('native Mesa 3.5.2 not installed')
        if installed != '3.5.2': self.skipTest('exact native Mesa pin unavailable')
        ns = {}
        exec(compile_model(SOURCE)['code'], ns)
        model = ns['CompiledModel']({'delta': 3}, 17)
        self.assertEqual(len(model.agents), 2)
        for _ in range(3): model.step()
        self.assertEqual(model.datacollector.model_vars['worker.x'], [2, 8, 14, 14])
        self.assertEqual(model.datacollector.model_vars['worker.y'], [8, 2, 10, 12])


if __name__ == '__main__': unittest.main()
