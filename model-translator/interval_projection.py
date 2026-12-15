"""Lower chronological single-pool interval requests into the existing timed IR.

No capacity decision is made here. Input represents requests, not accepted work.
"""
import json
from ir import IDENT, digest, fields, integer, parse, require, load_ir
from capacity_ir import load_time

SCHEMA = 'interval-requests/1'


def project_intervals(text):
    source = parse(text)
    if type(source) is dict and source.get('schema') == 'interval-requests/3':
        from calendar_plan_ir import project_calendar_plan
        return project_calendar_plan(source, text)
    if type(source) is dict and source.get('schema') == 'interval-requests/2':
        from planned_ir import project_planned
        return project_planned(source, text)
    fields(source, 'schema id time capacities requests', '$')
    require(source['schema'] == SCHEMA, '$.schema', 'unsupported_schema')
    require(type(source['id']) is str and IDENT.fullmatch(source['id']), '$.id', 'invalid_identifier')
    _, pools = load_time(source['time'], source['capacities'])
    requests = source['requests']
    require(type(requests) is list and 1 <= len(requests) <= 64, '$.requests', 'request_count')
    pool_names = {p.name for p in pools}
    phases, mapping, seen = [], [], set()
    previous = -1
    horizon = 0
    for i, row in enumerate(requests):
        path = f'$.requests[{i}]'
        fields(row, 'id source pool amount start end', path)
        key = row['id']
        require(type(key) is str and IDENT.fullmatch(key), path+'.id', 'invalid_identifier')
        require(key not in seen, path+'.id', 'duplicate_request')
        locator = row['source']
        require(type(locator) is str and 1 <= len(locator) <= 256 and locator.strip() and locator.isprintable(), path+'.source', 'source_locator_required')
        require(type(row['pool']) is str and row['pool'] in pool_names, path+'.pool', 'unknown_capacity_pool')
        start, end = integer(row['start'], path+'.start'), integer(row['end'], path+'.end')
        require(0 <= start < end, path, 'invalid_interval')
        require(start >= previous, path+'.start', 'nonchronological_requests')
        amount = integer(row['amount'], path+'.amount')
        require(amount > 0, path+'.amount', 'positive_amount_required')
        seen.add(key)
        previous = start
        horizon = max(horizon, end+1)
        phases.append(dict(kind='reserve', source=locator, key=key, holder=dict(group='requester', index=i), pool=row['pool'], when=dict(op='eq', args=[{'clock':'tick'},start+1]), amount=amount, duration=end-start))
        mapping.append(dict(request_path=path, phase_path=f'$.phases[{i}]', source_locator=locator, request_id=key, original_start=start, original_end=end, attempt_tick=start+1, expiry_tick=end+1))
    # These placeholders identify the requests, not actual owners, enterprises or rights.
    model = dict(schema='model-translator/4', id=source['id'], parameters={'projection':1}, groups={'requester':{'count':len(requests),'initial':{'marker':0}}}, phases=phases, resources={}, time=source['time'], capacities=source['capacities'])
    projected = json.dumps(model, ensure_ascii=True, separators=(',', ':'))
    load_ir(projected)
    return dict(projection=SCHEMA, source_sha256=digest(text), model_source=projected, model_source_sha256=digest(projected), mapping=mapping, tick_offset=1, observation_steps=horizon, scope='constant_capacity; unique_chronological_requests; single_pool_per_request; no_early_release; no_retry; request_placeholders; half_open_intervals')
