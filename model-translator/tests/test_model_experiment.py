"""Standalone native workflow on all eight existing schemas."""
import copy
from contextlib import redirect_stdout
import importlib.metadata
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from compiler import Invalid, digest
from interval_projection import project_intervals
from model_experiment import prepare_experiment, run_experiment, replay_experiment, MAX_STEPS
from python_workflow import canonical
from workflow_cli import main
from test_equivalence import reference_trace, totals
from test_planned import reference as fixed_reference
from test_calendar_plan import reference as calendar_reference

ROOT=Path(__file__).resolve().parents[1]
EX=ROOT/'examples'
FILES=('counter','transfer','transaction','capacity','work','dependencies','planned_requests','calendar_requests')


def load_case(name):
    source=(EX/(name+'.json')).read_text(encoding='utf-8')
    raw=json.loads(source)
    p=raw.get('parameters',{})
    steps=10
    if raw['schema'].startswith('interval-requests/'):
        steps=project_intervals(source)['observation_steps']
    return source,p,steps


def require_native(test):
    try: installed=importlib.metadata.version('mesa')
    except importlib.metadata.PackageNotFoundError:test.skipTest('native Mesa 3.5.2 not installed')
    if installed!='3.5.2':test.skipTest('exact native Mesa pin unavailable')


