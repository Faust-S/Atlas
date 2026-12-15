"""Explicit acyclic all-of prerequisites with independently chosen milestones."""
from dataclasses import dataclass
from ir import fields, require
from work_ir import StartWork, SettleWork, load_work_phase, name


@dataclass(frozen=True)
class Dependency:
    work: str
    milestone: str
    source: str


@dataclass(frozen=True)
class DependentStartWork(StartWork):
    requires: tuple[Dependency, ...]


def load_dependent_start(rule, groups, params, resources, declarations, path):
    fields(rule, 'kind source work reservation when duration requires', path)
    raw = rule['requires']
    require(type(raw) is list and len(raw) <= 16, path+'.requires', 'dependency_count')
    base = load_work_phase({k:v for k,v in rule.items() if k!='requires'}, groups, params, resources, declarations, path)
    deps, seen = [], set()
    for j, row in enumerate(raw):
        pos = f'{path}.requires[{j}]'
        fields(row, 'work milestone source', pos)
        key = name(row['work'], pos+'.work')
        require(key != base.key, pos+'.work', 'self_dependency')
        require(key not in seen, pos+'.work', 'duplicate_dependency')
        require(row['milestone'] in ('completed', 'settled'), pos+'.milestone', 'unsupported_milestone')
        source = row['source']
        require(type(source) is str and 1 <= len(source) <= 256 and source.strip() and source.isprintable(), pos+'.source', 'source_locator_required')
        deps.append(Dependency(key, row['milestone'], source)); seen.add(key)
    return DependentStartWork(base.source, base.key, base.reservation, base.guard, base.duration, tuple(deps))


def check_dependencies(rules):
    jobs = {r.key:r for r in rules if isinstance(r, DependentStartWork)}
    settlements = {r.key for r in rules if isinstance(r, SettleWork)}
    for i, r in enumerate(rules):
        if not isinstance(r, DependentStartWork):
            continue
        for j, dep in enumerate(r.requires):
            pos = f'$.phases[{i}].requires[{j}]'
            require(dep.work in jobs, pos+'.work', 'unknown_predecessor')
            require(dep.milestone != 'settled' or dep.work in settlements, pos+'.milestone', 'predecessor_has_no_settlement')
    # DFS bounded by at most 64 declared phases, no recursive source execution.
    visiting, done = set(), set()
    def visit(key):
        require(key not in visiting, '$.phases', 'dependency_cycle')
        if key in done:
            return
        visiting.add(key)
        for dep in jobs[key].requires:
            visit(dep.work)
        visiting.remove(key); done.add(key)
    for key in jobs:
        visit(key)
