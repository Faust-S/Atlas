"""Immutable target-independent IR for the explicitly supported subset."""
from dataclasses import dataclass
import hashlib
import json
import re

LIMIT = 131072
IDENT = re.compile(r'[A-Za-z][A-Za-z0-9_]{0,47}\Z')


class Invalid(ValueError):
    def __init__(self, path, code):
        self.path, self.code = path, code
        super().__init__(f'{path}: {code}')


def require(ok, path, code):
    if not ok:
        raise Invalid(path, code)


def digest(text):
    try:
        return hashlib.sha256(text.encode('utf-8')).hexdigest()
    except UnicodeEncodeError as e:
        raise Invalid('$', 'invalid_unicode') from e


def parse(text):
    require(type(text) is str, '$', 'source_required')
    digest(text)
    require(len(text.encode('utf-8')) <= LIMIT, '$', 'source_size')
    def pairs(items):
        obj = {}
        for k, v in items:
            require(k not in obj, '$', 'duplicate_key')
            obj[k] = v
        return obj
    def constant(_):
        raise Invalid('$', 'nonfinite')
    try:
        return json.loads(text, object_pairs_hook=pairs, parse_constant=constant)
    except (json.JSONDecodeError, RecursionError, OverflowError) as e:
        raise Invalid('$', 'invalid_json') from e
    except ValueError as e:
        if isinstance(e, Invalid):
            raise
        raise Invalid('$', 'invalid_json') from e


def fields(obj, keys, path):
    require(type(obj) is dict and set(obj) == set(keys.split()), path, 'unsupported_fields')


def integer(v, path):
    require(type(v) is int and abs(v) <= 10**9, path, 'integer_required')
    return v


def names(obj, path):
    require(type(obj) is dict and 1 <= len(obj) <= 32, path, 'map_size')
    for k, v in obj.items():
        require(IDENT.fullmatch(k) is not None, path, 'invalid_identifier')
        integer(v, f'{path}.{k}')
    return obj


@dataclass(frozen=True)
class Expr:
    kind: str
    value: str | int | None
    args: tuple['Expr', ...]
    type: str


@dataclass(frozen=True)
class Group:
    name: str
    count: int
    initial: tuple[tuple[str, int], ...]


@dataclass(frozen=True)
class Phase:
    group: str
    source: str
    guard: Expr
    updates: tuple[tuple[str, Expr], ...]


@dataclass(frozen=True)
class ModelIR:
    schema: str
    id: str
    parameters: tuple[tuple[str, int], ...]
    groups: tuple[Group, ...]
    phases: tuple[Phase, ...]

    def fingerprint(self):
        # Ordered arrays preserve declaration/activation order; provenance is included.
        return digest(json.dumps(self, default=vars, ensure_ascii=True, sort_keys=True, separators=(',', ':')))


def expression(x, state, params, path, depth=0, receiver=None, clock=False):
    require(depth <= 12, path, 'expression_depth')
    if type(x) is int:
        return Expr('literal', integer(x, path), (), 'int')
    require(type(x) is dict, path, 'expression_required')
    if set(x) == {'clock'}:
        require(clock and x['clock'] == 'tick', path, 'unsupported_clock_reference')
        return Expr('clock', 'tick', (), 'int')
    if set(x) in ({'state'}, {'param'}, {'receiver'}):
        kind, key = next(iter(x.items()))
        table = {'state': state, 'param': params, 'receiver': receiver or {}}[kind]
        require(type(key) is str and key in table, path, 'unknown_reference')
        return Expr(kind, key, (), 'int')
    fields(x, 'op args', path)
    op, args = x['op'], x['args']
    require(type(op) is str and op in ('add', 'sub', 'lt', 'le', 'eq', 'ge', 'gt'), path, 'unsupported_operator')
    require(type(args) is list and len(args) == 2, path, 'binary_arguments')
    a = expression(args[0], state, params, path+'.args[0]', depth+1, receiver, clock)
    b = expression(args[1], state, params, path+'.args[1]', depth+1, receiver, clock)
    require(a.type == b.type == 'int', path, 'operand_type')
    return Expr('binary', op, (a, b), 'int' if op in ('add', 'sub') else 'bool')


