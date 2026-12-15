"""Fixed-capacity pools with model-time leases, not physical stock."""
from dataclasses import dataclass
from ir import Expr, IDENT, expression, fields, require
from resource_ir import Endpoint, ResourceModelIR, endpoint


@dataclass(frozen=True)
class Pool:
    name: str
    units: int
    unit: str


@dataclass(frozen=True)
class ReservePhase:
    source: str
    key: str
    holder: Endpoint
    pool: str
    guard: Expr
    amount: Expr
    duration: Expr


@dataclass(frozen=True)
class ReleasePhase:
    source: str
    key: str
    holder: Endpoint
    guard: Expr


@dataclass(frozen=True)
class TimedModelIR(ResourceModelIR):
    time_unit: str
    pools: tuple[Pool, ...]


def unit(value, path):
    require(type(value) is str and 1 <= len(value) <= 48 and value.strip() and value.isprintable(), path, 'unit_required')
    return value


def load_time(raw, capacities):
    fields(raw, 'unit', '$.time')
    time_unit = unit(raw['unit'], '$.time.unit')
    require(type(capacities) is dict and 1 <= len(capacities) <= 16, '$.capacities', 'capacity_map_size')
    pools = []
    for key, row in capacities.items():
        path = '$.capacities.'+key
        require(IDENT.fullmatch(key) is not None, path, 'invalid_identifier')
        fields(row, 'units unit', path)
        require(type(row['units']) is int and 0 <= row['units'] <= 10**9, path+'.units', 'capacity_range')
        pools.append(Pool(key, row['units'], unit(row['unit'], path+'.unit')))
    return time_unit, tuple(pools)


def load_capacity_phase(rule, groups, params, pools, path):
    reserve = rule['kind'] == 'reserve'
    fields(rule, 'kind source key holder pool when amount duration' if reserve else 'kind source key holder when', path)
    source, key = rule['source'], rule['key']
    require(type(source) is str and 1 <= len(source) <= 256 and source.strip() and source.isprintable(), path+'.source', 'source_locator_required')
    require(type(key) is str and IDENT.fullmatch(key) is not None, path+'.key', 'invalid_identifier')
    holder = endpoint(rule['holder'], groups, path+'.holder')
    s = groups[holder.group]['initial']
    guard = expression(rule['when'], s, params, path+'.when', clock=True)
    require(guard.type == 'bool', path+'.when', 'boolean_required')
    if not reserve:
        return ReleasePhase(source, key, holder, guard)
    pool = rule['pool']
    require(type(pool) is str and pool in {p.name for p in pools}, path+'.pool', 'unknown_capacity_pool')
    amount = expression(rule['amount'], s, params, path+'.amount', clock=True)
    duration = expression(rule['duration'], s, params, path+'.duration', clock=True)
    require(amount.type == 'int', path+'.amount', 'integer_required')
    require(duration.type == 'int', path+'.duration', 'integer_required')
    return ReservePhase(source, key, holder, pool, guard, amount, duration)


def check_links(rules):
    declared = {}
    for i, rule in enumerate(rules):
        if isinstance(rule, ReservePhase):
            require(rule.key not in declared, f'$.phases[{i}].key', 'duplicate_reservation_key')
            declared[rule.key] = rule.holder
    for i, rule in enumerate(rules):
        if isinstance(rule, ReleasePhase):
            require(rule.key in declared, f'$.phases[{i}].key', 'unknown_reservation_key')
            require(rule.holder == declared[rule.key], f'$.phases[{i}].holder', 'reservation_holder_mismatch')
