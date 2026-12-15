"""File and protocol workflow; synthetic runtime tests are not native qualification."""
import copy
from contextlib import redirect_stdout
import io
import importlib.metadata
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from types import ModuleType
import unittest
from unittest.mock import patch
from compiler import Invalid, digest
from port import dispatch
from python_workflow import JOB, TRACE, canonical, prepare_python, verify_python_trace
from workflow_cli import collect_frames, load_package, native_trace, package, main as cli_main
from test_equivalence import FixtureModel, FixtureCollector
from test_python_projection import SOURCE as FIXED
from test_python_calendar import SOURCE as CALENDAR
from test_planned import reference as fixed_reference
from test_calendar_plan import reference as calendar_reference

ROOT=Path(__file__).resolve().parents[1]
PROFILES=(('fixed_capacity','example_capacity','scenario',FIXED,fixed_reference),
          ('calendar_capacity','sample_calendar','test_book',CALENDAR,calendar_reference))


def job_for(profile=PROFILES[0],source=None,name='fixture.py'):
    kind,module,fn,original,_=profile
    return canonical(dict(schema=JOB,profile=kind,module=module,source_name=name,function=fn,
                          planned_unit='slot',python=original if source is None else source,target='mesa'))


def trace_for(job,prepared,frames):
    return canonical(dict(schema=TRACE,job=job,plan_sha256=prepared['plan_sha256'],frames=frames))


def fixture_frames(prepared):
    ns={};fixture=ModuleType('mesa');fixture.Model=FixtureModel;fixture.DataCollector=FixtureCollector
    with patch.dict(sys.modules,{'mesa':fixture}),patch('importlib.metadata.version',return_value='3.5.2'):
        exec(prepared['result']['code'],ns)
    r=prepared['manifest']['runtime'];model=ns[r['entrypoint']](r['parameters'],r['rng'])
    return json.loads(canonical(collect_frames(model,r)))


def request(op,source):
    return canonical(dict(protocol='model-translator-port/1',operation=op,source=source,source_sha256=digest(source)))


