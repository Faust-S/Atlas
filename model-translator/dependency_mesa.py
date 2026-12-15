"""Compile prerequisites into the existing work/lease model, without a scheduler."""
from capacity_ir import ReservePhase
from dependency_ir import DependentStartWork
import work_mesa


def initialize(model):
    deps = {r.key:tuple((d.work,d.milestone) for d in r.requires) for r in model.phases if isinstance(r, DependentStartWork)}
    return [f'        self.work_dependencies = {deps!r}']


def methods():
    return '''    def _dependency_status(self, key):
        requirements = self.work_dependencies[key]
        if any(self.works[pre]['status'] == 'ABORTED' for pre, milestone in requirements):
            return 'PREDECESSOR_ABORTED'
        for pre, milestone in requirements:
            status = self.works[pre]['status']
            if milestone == 'settled' and status != 'SETTLED':
                return 'DEPENDENCY_WAIT'
            if milestone == 'completed' and status not in ('COMPLETED', 'SETTLED'):
                return 'DEPENDENCY_WAIT'
        return None

'''.splitlines()


def render_start(i, rule, expr):
    lines = work_mesa.render_start(i, rule, expr)
    lines[4:4] = [f'    blocked = m._dependency_status({rule.key!r})', '    if blocked is not None:', '        return blocked']
    return lines


def call_capacity(i, rule, ordinary):
    if not isinstance(rule, ReservePhase):
        return work_mesa.call_capacity(i, rule, ordinary)
    lines = work_mesa.call_capacity(i, rule, ordinary)
    # Existing terminal guard wins, then dependencies, then ordinary admission.
    assert lines[3] == '        else:'
    lines[3:3] = ["        elif linked_work is not None and (blocked := self._dependency_status(linked_work)) is not None:",
                  f"            self.capacity_outcomes.append(dict(phase={i}, tick=self.logical_tick, key={rule.key!r}, status=blocked, amount=0, until=None))"]
    return lines
