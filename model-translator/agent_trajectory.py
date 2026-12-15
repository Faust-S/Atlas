"""Non-executing bridge to the existing Personal Agent Mesa trajectory worker.

The caller/host owns approved artifact identity, paths, authority, execution and
durable readback. This module never imports or runs a model or the Agent.
"""
import ast
from ir import digest, fields, LIMIT, parse, require
from python_workflow import canonical, prepare_python, verify_prepared

PROPOSAL = 'capacity-ledger-agent-trajectory/1'
READBACK = 'capacity-ledger-agent-readback/1'
REPORTER = 'translator.frame'
SYMBOL = 'TranslatorTrajectory'


def prepare_agent_trajectory(text):
    p = prepare_python(text)
    runtime = p['manifest']['runtime']
    n = runtime['steps']
    require(type(n) is int and n > 0, '$.runtime.steps', 'agent_checkpoints_required')
    expressions = ['m.reservation_risks()' if k == 'risks' else 'm.' + k
                   for k in runtime['frame_fields']]
    # Only trusted compiler output and fixed runtime field names become code.
    # The original model still owns step(), decisions, and termination.
    wrapper = (
        '\n\nfrom copy import deepcopy as _translator_snapshot\n\n'
        'class TranslatorTrajectory(CompiledModel):\n'
        '    def __init__(self, parameters, rng):\n'
        '        super().__init__(parameters, rng)\n'
        '        self.datacollector = mesa.DataCollector(model_reporters={\n'
        "            'translator.frame': lambda m: _translator_snapshot([" +
        ', '.join(expressions) + ']),\n'
        '        })\n'
        '        self.datacollector.collect(self)\n'
    )
    code = p['result']['code'] + wrapper
    ast.parse(code)
    require(len(code.encode('utf-8')) <= LIMIT, '$.code', 'agent_code_size')
    trajectory = dict(engine='mesa', operation='trajectory', symbol=SYMBOL,
                      parameters=runtime['parameters'], seed=runtime['rng'],
                      checkpoints=list(range(1, n + 1)), time_unit='event_batch')
    proposal = dict(schema=PROPOSAL, plan_sha256=p['plan_sha256'],
                    job_sha256=digest(text), target_version=p['manifest']['target_version'],
                    base_code_sha256=p['result']['code_sha256'], code_sha256=digest(code),
                    trajectory=trajectory, reporter=REPORTER,
                    frame_fields=runtime['frame_fields'])
    return dict(proposal=proposal, proposal_sha256=digest(canonical(proposal)), code=code,
                executed=False, authority_granted=False, accepted=False)


def _artifact(raw, ref, name):
    fields(ref, 'name sha256 bytes media_type', '$.manifest.outputs')
    require(type(raw) is str, '$.artifact', 'agent_artifact_text_required')
    sha = digest(raw)
    require(ref['name'] == name and ref['media_type'] == 'application/json'
            and type(ref['bytes']) is int and ref['bytes'] == len(raw.encode('utf-8'))
            and ref['sha256'] == sha, '$.manifest.outputs', 'agent_artifact_digest_mismatch')
    return parse(raw)


def _time(value, expected):
    # Native Mesa may serialize integral times as 1 or 1.0; never accept bool.
    return type(value) in (int, float) and value == expected


def verify_agent_trajectory(text):
    request = parse(text)
    fields(request, 'schema job proposal_sha256 manifest checkpoints observations', '$')
    require(request['schema'] == READBACK, '$.schema', 'unsupported_schema')
    prepared = prepare_agent_trajectory(request['job'])
    proposal = prepared['proposal']
    require(request['proposal_sha256'] == prepared['proposal_sha256'], '$.proposal_sha256',
            'agent_proposal_digest_mismatch')
    manifest = parse(request['manifest'])
    fields(manifest, 'engine version kind operation specification termination outputs', '$.manifest')
    require(manifest['engine'] == 'mesa' and manifest['version'] == proposal['target_version']
            and manifest['kind'] == 'MODEL_ONLY' and manifest['operation'] == 'trajectory'
            and manifest['termination'] == 'MODEL_STOPPED', '$.manifest', 'agent_trajectory_identity')
    spec = manifest['specification']
    fields(spec, 'model parameters seed checkpoints time_unit', '$.manifest.specification')
    model = spec['model']
    fields(model, 'artifact_id revision sha256', '$.manifest.specification.model')
    require(all(type(model[k]) is str and bool(model[k]) for k in ('artifact_id', 'revision'))
            and model['sha256'] == proposal['code_sha256'], '$.manifest.specification.model',
            'agent_model_digest_mismatch')
    trajectory = proposal['trajectory']
    require(all(canonical(spec[k]) == canonical(trajectory[k]) for k in
                ('parameters', 'seed', 'checkpoints', 'time_unit')),
            '$.manifest.specification', 'agent_trajectory_specification_mismatch')
    refs = manifest['outputs']
    require(type(refs) is list and len(refs) == 2, '$.manifest.outputs', 'agent_output_set')
    points = _artifact(request['checkpoints'], refs[0], 'checkpoints.json')
    observations = _artifact(request['observations'], refs[1], 'observations.json')
    n = len(trajectory['checkpoints'])
    require(type(points) is list and type(observations) is list
            and len(points) == len(observations) == n + 1,
            '$.readback', 'agent_observation_count')
    frames = []
    for i, (point, observation) in enumerate(zip(points, observations)):
        fields(point, 'requested_time observed_time steps running collected_rows', '$.checkpoints')
        require(_time(point['requested_time'], i) and _time(point['observed_time'], i)
                and type(point['steps']) is int and point['steps'] == i
                and type(point['running']) is bool and point['running'] == (i < n)
                and type(point['collected_rows']) is int and point['collected_rows'] == i + 1,
                '$.checkpoints', 'agent_checkpoint_mismatch')
        fields(observation, 'collection_index collection_time values', '$.observations')
        require(type(observation['collection_index']) is int and observation['collection_index'] == i
                and _time(observation['collection_time'], i),
                '$.observations', 'agent_collection_order')
        fields(observation['values'], REPORTER, '$.observations.values')
        frames.append(observation['values'][REPORTER])
    verification = verify_prepared(prepare_python(request['job']), frames)
    return dict(proposal_sha256=prepared['proposal_sha256'], manifest_sha256=digest(request['manifest']),
                model=model, checkpoints_sha256=digest(request['checkpoints']),
                observations_sha256=digest(request['observations']), verification=verification,
                matched=verification['matched'], execution_attested=False,
                authority_granted=False, accepted=False)
