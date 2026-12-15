"""Emit fixed-tick reserve/release semantics using native model state."""
from capacity_ir import ReservePhase


def render_capacity(i, rule, expr):
    holder = (rule.holder.group, rule.holder.index)
    lines = [f'def phase_{i}(m, p):', '    t = m.logical_tick', f'    s = m.groups[{holder[0]!r}][{holder[1]}].state',
             f'    key = {rule.key!r}', f'    if not {expr(rule.guard)}:', "        return ('GUARD_FALSE', 0, None)"]
    if isinstance(rule, ReservePhase):
        lines += ['    if key in m.reservations:', "        return ('ALREADY_RESERVED', 0, None)",
                  f'    amount = {expr(rule.amount)}', '    if amount <= 0:', "        return ('INVALID_AMOUNT', 0, None)",
                  f'    duration = {expr(rule.duration)}', '    if not 1 <= duration <= 10**9:', "        return ('INVALID_DURATION', 0, None)",
                  f'    pool = {rule.pool!r}', '    if amount > m.capacity_available(pool):', "        return ('INSUFFICIENT_CAPACITY', 0, None)",
                  '    until = t + duration', f"    m.reservations[key] = {{'pool': pool, 'holder': {holder!r}, 'amount': amount, 'start': t, 'until': until}}",
                  "    return ('RESERVED', amount, until)", '']
    else:
        lines += ['    if key not in m.reservations:', "        return ('NOT_ACTIVE', 0, None)",
                  '    record = m.reservations.pop(key)', "    return ('RELEASED', record['amount'], record['until'])", '']
    return lines


def call_capacity(i, rule):
    return [f'        status, amount, until = phase_{i}(self, self.parameters)',
            f"        self.capacity_outcomes.append({{'phase': {i}, 'tick': self.logical_tick, 'key': {rule.key!r}, 'status': status, 'amount': amount, 'until': until}})"]


def initialize(model):
    return [f'        self.time_unit = {model.time_unit!r}', '        self.logical_tick = 0',
            f'        self.capacity_limits = {dict((p.name, p.units) for p in model.pools)!r}',
            f'        self.capacity_units = {dict((p.name, p.unit) for p in model.pools)!r}',
            '        self.reservations = {}', '        self.capacity_outcomes = []']


def reporters(model):
    lines = ["            'clock.tick.value': lambda m: m.logical_tick,"]
    for pool in model.pools:
        k = pool.name
        lines += [f"            {'capacity.'+k+'.available'!r}: lambda m: m.capacity_available({k!r}),",
                  f"            {'capacity.'+k+'.reserved'!r}: lambda m: m.capacity_limits[{k!r}] - m.capacity_available({k!r}),"]
    return lines


def methods():
    return ['    def capacity_available(self, pool):',
            "        return self.capacity_limits[pool] - sum(r['amount'] for r in self.reservations.values() if r['pool'] == pool)", '']


def step_start():
    return ['        self.logical_tick += 1', '        self.capacity_outcomes = []',
            '        for key in sorted(self.reservations):', '            record = self.reservations[key]',
            "            if record['until'] <= self.logical_tick:", '                del self.reservations[key]',
            "                self.capacity_outcomes.append({'phase': None, 'tick': self.logical_tick, 'key': key, 'status': 'EXPIRED', 'amount': record['amount'], 'until': record['until']})"]
