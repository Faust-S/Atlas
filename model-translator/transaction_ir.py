"""A simultaneous bundle of two or more directed, conserved transfers."""
from dataclasses import dataclass
from ir import fields, require
from resource_ir import TransferPhase, load_transfer


@dataclass(frozen=True)
class TransactionPhase:
    source: str
    legs: tuple[TransferPhase, ...]


def load_transaction(rule, groups, params, resources, path):
    fields(rule, 'kind source legs', path)
    source = rule['source']
    require(type(source) is str and 1 <= len(source) <= 256 and source.strip() and source.isprintable(), path+'.source', 'source_locator_required')
    legs = rule['legs']
    require(type(legs) is list and 2 <= len(legs) <= 32, path+'.legs', 'transaction_leg_count')
    result = []
    for i, leg in enumerate(legs):
        leg_path = f'{path}.legs[{i}]'
        fields(leg, 'source from to resource when amount', leg_path)
        result.append(load_transfer(dict(leg, kind='transfer'), groups, params, resources, leg_path))
    return TransactionPhase(source, tuple(result))