def load_ir(text):
    m = parse(text)
    if type(m) is dict and m.get('schema') == 'model-translator/8':
        from calendar_plan_ir import load_calendar_plan
        return load_calendar_plan(m)
    if type(m) is dict and m.get('schema') == 'model-translator/7':
        from planned_ir import load_planned
        return load_planned(m)
    require(type(m) is dict and m.get('schema') in ('model-translator/1', 'model-translator/2', 'model-translator/3', 'model-translator/4', 'model-translator/5', 'model-translator/6'), '$.schema', 'unsupported_schema')
    extended = m['schema'] != 'model-translator/1'
    dependencies_enabled = m['schema'] == 'model-translator/6'
    work_enabled = m['schema'] in ('model-translator/5', 'model-translator/6')
    timed = m['schema'] in ('model-translator/4', 'model-translator/5', 'model-translator/6')
    keys = 'schema id parameters groups phases' + (' resources' if extended else '') + (' time capacities' if timed else '')
    fields(m, keys, '$')
    require(type(m['id']) is str and IDENT.fullmatch(m['id']), '$.id', 'invalid_identifier')
    p = names(m['parameters'], '$.parameters')
    groups = m['groups']
    require(type(groups) is dict and 1 <= len(groups) <= 16, '$.groups', 'group_size')
    for k, g in groups.items():
        require(IDENT.fullmatch(k) is not None, '$.groups', 'invalid_identifier')
        fields(g, 'count initial', f'$.groups.{k}')
        require(type(g['count']) is int and 1 <= g['count'] <= 1000, f'$.groups.{k}.count', 'count_range')
        names(g['initial'], f'$.groups.{k}.initial')
    require(sum(g['count'] for g in groups.values()) <= 2000, '$.groups', 'population_limit')
    resources = {}
    if extended:
        from resource_ir import validate_resources
        resources = {} if timed and m['resources'] == {} else validate_resources(m['resources'], groups)
    if timed:
        from capacity_ir import load_time
        time_unit, pools = load_time(m['time'], m['capacities'])
    phases = m['phases']
    require(type(phases) is list and 1 <= len(phases) <= 64, '$.phases', 'phase_size')
    rules = []
    if work_enabled:
        from capacity_ir import load_capacity_phase
        declarations = {}
        for i, rule in enumerate(phases):
            if type(rule) is dict and rule.get('kind') == 'reserve':
                lease = load_capacity_phase(rule, groups, p, pools, f'$.phases[{i}]')
                require(lease.key not in declarations, f'$.phases[{i}].key', 'duplicate_reservation_key')
                declarations[lease.key] = lease
    for i, rule in enumerate(phases):
        path = f'$.phases[{i}]'
        if extended:
            require(type(rule) is dict, path, 'phase_required')
            if rule.get('kind') == 'transfer':
                from resource_ir import load_transfer
                rules.append(load_transfer(rule, groups, p, resources, path))
                continue
            if m['schema'] in ('model-translator/3', 'model-translator/4', 'model-translator/5', 'model-translator/6') and rule.get('kind') == 'transaction':
                from transaction_ir import load_transaction
                rules.append(load_transaction(rule, groups, p, resources, path))
                continue
            if timed and rule.get('kind') in ('reserve', 'release'):
                from capacity_ir import load_capacity_phase
                rules.append(load_capacity_phase(rule, groups, p, pools, path))
                continue
            if work_enabled and rule.get('kind') in ('start_work', 'settle_work'):
                from work_ir import load_work_phase
                if dependencies_enabled and rule['kind'] == 'start_work':
                    from dependency_ir import load_dependent_start
                    rules.append(load_dependent_start(rule, groups, p, resources, declarations, path))
                else:
                    rules.append(load_work_phase(rule, groups, p, resources, declarations, path))
                continue
            require(rule.get('kind') == 'local', path+'.kind', 'unsupported_phase')
            fields(rule, 'kind group source when set', path)
        else:
            fields(rule, 'group source when set', path)
        group = rule['group']
        require(type(group) is str and group in groups, path+'.group', 'unknown_group')
        source = rule['source']
        require(type(source) is str and 1 <= len(source) <= 256 and source.strip() and source.isprintable(), path+'.source', 'source_locator_required')
        s = groups[group]['initial']
        guard = expression(rule['when'], s, p, path+'.when')
        require(guard.type == 'bool', path+'.when', 'boolean_required')
        updates = rule['set']
        require(type(updates) is dict and updates and set(updates) <= set(s), path+'.set', 'unknown_state_or_empty')
        require(not (set(updates) & resources.keys()), path+'.set', 'conserved_resource_write')
        assignments = []
        for key, val in updates.items():
            expr = expression(val, s, p, path+'.set.'+key)
            require(expr.type == 'int', path+'.set.'+key, 'integer_required')
            assignments.append((key, expr))
        rules.append(Phase(group, source, guard, tuple(assignments)))
    core = (m['schema'], m['id'], tuple(p.items()), tuple(Group(k, g['count'], tuple(g['initial'].items())) for k, g in groups.items()), tuple(rules))
    if timed:
        from capacity_ir import TimedModelIR, check_links
        check_links(rules)
        if work_enabled:
            from work_ir import check_work_links
            check_work_links(rules)
            if dependencies_enabled:
                from dependency_ir import check_dependencies
                check_dependencies(rules)
        return TimedModelIR(*core, tuple(resources.items()), time_unit, pools)
    if extended:
        from resource_ir import ResourceModelIR
        return ResourceModelIR(*core, tuple(resources.items()))
    return ModelIR(*core)
