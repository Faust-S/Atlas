"""Synthetic public fixtures and separate real-engine trajectory qualification."""
import copy
import importlib.metadata
import json
import unittest
from unittest.mock import patch

from agent_trajectory import prepare_agent_trajectory, verify_agent_trajectory, READBACK, REPORTER
from compiler import Invalid, digest
from port import dispatch
from python_workflow import canonical, prepare_python
from test_python_workflow import PROFILES, job_for, fixture_frames, request


def readback(job, frames):
    p = prepare_agent_trajectory(job)
    proposal = p['proposal']
    spec = proposal['trajectory']
    n = len(frames) - 1
    points = [dict(requested_time=i, observed_time=float(i), steps=i, running=i<n,
                   collected_rows=i+1) for i in range(n+1)]
    observations = [dict(collection_index=i, collection_time=float(i), values={REPORTER:f})
                    for i,f in enumerate(frames)]
    manifest = dict(engine='mesa', version=proposal['target_version'], kind='MODEL_ONLY',
                    operation='trajectory', termination='MODEL_STOPPED',
                    specification=dict(model=dict(artifact_id='fixture', revision='1',
                                                  sha256=proposal['code_sha256']),
                                       **{k:spec[k] for k in ('parameters','seed','checkpoints','time_unit')}),
                    outputs=[])
    return dict(schema=READBACK, job=job, proposal_sha256=p['proposal_sha256'],
                manifest=manifest, checkpoints=points, observations=observations)


def envelope(r):
    r=copy.deepcopy(r)
    for name in ('checkpoints','observations'):
        # Match the Agent's exact UTF-8 artifact serialization convention.
        raw=json.dumps(r[name],ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)+'\n'
        r['manifest']['outputs'].append(dict(name=name+'.json',sha256=digest(raw),
                                            bytes=len(raw.encode('utf-8')),media_type='application/json'))
        r[name]=raw
    r['manifest']=canonical(r['manifest'])+'\n'
    return r


