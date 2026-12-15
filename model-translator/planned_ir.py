"""Validated planned bookings: submission order and planned slots are distinct."""
from dataclasses import dataclass
import json
from ir import IDENT, digest, fields, integer, require
from capacity_ir import Pool, load_time, unit

SCHEMA = 'model-translator/7'
PROJECTION = 'interval-requests/2'


@dataclass(frozen=True)
class Need:
    pool: str
    amount: int


@dataclass(frozen=True)
class Booking:
    id: str
    work: str
    source: str
    submitted: int
    start: int
    end: int
    needs: tuple[Need, ...]


@dataclass(frozen=True)
class PlannedIR:
    schema: str
    id: str
    decision_unit: str
    planned_unit: str
    pools: tuple[Pool, ...]
    bookings: tuple[Booking, ...]

    def fingerprint(self):
        return digest(json.dumps(self, default=vars, ensure_ascii=True, sort_keys=True, separators=(',', ':')))


def name(value, path):
    require(type(value) is str and IDENT.fullmatch(value), path, 'invalid_identifier')
    return value


def load_planned(m):
    fields(m, 'schema id parameters time capacities phases', '$')
    require(type(m['parameters']) is dict and not m['parameters'], '$.parameters', 'fixed_booking_parameters')
    require(m['schema'] == SCHEMA, '$.schema', 'unsupported_schema')
    key = name(m['id'], '$.id')
    fields(m['time'], 'decision_unit planned_unit', '$.time')
    decision_unit = unit(m['time']['decision_unit'], '$.time.decision_unit')
    planned_unit = unit(m['time']['planned_unit'], '$.time.planned_unit')
    _, pools = load_time({'unit': planned_unit}, m['capacities'])
    known = {p.name for p in pools}
    rows = m['phases']
    require(type(rows) is list and 1 <= len(rows) <= 64, '$.phases', 'request_count')
    result, ids = [], set()
    last = -1
    for i, row in enumerate(rows):
        path = f'$.phases[{i}]'
        fields(row, 'id work source submitted start end needs', path)
        rid, work = name(row['id'], path+'.id'), name(row['work'], path+'.work')
        require(rid not in ids, path+'.id', 'duplicate_request')
        source = row['source']
        require(type(source) is str and 1 <= len(source) <= 256 and source.strip() and source.isprintable(), path+'.source', 'source_locator_required')
        at = integer(row['submitted'], path+'.submitted')
        require(at >= 0, path+'.submitted', 'negative_submission')
        require(at >= last, path+'.submitted', 'nonchronological_submissions')
        start, end = integer(row['start'], path+'.start'), integer(row['end'], path+'.end')
        require(0 <= start < end, path, 'invalid_interval')
        needs = row['needs']
        require(type(needs) is list and 1 <= len(needs) <= 16, path+'.needs', 'need_count')
        entries, used = [], set()
        for j, need in enumerate(needs):
            pos = f'{path}.needs[{j}]'
            fields(need, 'pool amount', pos)
            pool = need['pool']
            require(type(pool) is str and pool in known, pos+'.pool', 'unknown_capacity_pool')
            require(pool not in used, pos+'.pool', 'duplicate_pool')
            amount = integer(need['amount'], pos+'.amount')
            require(amount > 0, pos+'.amount', 'positive_amount_required')
            entries.append(Need(pool, amount)); used.add(pool)
        result.append(Booking(rid, work, source, at, start, end, tuple(entries)))
        ids.add(rid); last = at
    return PlannedIR(SCHEMA, key, decision_unit, planned_unit, pools, tuple(result))


def project_planned(source, text):
    fields(source, 'schema id time capacities requests', '$')
    require(source['schema'] == PROJECTION, '$.schema', 'unsupported_schema')
    m = dict(schema=SCHEMA, id=source['id'], parameters={}, time=source['time'], capacities=source['capacities'], phases=source['requests'])
    model = load_planned(m)
    projected = json.dumps(m, ensure_ascii=True, separators=(',', ':'))
    mapping = [dict(request_path=f'$.requests[{i}]', phase_path=f'$.phases[{i}]', source_locator=r.source, request_id=r.id, work=r.work, submitted=r.submitted, original_start=r.start, original_end=r.end) for i,r in enumerate(model.bookings)]
    return dict(projection=PROJECTION, source_sha256=digest(text), model_source=projected, model_source_sha256=digest(projected), mapping=mapping, observation_steps=len({r.submitted for r in model.bookings}), scope='separate_submission_and_planned_axes; ordered_atomic_multi_pool_booking; constant_capacity; retain_accepted_work_history; no_release; no_calendar')