class WorkflowTests(unittest.TestCase):
    def test_both_profiles_and_provenance(self):
        for profile in PROFILES:
            with self.subTest(profile=profile[0]):
                job=job_for(profile)
                # Load internal compiler modules before blocking source execution.
                p=prepare_python(job)
                with patch('builtins.exec',side_effect=AssertionError('unexpected execution')):
                    self.assertEqual(p,prepare_python(job))
                m=p['manifest'];self.assertFalse(p['executed']);self.assertFalse(p['source_executed']);self.assertFalse(p['accepted'])
                self.assertEqual(p['plan_sha256'],digest(canonical(m)))
                self.assertEqual(m['job_sha256'],digest(job));self.assertEqual(m['python_sha256'],digest(profile[3]))
                self.assertEqual(m['code_sha256'],digest(p['result']['code']))
                self.assertEqual(m['model_source_sha256'],digest(p['extraction']['projection']['model_source']))
                self.assertEqual(m['observations_sha256'],digest(canonical({k:p['extraction'][k] for k in ('expectations','checks','resource_context')})))
                frames=fixture_frames(p)
                self.assertEqual(frames,json.loads(canonical(profile[4](json.loads(p['extraction']['structured_source'])))))
                text=trace_for(job,p,frames)
                with patch('builtins.exec',side_effect=AssertionError('unexpected execution')):
                    report=verify_python_trace(text)
                self.assertTrue(report['matched']);self.assertFalse(report['execution_attested']);self.assertFalse(report['accepted'])
                self.assertEqual(report['trace_sha256'],digest(canonical(frames)))

    def test_port_round_trip_and_rejection(self):
        job=job_for();p=prepare_python(job);trace=trace_for(job,p,fixture_frames(p))
        prepared=dispatch(request('prepare_python',job));self.assertEqual(prepared['prepared'],p);self.assertFalse(prepared['accepted'])
        verified=dispatch(request('verify_python_trace',trace));self.assertEqual(verified['verification'],verify_python_trace(trace));self.assertEqual(verified['status'],'CHECKED')
        bad=json.loads(trace);bad['plan_sha256']='0'*64
        self.assertEqual(dispatch(request('verify_python_trace',canonical(bad)))['diagnostics'][0]['code'],'plan_digest_mismatch')
        r=json.loads(request('prepare_python',job));r['target']='mesa'
        self.assertEqual(dispatch(canonical(r))['diagnostics'][0]['code'],'workflow_target_in_job')
        r.pop('target');r['source_sha256']='0'*64
        self.assertEqual(dispatch(canonical(r))['diagnostics'][0]['code'],'source_digest_mismatch')
        r=json.loads(job_for(PROFILES[1]));r['function']='test_static'
        self.assertEqual(dispatch(request('prepare_python',canonical(r)))['diagnostics'][0]['code'],'not_model_projection')
        r['function']='test_external'
        self.assertEqual(dispatch(request('prepare_python',canonical(r)))['diagnostics'][0]['code'],'unsupported_expression')

    def test_changed_expectations_bind_plan_not_code(self):
        job=job_for();p=prepare_python(job);frames=fixture_frames(p)
        changed=job_for(source=FIXED.replace('assert len(z.reservations) == 3','assert len(z.reservations) == 4'))
        other=prepare_python(changed)
        self.assertEqual(other['result']['code_sha256'],p['result']['code_sha256'])
        self.assertNotEqual(other['manifest']['observations_sha256'],p['manifest']['observations_sha256'])
        self.assertNotEqual(other['plan_sha256'],p['plan_sha256'])
        with self.assertRaises(Invalid):verify_python_trace(trace_for(changed,p,frames))
        self.assertFalse(verify_python_trace(trace_for(changed,other,frames))['matched'])

    def test_malformed_or_modified_history(self):
        job=job_for();p=prepare_python(job);frames=fixture_frames(p)
        edits=[(lambda f:f.pop(),'observation_frame_count'),
               (lambda f:f[1].__setitem__(0,False),'observation_frame_time'),
               (lambda f:f[1][1][0].update(amount=999),'observation_booking_history'),
               (lambda f:f[-1][2][0].update(status='INSUFFICIENT_CAPACITY'),'observation_history_changed'),
               (lambda f:f[1][2][-1].update(blocked_pool='a'),'observation_blocked_pool'),
               (lambda f:f[1][2][-1].update(status='WORK_ALREADY_RESERVED',blocked_pool=None),'observation_duplicate_work')]
        for edit,reason in edits:
            changed=copy.deepcopy(frames);edit(changed)
            with self.subTest(reason=reason), self.assertRaises(Invalid) as exc:
                verify_python_trace(trace_for(job,p,changed))
            self.assertEqual(exc.exception.code,reason)
        text=trace_for(job,p,frames).replace('"amount":1','"amount":1e999',1)
        self.assertEqual(dispatch(request('verify_python_trace',text))['diagnostics'][0]['code'],'noncanonical_json')
        job=job_for(PROFILES[1]);p=prepare_python(job);frames=fixture_frames(p)
        for edit,reason in [(lambda f:f[2][3]['a'].update(revision='foreign'),'observation_calendar_history'),
                            (lambda f:f[2][5].clear(),'observation_risk_history'),
                            (lambda f:f[2][4][-1]['risks'][0].update(available_units=2),'observation_risk_history')]:
            changed=copy.deepcopy(frames);edit(changed)
            with self.subTest(reason=reason),self.assertRaises(Invalid) as exc:
                verify_python_trace(trace_for(job,p,changed))
            self.assertEqual(exc.exception.code,reason)

    def test_cli_round_trip_files(self):
        def cli(*args):
            out=io.StringIO()
            with redirect_stdout(out):
                rc=cli_main(list(map(str,args)))
            return subprocess.CompletedProcess(args,rc,out.getvalue(),'')
        with tempfile.TemporaryDirectory() as temp:
            base=Path(temp);source=base/'fixture.py';source.write_bytes(FIXED.encode())
            options=['--profile','fixed_capacity','--module','example_capacity','--function','scenario','--planned-unit','slot']
            inspected=cli('inspect',source,*options);self.assertEqual(inspected.returncode,0,inspected.stderr);self.assertEqual(json.loads(inspected.stdout)['totals']['model_projectable'],1)
            prepared=cli('prepare',source,*options);self.assertEqual(prepared.returncode,0,prepared.stderr)
            plan=base/'plan.json';plan.write_text(prepared.stdout);bundle,p=load_package(prepared.stdout)
            code=cli('code',plan);self.assertEqual(code.returncode,0);self.assertEqual(code.stdout,p['result']['code'])
            trace=base/'trace.json';trace.write_text(trace_for(bundle['job'],p,fixture_frames(p)))
            checked=cli('verify',trace);self.assertEqual(checked.returncode,0);self.assertTrue(json.loads(checked.stdout)['matched'])
            broken=copy.deepcopy(bundle);broken['manifest']['runtime']['steps']=999;plan.write_text(canonical(broken))
            rejected=cli('code',plan);self.assertEqual(rejected.returncode,2);self.assertEqual(json.loads(rejected.stdout)['diagnostics'][0]['code'],'plan_digest_mismatch')
            changed=job_for(source=FIXED.replace('assert len(z.reservations) == 3','assert len(z.reservations) == 4'));p2=prepare_python(changed)
            trace.write_text(trace_for(changed,p2,fixture_frames(p2)))
            mismatch=cli('verify',trace);self.assertEqual(mismatch.returncode,1);self.assertFalse(json.loads(mismatch.stdout)['matched'])
            self.assertEqual(cli('prepare',base/'missing.py',*options).returncode,2)

    def test_native_gate_never_executes_wrong_runtime(self):
        job=job_for();b,p=load_package(canonical(package(job)))
        with patch('importlib.metadata.version',side_effect=importlib.metadata.PackageNotFoundError('mesa')),patch('builtins.exec',side_effect=AssertionError('unexpected execution')):
            with self.assertRaises(Invalid) as exc:native_trace(b,p)
            self.assertEqual(exc.exception.code,'native_mesa_unavailable')
        with patch('importlib.metadata.version',return_value='0.0.0'),patch('builtins.exec',side_effect=AssertionError('unexpected execution')):
            with self.assertRaises(Invalid) as exc:native_trace(b,p)
            self.assertEqual(exc.exception.code,'native_mesa_version_mismatch')

    def test_native_workflow(self):
        try:version=importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError:self.skipTest('native Mesa 3.5.2 not installed')
        if version!='3.5.2':self.skipTest('exact native Mesa pin unavailable')
        for profile in PROFILES:
            b,p=load_package(canonical(package(job_for(profile))))
            self.assertTrue(verify_python_trace(native_trace(b,p))['matched'])
