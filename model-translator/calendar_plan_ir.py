"""Planned obligations with declared calendars and externally admitted releases."""
from dataclasses import dataclass
import json
from ir import digest, fields, integer, require
from capacity_ir import Pool, load_time, unit
from planned_ir import Booking, load_planned, name

SCHEMA = 'model-translator/8'
PROJECTION = 'interval-requests/3'


@dataclass(frozen=True)
class Window:
    start: int
    end: int
    units: int


@dataclass(frozen=True)
class Calendar:
    revision: str
    source: str
    windows: tuple[Window, ...]


@dataclass(frozen=True)
class CalendarUpdate:
    id: str
    source: str
    submitted: int
    pool: str
    calendar: Calendar


@dataclass(frozen=True)
class Release:
    id: str
    source: str
    submitted: int
    work: str


@dataclass(frozen=True)
class CalendarPlan:
    schema: str
    id: str
    decision_unit: str
    planned_unit: str
    pools: tuple[Pool, ...]
    initial_calendars: tuple[tuple[str, Calendar], ...]
    events: tuple[Booking | CalendarUpdate | Release, ...]

    def fingerprint(self):
        return digest(json.dumps(self, default=vars, ensure_ascii=True, sort_keys=True, separators=(',', ':')))


def locator(value, path):
    require(type(value) is str and 1 <= len(value) <= 256 and value.strip() and value.isprintable(), path, 'source_locator_required')
    return value


def calendar(raw, ceiling, path):
    fields(raw, 'revision source windows', path)
    rev = locator(raw['revision'], path+'.revision')
    source = locator(raw['source'], path+'.source')
    require(source.startswith('model://'), path+'.source', 'model_calendar_source_required')
    windows = raw['windows']
    require(type(windows) is list and 1 <= len(windows) <= 128, path+'.windows', 'calendar_window_count')
    entries = []
    last = -1
    for i, w in enumerate(windows):
        pos = f'{path}.windows[{i}]'
        fields(w, 'start end units', pos)
        a, b = integer(w['start'], pos+'.start'), integer(w['end'], pos+'.end')
        q = integer(w['units'], pos+'.units')
        require(0 <= a < b, pos, 'invalid_interval')
        require(a >= last, pos+'.start', 'calendar_overlap_or_unsorted')
        require(0 <= q <= ceiling, pos+'.units', 'calendar_capacity_range')
        entries.append(Window(a, b, q)); last = b
    return Calendar(rev, source, tuple(entries))


def load_calendar_plan(m):
    fields(m, 'schema id parameters time capacities phases', '$')
    require(m['schema'] == SCHEMA, '$.schema', 'unsupported_schema')
    require(type(m['parameters']) is dict and not m['parameters'], '$.parameters', 'fixed_booking_parameters')
    key = name(m['id'], '$.id')
    fields(m['time'], 'decision_unit planned_unit', '$.time')
    decision = unit(m['time']['decision_unit'], '$.time.decision_unit')
    planned = unit(m['time']['planned_unit'], '$.time.planned_unit')
    raw = m['capacities']
    require(type(raw) is dict and 1 <= len(raw) <= 16, '$.capacities', 'capacity_map_size')
    base = {}
    for k,v in raw.items():
        fields(v, 'units unit calendar' if type(v) is dict and 'calendar' in v else 'units unit', '$.capacities.'+k)
        base[k] = {n:v[n] for n in ('units','unit')}
    _, pools = load_time({'unit':planned}, base)
    known = {p.name:p.units for p in pools}
    calendars = tuple((k, calendar(v['calendar'], known[k], '$.capacities.'+k+'.calendar')) for k,v in raw.items() if 'calendar' in v)
    rows = m['phases']
    require(type(rows) is list and 1 <= len(rows) <= 64, '$.phases', 'request_count')
    seen, result, last = set(), [], -1
    for i,row in enumerate(rows):
        pos = f'$.phases[{i}]'
        require(type(row) is dict, pos, 'phase_required')
        kind = row.get('kind')
        require(kind in ('book','update_calendar','release_unstarted'), pos+'.kind', 'unsupported_phase')
        extras = {'book':'work start end needs','update_calendar':'pool calendar','release_unstarted':'work'}[kind]
        fields(row, 'kind id source submitted '+extras, pos)
        rid = name(row['id'],pos+'.id')
        require(rid not in seen,pos+'.id','duplicate_request')
        source = locator(row['source'],pos+'.source')
        at = integer(row['submitted'],pos+'.submitted')
        require(at >= 0,pos+'.submitted','negative_submission')
        require(at >= last,pos+'.submitted','nonchronological_submissions')
        if kind=='book':
            # Reuse the exact prior validator, translate diagnostic paths.
            from ir import Invalid
            try:
                b = load_planned(dict(schema='model-translator/7',id=key,parameters={},time=m['time'],capacities=base,phases=[{k:v for k,v in row.items() if k!='kind'}])).bookings[0]
            except Invalid as e:
                raise Invalid(e.path.replace('$.phases[0]',pos,1),e.code) from e
            result.append(b)
        elif kind=='release_unstarted':
            result.append(Release(rid,source,at,name(row['work'],pos+'.work')))
        else:
            pool=row['pool']
            require(type(pool) is str and pool in known,pos+'.pool','unknown_capacity_pool')
            result.append(CalendarUpdate(rid,source,at,pool,calendar(row['calendar'],known[pool],pos+'.calendar')))
        seen.add(rid); last=at
    return CalendarPlan(SCHEMA,key,decision,planned,pools,calendars,tuple(result))


def project_calendar_plan(source,text):
    fields(source,'schema id time capacities events','$')
    require(source['schema']==PROJECTION,'$.schema','unsupported_schema')
    m=dict(schema=SCHEMA,id=source['id'],parameters={},time=source['time'],capacities=source['capacities'],phases=source['events'])
    model=load_calendar_plan(m)
    projected=json.dumps(m,ensure_ascii=True,separators=(',',':'))
    mapping=[dict(event_path=f'$.events[{i}]',phase_path=f'$.phases[{i}]',source_locator=e.source,event_id=e.id,submitted=e.submitted,kind=source['events'][i]['kind']) for i,e in enumerate(model.events)]
    return dict(projection=PROJECTION,source_sha256=digest(text),model_source=projected,model_source_sha256=digest(projected),mapping=mapping,observation_steps=len({e.submitted for e in model.events}),scope='separate_time_axes; ordered_atomic_booking; declared_calendar_replacement; historical_release; risk_not_breach; upstream_admission_required')