class AgentTrajectoryTests(unittest.TestCase):
    def test_proposal_is_deterministic_and_nonexecuting(self):
        for profile in PROFILES:
            job=job_for(profile)
            base=prepare_python(job)
            p=prepare_agent_trajectory(job)
            with patch('builtins.exec', side_effect=AssertionError('execution')):
                self.assertEqual(p,prepare_agent_trajectory(job))
            self.assertTrue(p['code'].startswith(base['result']['code']))
            self.assertEqual(p['proposal']['code_sha256'],digest(p['code']))
            self.assertEqual(p['proposal']['base_code_sha256'],base['result']['code_sha256'])
            self.assertEqual(p['proposal_sha256'],digest(canonical(p['proposal'])))
            self.assertEqual(p['proposal']['trajectory']['checkpoints'],list(range(1,base['manifest']['runtime']['steps']+1)))
            self.assertFalse(p['authority_granted'])
            self.assertFalse(p['executed'])
            self.assertFalse(p['accepted'])
            self.assertEqual(dispatch(request('prepare_agent_trajectory',job))['prepared'],p)

    def test_readback_both_profiles(self):
        for profile in PROFILES:
            job=job_for(profile)
            frames=fixture_frames(prepare_python(job))
            r=envelope(readback(job,frames))
            result=verify_agent_trajectory(canonical(r))
            self.assertTrue(result['matched'])
            self.assertFalse(result['execution_attested'])
            self.assertFalse(result['authority_granted'])
            self.assertFalse(result['accepted'])
            self.assertEqual(result['verification']['trace_sha256'],digest(canonical(frames)))
            self.assertEqual(dispatch(request('verify_agent_trajectory',canonical(r)))['verification'],result)

    def test_reject_changed_bytes_and_proposal(self):
        job=job_for()
        r=envelope(readback(job,fixture_frames(prepare_python(job))))
        for name in ('checkpoints','observations'):
            changed=dict(r)
            changed[name]+=' '
            with self.assertRaises(Invalid) as exc:
                verify_agent_trajectory(canonical(changed))
            self.assertEqual(exc.exception.code,'agent_artifact_digest_mismatch')
        changed=dict(r,proposal_sha256='0'*64)
        self.assertEqual(dispatch(request('verify_agent_trajectory',canonical(changed)))['diagnostics'][0]['code'],
                         'agent_proposal_digest_mismatch')
        outer=json.loads(request('prepare_agent_trajectory',job))
        outer['target']='mesa'
        self.assertEqual(dispatch(canonical(outer))['diagnostics'][0]['code'],'workflow_target_in_job')

    def test_reject_consistently_rehashed_wrong_readback(self):
        job=job_for()
        r=readback(job,fixture_frames(prepare_python(job)))
        edits=[
            (lambda x:x['manifest']['specification']['model'].update(sha256='0'*64),'agent_model_digest_mismatch'),
            (lambda x:x['manifest']['specification'].update(seed=18),'agent_trajectory_specification_mismatch'),
            (lambda x:x['manifest'].update(termination='HORIZON_REACHED'),'agent_trajectory_identity'),
            (lambda x:x['observations'].pop(),'agent_observation_count'),
            (lambda x:x['checkpoints'][1].update(steps=True),'agent_checkpoint_mismatch'),
            (lambda x:x['checkpoints'][1].update(observed_time=0),'agent_checkpoint_mismatch'),
            (lambda x:x['checkpoints'][-1].update(running=True),'agent_checkpoint_mismatch'),
            (lambda x:x['observations'][1].update(collection_time=0),'agent_collection_order'),
            (lambda x:x['observations'][1].update(collection_index=True),'agent_collection_order'),
            (lambda x:x['observations'][1]['values'].update(other=0),'unsupported_fields'),
        ]
        for edit,reason in edits:
            other=copy.deepcopy(r)
            edit(other)
            with self.subTest(reason=reason),self.assertRaises(Invalid) as exc:
                verify_agent_trajectory(canonical(envelope(other)))
            self.assertEqual(exc.exception.code,reason)

    def test_assertion_mismatch_not_success(self):
        job=job_for(source=PROFILES[0][3].replace('assert len(z.reservations) == 3','assert len(z.reservations) == 4'))
        r=envelope(readback(job,fixture_frames(prepare_python(job))))
        self.assertFalse(verify_agent_trajectory(canonical(r))['matched'])

    def test_native_trajectory(self):
        try: version=importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError:self.skipTest('native Mesa 3.5.2 not installed')
        if version!='3.5.2':self.skipTest('exact native Mesa pin unavailable')
        import mesa
        for profile in PROFILES:
            with self.subTest(profile=profile[0]):
                job=job_for(profile)
                p=prepare_agent_trajectory(job)
                ns={}
                exec(compile(p['code'],'<generated-trajectory>','exec'),ns)
                model=ns['TranslatorTrajectory']({},17)
                self.assertIsInstance(model,mesa.Model)
                collector=model.datacollector
                points=[]
                for i in [0,*p['proposal']['trajectory']['checkpoints']]:
                    if i:model.run_until(i)
                    points.append(dict(requested_time=i,observed_time=model.time,steps=model.steps,
                                       running=model.running,collected_rows=len(collector.model_vars[REPORTER])))
                self.assertIs(model.datacollector,collector)
                frames=collector.model_vars[REPORTER]
                expected=json.loads(canonical(profile[4](json.loads(prepare_python(job)['extraction']['structured_source']))))
                self.assertEqual(json.loads(canonical(frames)),expected)
                r=readback(job,frames)
                r['checkpoints']=points
                r['observations']=[dict(collection_index=i,collection_time=t,values={REPORTER:f})
                                   for i,(t,f) in enumerate(zip(collector._collection_steps,frames))]
                self.assertTrue(verify_agent_trajectory(canonical(envelope(r)))['matched'])
