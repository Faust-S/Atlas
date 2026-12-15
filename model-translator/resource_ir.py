"""Explicit, bounded transfers of conserved integer resources."""
from dataclasses import dataclass
from ir import Expr, IDENT, ModelIR, expression, fields, require


@dataclass(frozen=True)
class Endpoint:
    group: str
    index: int


@dataclass(frozen=True)
class TransferPhase:
    source: str
    sender: Endpoint
    receiver: Endpoint
    resource: str
    guard: Expr
    amount: Expr


@dataclass(frozen=True)
class ResourceModelIR(ModelIR):
    resources: tuple[tuple[str, str], ...]


def validate_resources(raw, groups):
    require(type(raw) is dict and 1 <= len(raw) <= 16, '$.resources', 'resource_map_size')
    for key, unit in raw.items():
        path = '$.resources.'+key
        require(IDENT.fullmatch(key) is not None, path, 'invalid_identifier')
        require(type(unit) is str and 1 <= len(unit) <= 48 and unit.strip() and unit.isprintable(), path, 'unit_required')
        values = [g['initial'][key] for g in groups.values() if key in g['initial']]
        require(values and min(values) >= 0, path, 'nonnegative_resource_required')
    return raw


def endpoint(raw, groups, path):
    fields(raw, 'group index', path)
    group, index = raw['group'], raw['index']
    require(type(group) is str and group in groups, path+'.group', 'unknown_group')
    require(type(index) is int and 0 <= index < groups[group]['count'], path+'.index', 'unknown_agent_index')
    return Endpoint(group, index)


def load_transfer(rule, groups, params, resources, path):
    fields(rule, 'kind source from to resource when amount', path)
    source = rule['source']
    require(type(source) is str and 1 <= len(source) <= 256 and source.strip() and source.isprintable(), path+'.source', 'source_locator_required')
    sender = endpoint(rule['from'], groups, path+'.from')
    receiver = endpoint(rule['to'], groups, path+'.to')
    require(sender != receiver, path+'.to', 'same_endpoint')
    resource = rule['resource']
    require(type(resource) is str and resource in resources, path+'.resource', 'unknown_resource')
    s, r = groups[sender.group]['initial'], groups[receiver.group]['initial']
    require(resource in s and resource in r, path+'.resource', 'resource_missing_at_endpoint')
    guard = expression(rule['when'], s, params, path+'.when', receiver=r)
    amount = expression(rule['amount'], s, params, path+'.amount', receiver=r)
    require(guard.type == 'bool', path+'.when', 'boolean_required')
    require(amount.type == 'int', path+'.amount', 'integer_required')
    return TransferPhase(source, sender, receiver, resource, guard, amount)
