"""One-shot work bound to a dedicated capacity lease and optional settlement."""
from dataclasses import dataclass
from ir import Expr, IDENT, expression, fields, require
from capacity_ir import ReservePhase
from resource_ir import TransferPhase
from transaction_ir import load_transaction


@dataclass(frozen=True)
class StartWork:
    source: str
    key: str
    reservation: str
    guard: Expr
    duration: Expr


@dataclass(frozen=True)
class SettleWork:
    source: str
    key: str
    legs: tuple[TransferPhase, ...]


def name(value, path):
    require(type(value) is str and IDENT.fullmatch(value) is not None, path, 'invalid_identifier')
    return value


def load_work_phase(rule, groups, params, resources, declarations, path):
    if rule['kind'] == 'settle_work':
        fields(rule, 'kind source work legs', path)
        key = name(rule['work'], path+'.work')
        tx = load_transaction(dict(kind='transaction', source=rule['source'], legs=rule['legs']), groups, params, resources, path)
        return SettleWork(tx.source, key, tx.legs)
    fields(rule, 'kind source work reservation when duration', path)
    source = rule['source']
    require(type(source) is str and 1 <= len(source) <= 256 and source.strip() and source.isprintable(), path+'.source', 'source_locator_required')
    key = name(rule['work'], path+'.work')
    lease = name(rule['reservation'], path+'.reservation')
    require(lease in declarations, path+'.reservation', 'unknown_reservation_key')
    holder = declarations[lease].holder
    state = groups[holder.group]['initial']
    guard = expression(rule['when'], state, params, path+'.when', clock=True)
    duration = expression(rule['duration'], state, params, path+'.duration', clock=True)
    require(guard.type == 'bool', path+'.when', 'boolean_required')
    require(duration.type == 'int', path+'.duration', 'integer_required')
    return StartWork(source, key, lease, guard, duration)


def check_work_links(rules):
    works, leases, settlements = set(), set(), set()
    for i, rule in enumerate(rules):
        if isinstance(rule, StartWork):
            require(rule.key not in works, f'$.phases[{i}].work', 'duplicate_work')
            require(rule.reservation not in leases, f'$.phases[{i}].reservation', 'shared_work_reservation')
            works.add(rule.key)
            leases.add(rule.reservation)
    for i, rule in enumerate(rules):
        if isinstance(rule, SettleWork):
            require(rule.key in works, f'$.phases[{i}].work', 'unknown_work')
            require(rule.key not in settlements, f'$.phases[{i}].work', 'duplicate_settlement')
            settlements.add(rule.key)
