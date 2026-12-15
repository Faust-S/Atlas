"""Restricted snapshot assertions and deterministic checks of supplied model traces.

Scope markers describe the declared fixed-capacity projection, not empirical facts.
This module does not execute a source or target model, or accept its results.
"""
import ast
from ir import require

FIELDS = {'resource': 'pool', 'units': 'amount', 'work': 'work', 'start': 'start', 'end': 'end'}
SCOPE_FIELDS = {'evidence': 'MODEL_ONLY', 'economic_productivity': 'NOT_IDENTIFIABLE',
                'physical_transport_and_critical_path': 'NOT_MODELED'}


def lookup(node, name):
    if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name) and node.value.id == name and isinstance(node.slice, ast.Constant) and type(node.slice.value) is str:
        return node.slice.value
    return None


def extract_snapshot_check(ex, n, left, right, snapshots, count):
    """Recognize one exact comprehension or a literal scope-field comparison."""
    base = dict(after_requests=count, source=ex.loc(n))
    for name, at in snapshots.items():
        key = lookup(left, name)
        if key in SCOPE_FIELDS and isinstance(right, ast.Constant) and type(right.value) is str and len(right.value) <= 1024:
            return dict(base, kind='snapshot_scope_field', snapshot_after_requests=at, field=key, expected=right.value)
    if not isinstance(left, ast.ListComp) or len(left.generators) != 1 or not isinstance(left.elt, ast.Tuple):
        return None
    gen = left.generators[0]
    if gen.is_async or gen.ifs or not isinstance(gen.target, ast.Name):
        return None
    at = next((at for name, at in snapshots.items() if lookup(gen.iter, name) == 'reservations'), None)
    if at is None:
        return None
    fields = [lookup(v, gen.target.id) for v in left.elt.elts]
    if not 1 <= len(fields) <= len(FIELDS) or any(k not in FIELDS for k in fields) or len(set(fields)) != len(fields):
        return None
    if not isinstance(right, ast.List) or len(right.elts) > 128:
        return None
    expected = []
    for row in right.elts:
        if not isinstance(row, ast.Tuple) or len(row.elts) != len(fields):
            return None
        values = []
        for field, value in zip(fields, row.elts):
            kind = str if field in ('resource', 'work') else int
            if not isinstance(value, ast.Constant) or type(value.value) is not kind:
                return None
            if kind is int and abs(value.value) > 10**9 or kind is str and len(value.value) > 1024:
                return None
            values.append(value.value)
        expected.append(values)
    return dict(base, kind='snapshot_reservation_fields', snapshot_after_requests=at, fields=fields, expected=expected)


def evaluate_observations(extraction, frames):
    """Compare assertions with supplied planned-model history; not execution attestation.

    Frames follow the existing (decision_time, bookings, outcomes) convention.
    Scope fields are evaluated against the projection declaration, separately
    from observations read from model rows. A missing or misordered frame fails.
    """
    n = len(extraction['expectations'])
    require(type(frames) in (list, tuple) and len(frames) == n+1, '$.trace', 'observation_frame_count')
    for i, frame in enumerate(frames):
        require(type(frame) in (list, tuple) and len(frame) == 3 and frame[0] == (None if i == 0 else i-1) and type(frame[1]) is list and type(frame[2]) is list and len(frame[2]) == i, f'$.trace[{i}]', 'observation_frame_shape')
        if i:
            require(frame[2][-1].get('request') == extraction['expectations'][i-1]['request'], f'$.trace[{i}]', 'observation_request_order')
    checks = []
    for check in extraction['checks']:
        kind = check['kind']
        count = check['after_requests']
        basis = 'supplied_model_history'
        if kind == 'reservation_count':
            actual, expected = len(frames[count][1]), check['expected']
        elif kind == 'snapshot_unchanged':
            actual, expected = frames[count][1], frames[check['baseline_after_requests']][1]
        elif kind == 'snapshot_reservation_fields':
            actual = [[row[FIELDS[k]] for k in check['fields']] for row in frames[check['snapshot_after_requests']][1]]
            expected = check['expected']
        elif kind == 'snapshot_scope_field':
            actual, expected = SCOPE_FIELDS[check['field']], check['expected']
            basis = 'declared_projection_scope'
        else:
            raise ValueError('unsupported_observation_kind')
        checks.append(dict(kind=kind, source=check['source'], basis=basis, expected=expected, actual=actual, matched=actual == expected))
    outcomes = [dict(request=e['request'], source=e['source'], expected=e['status'], actual=frames[i+1][2][-1]['status'], matched=e['status'] == frames[i+1][2][-1]['status']) for i,e in enumerate(extraction['expectations'])]
    return dict(checks=checks, outcomes=outcomes, matched=all(r['matched'] for r in checks+outcomes), accepted=False, scope='supplied_trace_and_declared_scope; not_execution_attestation')