class ExperimentTests(unittest.TestCase):
    def test_prepare_all_schemas_nonexecuting(self):
        for i,name in enumerate(FILES,1):
            source,p,steps=load_case(name)
            plan,compiled=prepare_experiment(source,p,steps,17)
            with patch('builtins.exec',side_effect=AssertionError('unexpected execution')):
                self.assertEqual((plan,compiled),prepare_experiment(source,p,steps,17))
            self.assertEqual(plan['model_schema'],'model-translator/'+str(i))
            self.assertEqual(plan['source_sha256'],digest(source))
            self.assertEqual(plan['code_sha256'],digest(compiled['code']))

    def test_input_rejections_before_execution(self):
        source,p,steps=load_case('counter')
        cases=[(source,p,True,17,'experiment_steps'),(source,p,MAX_STEPS+1,17,'experiment_steps'),
               (source,p,steps,-1,'experiment_seed'),(source,p,steps,True,'experiment_seed'),
               (source,{},steps,17,'parameter_names'),(source,{'delta':True},steps,17,'parameter_values'),
               (source.replace('model-translator/1','model-translator/99'),p,steps,17,'unsupported_schema')]
        for s,params,h,seed,reason in cases:
            with self.subTest(reason=reason),self.assertRaises(Invalid) as e:
                prepare_experiment(s,params,h,seed)
            self.assertEqual(e.exception.code,reason)

    def test_runtime_gate(self):
        s,p,h=load_case('counter')
        for value,reason in [(None,'native_mesa_unavailable'),('0.0.0','native_mesa_version_mismatch')]:
            if value is None:
                version=patch('importlib.metadata.version',side_effect=importlib.metadata.PackageNotFoundError('mesa'))
            else:version=patch('importlib.metadata.version',return_value=value)
            with version,patch('builtins.exec',side_effect=AssertionError('unexpected execution')):
                with self.assertRaises(Invalid) as e:run_experiment(s,p,h,17)
            self.assertEqual(e.exception.code,reason)

    def test_native_all_eight_and_replay(self):
        require_native(self)
        for i,name in enumerate(FILES,1):
            with self.subTest(name=name):
                s,p,h=load_case(name)
                r=run_experiment(s,p,h,17)
                self.assertEqual(r['executed_steps'],h)
                self.assertEqual(len(r['frames']),h+1)
                self.assertEqual(r['termination'],'MODEL_STOPPED' if i>=7 else 'HORIZON_REACHED')
                self.assertFalse(r['accepted'])
                self.assertFalse(r['execution_attested'])
                self.assertEqual(r['report_sha256'],digest(canonical({k:v for k,v in r.items() if k!='report_sha256'})))
                self.assertTrue(replay_experiment(s,canonical(r))['matched'])
                if i==1:
                    expected=reference_trace(s,p,h)
                    self.assertEqual([f['state']['groups'] for f in r['frames']],expected)
                    for key,values in totals(expected).items():
                        self.assertEqual([f['reporters'][key] for f in r['frames']],values)
                if i==2:
                    self.assertTrue(all(f['reporters']['resource.stock']==20 for f in r['frames']))
                    self.assertEqual(r['frames'][-1]['state']['groups']['demand'][0]['stock'],12)
                if i==3:
                    self.assertTrue(all(f['reporters']['resource.cash']==12 and f['reporters']['resource.goods']==8 for f in r['frames']))
                    self.assertEqual(r['frames'][-1]['state']['groups']['buyer'][0]['cash'],3)
                if i==4:
                    self.assertTrue(all(0<=f['reporters']['capacity.machine.reserved']<=3 for f in r['frames']))
                if i==5:
                    self.assertEqual(r['frames'][-1]['state']['works']['delivery']['status'],'SETTLED')
                if i==6:
                    self.assertEqual(r['frames'][-1]['state']['works']['joined']['status'],'COMPLETED')
                if i==7:
                    actual=[[f['state'][k] for k in ('decision_time','bookings','outcomes')] for f in r['frames']]
                    self.assertEqual(actual,json.loads(canonical(fixed_reference(json.loads(s)))))
                if i==8:
                    actual=[[f['state'][k] for k in ('decision_time','bookings','released_at','calendars','outcomes','risks')] for f in r['frames']]
                    self.assertEqual(actual,json.loads(canonical(calendar_reference(json.loads(s)))))

    def test_native_tampering_and_early_stop(self):
        require_native(self)
        s,p,h=load_case('counter')
        r=run_experiment(s,p,h,17)
        changed=copy.deepcopy(r);changed['frames'][1]['state']['groups']['worker'][0]['x']=999
        with self.assertRaises(Invalid) as e:replay_experiment(s,canonical(changed))
        self.assertEqual(e.exception.code,'experiment_report_digest_mismatch')
        changed['report_sha256']=digest(canonical({k:v for k,v in changed.items() if k!='report_sha256'}))
        self.assertFalse(replay_experiment(s,canonical(changed))['matched'])
        with self.assertRaises(Invalid) as e:replay_experiment(s+' ',canonical(r))
        self.assertEqual(e.exception.code,'experiment_plan_mismatch')
        s,p,h=load_case('calendar_requests')
        self.assertEqual(run_experiment(s,p,h+4,17)['executed_steps'],h)
        self.assertEqual(run_experiment(s,p,1,17)['termination'],'HORIZON_REACHED')

    def test_native_cli_and_parameter_change(self):
        require_native(self)
        def cli(*args):
            out=io.StringIO()
            with redirect_stdout(out):rc=main(list(map(str,args)))
            return rc,json.loads(out.getvalue())
        with tempfile.TemporaryDirectory() as d:
            s=EX/'counter.json';output=Path(d)/'result.json'
            rc,r=cli('simulate',s,'--parameters','{"delta":3}','--steps',3,'--seed',17)
            self.assertEqual(rc,0)
            self.assertEqual([f['reporters']['worker.x'] for f in r['frames']],[2,8,14,14])
            output.write_text(canonical(r),encoding='utf-8')
            rc,replay=cli('replay',s,output)
            self.assertEqual(rc,0);self.assertTrue(replay['matched'])
            rc,other=cli('simulate',s,'--parameters','{"delta":1}','--steps',3,'--seed',17)
            self.assertEqual(rc,0)
            self.assertNotEqual(other['report_sha256'],r['report_sha256'])
            self.assertEqual(other['plan']['code_sha256'],r['plan']['code_sha256'])
            self.assertEqual(cli('simulate',s,'--parameters','{}','--steps',3,'--seed',17)[0],2)
