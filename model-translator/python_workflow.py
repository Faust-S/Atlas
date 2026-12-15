"""Prepare an explicitly selected Python ledger fixture and check a returned trace.

This interface binds the exact source, projection, code and observations. It
never executes a model or accepts a host's claim of real-world execution.
"""
import json
from compiler import compile_model, digest, fields, parse, require, Invalid
from python_projection import extract_python, SCHEMA as FIXED
from python_calendar import inspect_python_calendar, verify_calendar_projection, SCHEMA as CALENDAR
from python_observations import evaluate_observations

JOB = 'capacity-ledger-python-job/1'
TRACE = 'capacity-ledger-python-trace/1'
PROFILES = ('fixed_capacity', 'calendar_capacity')


def canonical(value):
    try:
        return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(',', ':'), allow_nan=False)
    except (ValueError, TypeError, RecursionError, OverflowError) as exc:
        raise Invalid('$.value', 'noncanonical_json') from exc


def prepare_python(text):
    raw = parse(text)
    fields(raw, 'schema profile module source_name function planned_unit python target', '$')
    require(raw['schema'] == JOB, '$.schema', 'unsupported_schema')
    require(raw['profile'] in PROFILES, '$.profile', 'unsupported_source_profile')
    require(type(raw['function']) is str and len(raw['function']) <= 160 and raw['function'].isidentifier(), '$.function', 'invalid_identifier')
    require(raw['target'] == 'mesa', '$.target', 'unsupported_target')
    source = {k: raw[k] for k in ('module', 'source_name', 'planned_unit', 'python')}
    fixed = raw['profile'] == 'fixed_capacity'
    if fixed:
        e = extract_python(canonical(dict(source, schema=FIXED, function=raw['function'])))
        locator = e['function_source']
    else:
        report = inspect_python_calendar(canonical(dict(source, schema=CALENDAR, functions=[raw['function']])))
        e = report['candidates'][0]
        if e['kind'] == 'UNRESOLVED':
            raise Invalid(e['diagnostic']['path'], e['diagnostic']['code'])
        require(e['kind'] == 'CALENDAR_MODEL_PROJECTION', '$.function', 'not_model_projection')
        locator = e['source_locator']
    projection = e['projection']
    result = compile_model(projection['model_source'], raw['target'])
    n = len(e['expectations'])
    require(projection['observation_steps'] == n, '$.projection', 'unsupported_observation_schedule')
    frame_fields = ['decision_time', 'bookings', 'outcomes'] if fixed else ['decision_time', 'bookings', 'released_at', 'calendars', 'outcomes', 'risks']
    manifest = dict(schema=JOB, profile=raw['profile'], function=raw['function'], function_source=locator,
                    job_sha256=digest(text), python_sha256=digest(raw['python']),
                    structured_source_sha256=digest(e['structured_source']), model_source_sha256=result['source_sha256'],
                    compiler=result['compiler'], target=result['target'], target_version=result['target_version'],
                    ir_sha256=result['ir_sha256'], code_sha256=result['code_sha256'],
                    observations_sha256=digest(canonical({k:e[k] for k in ('expectations','checks','resource_context')})),
                    runtime=dict(entrypoint='CompiledModel', parameters={}, rng=17, steps=n, frame_fields=frame_fields))
    return dict(manifest=manifest, plan_sha256=digest(canonical(manifest)), extraction=e, result=result,
                source_executed=False, executed=False, accepted=False)


