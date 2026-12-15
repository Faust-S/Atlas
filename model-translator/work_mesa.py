"""Generate one-shot work lifecycle and settlement using existing leases/bundles."""
from work_ir import StartWork
from capacity_ir import ReservePhase, ReleasePhase


def render_start(i, rule, expr):
    return [f'def phase_{i}(m, p):', f'    work = m.works[{rule.key!r}]',
            "    if work['status'] != 'PENDING':", "        return 'ALREADY_RUNNING' if work['status'] == 'RUNNING' else 'WORK_CLOSED'",
            f'    lease = m.reservations.get({rule.reservation!r})', '    if lease is None:', "        return 'NO_RESERVATION'",
            "    group, index = lease['holder']", '    s = m.groups[group][index].state', '    t = m.logical_tick',
            f'    if not {expr(rule.guard)}:', "        return 'GUARD_FALSE'", f'    duration = {expr(rule.duration)}',
            '    if not 1 <= duration <= 10**9:', "        return 'INVALID_DURATION'", "    if t + duration > lease['until']:", "        return 'LEASE_TOO_SHORT'",
            "    work.update(status='RUNNING', start=t, due=t+duration, lease=dict(lease))", "    return 'STARTED'", '']


def initialize(model):
    links = {r.reservation:r.key for r in model.phases if isinstance(r, StartWork)}
    records = {key:dict(status='PENDING', reservation=lease, start=None, due=None, end=None, lease=None) for lease,key in links.items()}
    return [f'        self.work_by_reservation = {links!r}', f'        self.works = {records!r}', '        self.work_outcomes = []']


def reporters():
    return [f"            'work.{status.lower()}': lambda m: sum(w['status'] == {status!r} for w in m.works.values())," for status in ('PENDING','RUNNING','COMPLETED','ABORTED','SETTLED')]


def methods():
    return '''    def _work_event(self, phase, key, status, transaction_status=None, failed_leg=None, amounts=None):
        self.work_outcomes.append(dict(phase=phase, tick=self.logical_tick, work=key, status=status, transaction_status=transaction_status, failed_leg=failed_leg, amounts=[] if amounts is None else amounts))

    def _abort_released_work(self, reservation):
        key = self.work_by_reservation.get(reservation)
        if key is not None and self.works[key]['status'] == 'RUNNING':
            self.works[key].update(status='ABORTED', end=self.logical_tick)
            self._work_event(None, key, 'ABORTED_RELEASE')

    def _advance_work(self):
        for key, work in sorted(self.works.items()):
            if work['status'] != 'RUNNING':
                continue
            reservation = work['reservation']
            lease = self.reservations.get(reservation)
            if lease is None or lease != work['lease']:
                work.update(status='ABORTED', end=self.logical_tick)
                self._work_event(None, key, 'ABORTED_LEASE')
            elif self.logical_tick == work['due']:
                work.update(status='COMPLETED', end=self.logical_tick)
                del self.reservations[reservation]
                self.capacity_outcomes.append(dict(phase=None, tick=self.logical_tick, key=reservation, status='WORK_RELEASED', amount=lease['amount'], until=lease['until']))
                self._work_event(None, key, 'COMPLETED')

'''.splitlines()


def call_start(i, rule):
    return [f'        status = phase_{i}(self, self.parameters)', f'        self._work_event({i}, {rule.key!r}, status)']


def call_settle(i, rule):
    return [f'        work = self.works[{rule.key!r}]', "        if work['status'] == 'COMPLETED':",
            f'            status, failed_leg, amounts = phase_{i}(self.groups, self.parameters)', "            if status == 'APPLIED':",
            "                work['status'] = 'SETTLED'", f"                self._work_event({i}, {rule.key!r}, 'SETTLED', status, failed_leg, amounts)",
            '            else:', f"                self._work_event({i}, {rule.key!r}, 'SETTLEMENT_BLOCKED', status, failed_leg, amounts)",
            '        else:', "            status = {'SETTLED':'ALREADY_SETTLED', 'ABORTED':'WORK_ABORTED'}.get(work['status'], 'NOT_COMPLETED')",
            f'            self._work_event({i}, {rule.key!r}, status)']


def call_capacity(i, rule, ordinary):
    if isinstance(rule, ReservePhase):
        return [f'        linked_work = self.work_by_reservation.get({rule.key!r})',
                "        if linked_work is not None and self.works[linked_work]['status'] in ('COMPLETED', 'SETTLED', 'ABORTED'):",
                f"            self.capacity_outcomes.append(dict(phase={i}, tick=self.logical_tick, key={rule.key!r}, status='WORK_CLOSED', amount=0, until=None))",
                '        else:'] + ['    '+line for line in ordinary]
    if isinstance(rule, ReleasePhase):
        return ordinary + ["        if status == 'RELEASED':", f'            self._abort_released_work({rule.key!r})']
    raise TypeError('unsupported capacity phase')
