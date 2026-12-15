"""Standalone experiments on the existing compiler and native Mesa only.

No arbitrary code, model-supplied paths, external agents or second simulator.
A replay checks reproducibility in the current trusted runtime, not scientific
validity or proof of an external execution.
"""
from copy import deepcopy
import importlib.metadata

from compiler import compile_model
from interval_projection import project_intervals
from ir import Invalid, LIMIT, digest, fields, parse, require
from python_workflow import canonical

REPORT = 'model-translator-experiment/1'
MAX_STEPS = 128
PROJECTIONS = ('interval-requests/1', 'interval-requests/2', 'interval-requests/3')


def native_model(compiled, parameters, seed):
    """Shared gate for the two existing local execution routes."""
    try:
        installed = importlib.metadata.version('mesa')
    except importlib.metadata.PackageNotFoundError as exc:
        raise Invalid('$.runtime', 'native_mesa_unavailable') from exc
    require(installed == compiled['target_version'], '$.runtime', 'native_mesa_version_mismatch')
    namespace = {}
    exec(compile(compiled['code'], '<generated-model>', 'exec'), namespace)
    return namespace['CompiledModel'](deepcopy(parameters), seed)


def prepare_experiment(source, parameters, steps, seed):
    require(type(steps) is int and 1 <= steps <= MAX_STEPS, '$.steps', 'experiment_steps')
    require(type(seed) is int and 0 <= seed <= 2**32-1, '$.seed', 'experiment_seed')
    raw = parse(source)
    require(type(raw) is dict, '$', 'model_object_required')
    schema = raw.get('schema')
    projection = project_intervals(source) if schema in PROJECTIONS else None
    model_source = projection['model_source'] if projection else source
    compiled = compile_model(model_source)
    spec = parse(model_source)
    defaults = spec['parameters']
    require(type(parameters) is dict and set(parameters) == set(defaults), '$.parameters', 'parameter_names')
    require(all(type(v) is int and abs(v) <= 10**9 for v in parameters.values()),
            '$.parameters', 'parameter_values')
    if schema == 'interval-requests/1':
        require(parameters == defaults, '$.parameters', 'projection_parameters_fixed')
    model_schema = spec['schema']
    plan = dict(source_schema=schema, model_schema=model_schema, source_sha256=digest(source),
                model_source_sha256=compiled['source_sha256'], ir_sha256=compiled['ir_sha256'],
                code_sha256=compiled['code_sha256'], compiler=compiled['compiler'],
                target=compiled['target'], target_version=compiled['target_version'],
                parameters=deepcopy(parameters), seed=seed, steps=steps,
                step_axis='event_batch' if model_schema in ('model-translator/7','model-translator/8') else 'model_step',
                time=spec.get('time'), projection_steps=projection['observation_steps'] if projection else None)
    return plan, compiled


def _snapshot(model, schema, index, collector):
    require(type(model.steps) is int and model.steps == index
            and type(model.time) in (int, float) and model.time == index
            and type(model.running) is bool, '$.runtime', 'experiment_clock_mismatch')
    require(model.datacollector is collector, '$.runtime', 'experiment_collector_changed')
    values = collector.model_vars
    times = collector._collection_steps
    require(type(times) is list and len(times) == index+1 and type(times[-1]) in (int, float)
            and times[-1] == index and type(values) is dict
            and set(values) == set(collector.model_reporters)
            and all(type(v) is list and len(v) == index+1 for v in values.values()),
            '$.runtime', 'experiment_collection_mismatch')
    version = int(schema.rsplit('/', 1)[1])
    state = {}
    if version <= 6:
        state['groups'] = {key:[dict(a.state) for a in group] for key,group in model.groups.items()}
        if version >= 2: state['transfer_outcomes'] = model.transfer_outcomes
        if version >= 3: state['transaction_outcomes'] = model.transaction_outcomes
        if version >= 4:
            state.update(logical_tick=model.logical_tick, reservations=model.reservations,
                         capacity_outcomes=model.capacity_outcomes)
        if version >= 5: state.update(works=model.works, work_outcomes=model.work_outcomes)
    else:
        state.update(decision_time=model.decision_time, bookings=model.bookings, outcomes=model.outcomes)
        if version == 8:
            state.update(released_at=model.released_at, calendars=model.calendars,
                         risks=model.reservation_risks())
    # Canonical JSON normalizes declared tuple rows; copying also prevents later
    # model updates from modifying historical observations.
    return parse(canonical(dict(step=index, running=model.running,
                                reporters={k:v[-1] for k,v in values.items()}, state=state)))


def run_experiment(source, parameters, steps, seed):
    plan, compiled = prepare_experiment(source, parameters, steps, seed)
    model = native_model(compiled, parameters, seed)
    collector = model.datacollector
    frames = []
    frame_bytes = 0
    for i in range(steps+1):
        if i:
            if not model.running: break
            model.run_until(i)
        frame = _snapshot(model, plan['model_schema'], i, collector)
        frame_bytes += len(canonical(frame).encode('utf-8')) + 1
        require(frame_bytes <= LIMIT, '$.frames', 'experiment_result_size')
        frames.append(frame)
    report = dict(schema=REPORT, plan=plan, plan_sha256=digest(canonical(plan)),
                  frames=frames, executed_steps=len(frames)-1,
                  termination='MODEL_STOPPED' if not model.running else 'HORIZON_REACHED',
                  accepted=False, execution_attested=False)
    report['report_sha256'] = digest(canonical(report))
    require(len(canonical(report).encode('utf-8'))+1 <= LIMIT, '$.report', 'experiment_result_size')
    return report


def replay_experiment(source, report_text):
    report = parse(report_text)
    fields(report, 'schema plan plan_sha256 frames executed_steps termination accepted execution_attested report_sha256', '$.report')
    require(report['schema'] == REPORT, '$.report.schema', 'unsupported_schema')
    require(report['report_sha256'] == digest(canonical({k:v for k,v in report.items() if k!='report_sha256'})),
            '$.report.report_sha256', 'experiment_report_digest_mismatch')
    plan = report['plan']
    fields(plan, 'source_schema model_schema source_sha256 model_source_sha256 ir_sha256 code_sha256 compiler target target_version parameters seed steps step_axis time projection_steps', '$.plan')
    prepared, _ = prepare_experiment(source, plan['parameters'], plan['steps'], plan['seed'])
    require(canonical(plan) == canonical(prepared) and report['plan_sha256'] == digest(canonical(prepared)),
            '$.plan', 'experiment_plan_mismatch')
    actual = run_experiment(source, plan['parameters'], plan['steps'], plan['seed'])
    return dict(matched=canonical(actual)==canonical(report), plan_sha256=actual['plan_sha256'],
                expected_report_sha256=report['report_sha256'], actual_report_sha256=actual['report_sha256'],
                accepted=False, execution_attested=False)