def validate_history(prepared, frames):
    """Check the envelope and append-only history, not the booking algorithm."""
    e = prepared['extraction']; m = prepared['manifest']; fixed = m['profile'] == 'fixed_capacity'
    spec = parse(e['structured_source']); events = spec['requests'] if fixed else spec['events']
    require(type(frames) is list and len(frames) == len(events)+1, '$.trace', 'observation_frame_count')
    bookings = []; outcomes = []
    calendars = {key: row['calendar'] for key,row in spec['capacities'].items() if 'calendar' in row}
    def calendar_view():
        return {key:dict(revision=c['revision'],source=c['source'],windows=[[w['start'],w['end'],w['units']] for w in c['windows']]) for key,c in calendars.items()}
    for i, frame in enumerate(frames):
        path = f'$.trace[{i}]'
        require(type(frame) is list and len(frame) == len(m['runtime']['frame_fields']), path, 'observation_frame_shape')
        require(frame[0] is None if i==0 else type(frame[0]) is int and frame[0]==i-1, path, 'observation_frame_time')
        rows, history = frame[1],frame[2 if fixed else 4]
        require(type(rows) is list and type(history) is list and len(history)==i and len(rows)<=i*16, path, 'observation_frame_shape')
        require(canonical(history[:-1])==canonical(outcomes) if i else not history, path, 'observation_history_changed')
        if i:
            ev = events[i-1]; outcome = history[-1]; kind = 'book' if fixed else ev['kind']
            require(type(outcome) is dict, path, 'observation_outcome_shape')
            ident = dict(phase=i-1, request=ev['id'], work=ev['work'], submitted=i-1) if fixed else dict(phase=i-1,event=ev['id'],kind=kind,submitted=i-1)
            require(all(k in outcome and canonical(outcome[k])==canonical(v) for k,v in ident.items()), path, 'observation_event_order')
            status = outcome.get('status')
            if kind=='book':
                require(status in ('RESERVED','INSUFFICIENT_CAPACITY','WORK_ALREADY_RESERVED'),path,'observation_outcome_status')
                keys = set(ident)|{'status','blocked_pool'}| (set() if fixed else {'reason'})
                require(set(outcome)==keys,path,'observation_outcome_shape')
                blocked=outcome['blocked_pool']; needs={v['pool'] for v in ev['needs']}
                require(blocked in needs if status=='INSUFFICIENT_CAPACITY' and type(blocked) is str else blocked is None and status!='INSUFFICIENT_CAPACITY',path,'observation_blocked_pool')
                if not fixed:
                    want = None if status=='RESERVED' else 'WORK_ALREADY_RESERVED' if status=='WORK_ALREADY_RESERVED' else 'CALENDAR_CAPACITY_EXCEEDED' if blocked in calendars else 'CAPACITY_EXCEEDED'
                    require(outcome['reason']==want,path,'observation_outcome_reason')
                exists = any(b['work']==ev['work'] for b in bookings)
                require((status=='WORK_ALREADY_RESERVED') == exists,path,'observation_duplicate_work')
                if status=='RESERVED':
                    bookings.extend(dict(request=ev['id'],work=ev['work'],pool=n['pool'],start=ev['start'],end=ev['end'],amount=n['amount']) for n in ev['needs'])
            else:
                require(kind=='update_calendar' and status=='CALENDAR_UPDATED' and set(outcome)==set(ident)|{'status','pool','risks'} and outcome['pool']==ev['pool'] and type(outcome['risks']) is list,path,'observation_outcome_shape')
                calendars[ev['pool']]=ev['calendar']
            outcomes.append(outcome)
        require(canonical(rows)==canonical(bookings),path,'observation_booking_history')
        if not fixed:
            require(frame[2]=={} and canonical(frame[3])==canonical(calendar_view()) and type(frame[5]) is list,path,'observation_calendar_history')
            for r in frame[5]:
                fields(r,'resource start end used_units available_units works',path+'.risks')
                require(type(r['resource']) is str and r['resource'] in spec['capacities'] and all(type(r[k]) is int for k in ('start','end','used_units','available_units')) and 0<=r['start']<r['end'] and r['used_units']>r['available_units']>=0 and type(r['works']) is list and all(type(k) is str for k in r['works']),path,'observation_risk_shape')
            if i and events[i-1]['kind']=='update_calendar':
                require(canonical(outcomes[-1]['risks'])==canonical([r for r in frame[5] if r['resource']==events[i-1]['pool']]),path,'observation_risk_history')


def verify_prepared(prepared, frames):
    """Observation checks on caller-provided JSON history, not proof of execution."""
    # Canonicalize first so malformed nonfinite/deep values cannot escape as host errors.
    trace_sha = digest(canonical(frames))
    validate_history(prepared, frames)
    fixed = prepared['manifest']['profile']=='fixed_capacity'
    try:
        report = (evaluate_observations if fixed else verify_calendar_projection)(prepared['extraction'], frames)
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        if isinstance(exc, Invalid): raise
        raise Invalid('$.trace','observation_value_unavailable') from exc
    return dict(plan_sha256=prepared['plan_sha256'], trace_sha256=trace_sha,
                report=report, matched=report['matched'], accepted=False, execution_attested=False)


def verify_python_trace(text):
    raw = parse(text)
    fields(raw, 'schema job plan_sha256 frames', '$')
    require(raw['schema']==TRACE, '$.schema', 'unsupported_schema')
    prepared = prepare_python(raw['job'])
    require(raw['plan_sha256']==prepared['plan_sha256'], '$.plan_sha256', 'plan_digest_mismatch')
    return verify_prepared(prepared, raw['frames'])
