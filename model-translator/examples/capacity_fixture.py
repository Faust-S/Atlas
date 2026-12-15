"""Synthetic fixture for static source extraction, not executed by the compiler."""
from example_capacity import CapacityLedger, CapacityBlocked, ResourceNeed, parse_resource_capacity, parse_resource_needs
from copy import deepcopy
import pytest


def resource(key, count=2, owner='operator'):
    return parse_resource_capacity({'id': key, 'owner': owner, 'capacity_units': count, 'capacity_unit': 'slot'})


def setup():
    return CapacityLedger({'a': resource('a'), 'b': resource('b', 1)})


def bundle(quantity=1, other=True):
    return parse_resource_needs({'resource_requirements': [{'resource':'a','units':quantity}] + ([{'resource':'b','units':1}] if other else [])}, 'a', {'a':'a','b':'b'})


def scenario():
    z = setup()
    z.reserve('later', (ResourceNeed('b',1),), 5, 9)
    before = deepcopy(z.snapshot())
    with pytest.raises(CapacityBlocked, match='RESOURCE_CAPACITY_EXCEEDED'):
        z.reserve('earlier', bundle(), 0, 7)
    assert z.snapshot() == before
    z.reserve('earlier', bundle(2, True), 0, 5)
    with pytest.raises(CapacityBlocked, match='WORK_ALREADY_RESERVED'):
        z.reserve('later', (ResourceNeed('a',1),), 10, 11)
    assert len(z.reservations) == 3
