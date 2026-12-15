"""Cross-file source extraction: no source import, external IO or target execution."""
import json
import copy
import importlib.metadata
from pathlib import Path
import random
import subprocess
import sys
import unittest
from unittest.mock import patch
from compiler import Invalid, digest
from port import dispatch
from python_calendar import SCHEMA, calendar_reason, inspect_python_calendar, verify_calendar_projection
from test_calendar_plan import run_case, reference

ROOT=Path(__file__).resolve().parents[1]
SOURCE='''from pathlib import Path
from copy import deepcopy
from sample_calendar import CapacityLedger, CapacityBlocked, CapacityInputError, ResourceNeed, parse_resource_capacity, parse_resource_calendar
import pytest
ROOT = Path(__file__).resolve().parents[1]

def cal(revision='r1', windows=None):
    return {'revision':revision,'source':'model://calendar','windows':windows if windows is not None else [{'start':0,'end':8,'units':2}]}

def resource(key='a', *, count=2, calendar=None):
    result={'id':key,'owner':'operator','site':'site','capacity_units':count,'capacity_unit':'slot'}
    if calendar is not None:
        result['calendar']=calendar
    return result

def load_fixture():
    return (ROOT / 'fixture.json').read_text()

def test_book():
    z=CapacityLedger({'a':parse_resource_capacity(resource(calendar=cal()))})
    z.reserve('old',[ResourceNeed('a',2)],0,4)
    before=deepcopy(z.reservations)
    risks=z.update_calendar('a',parse_resource_calendar(cal('r2',[{'start':0,'end':2,'units':2},{'start':2,'end':8,'units':1}]),2))
    assert z.reservations==before
    assert z.is_work_at_risk('old')=='a'
    assert risks[0]['start']==2 and risks[0]['available_units']==1
    with pytest.raises(CapacityBlocked,match='RESOURCE_CALENDAR_CAPACITY_EXCEEDED') as exc:
        z.reserve('blocked',[ResourceNeed('a',1)],2,3)
    assert exc.value.resource=='a'
    z.reserve('new',[ResourceNeed('a',1)],4,5)
    assert {r.work for r in z.reservations}=={'old','new'}
    view=z.snapshot()
    assert view['economic_productivity']=='NOT_IDENTIFIABLE'

def test_static():
    cap=parse_resource_capacity(resource(calendar=cal()))
    assert cap.calendar is not None
    assert [cap.calendar.available_at(t) for t in (-1,0,7,8)]==[0,2,2,0]
    assert cap.owner=='operator' and cap.site=='site'

@pytest.mark.parametrize('bad,reason', [
    (cal(windows=[]),'INVALID_CALENDAR_WINDOW_COUNT'),
    (cal(windows=[{'start':0,'end':3,'units':True}]),'INVALID_CALENDAR_WINDOW_UNITS'),
])
def test_invalid(bad,reason):
    with pytest.raises(CapacityInputError,match=reason):
        parse_resource_calendar(bad,2)

def test_legacy():
    with pytest.raises(CapacityInputError,match='CALENDAR_REQUIRES_EXPLICIT_CAPACITY'):
        parse_resource_capacity({'id':'a','owner':'operator','calendar':cal()})

def test_external():
    z=load_fixture()
    assert z=='external'
'''


def envelope(source=SOURCE,names=None):
    return json.dumps(dict(schema=SCHEMA,module='sample_calendar',source_name='sample.py',planned_unit='slot',python=source,functions=[] if names is None else names))


def checked(source=SOURCE,native=False):
    row=inspect_python_calendar(envelope(source,['test_book']))['candidates'][0]
    assert row['kind']=='CALENDAR_MODEL_PROJECTION',row
    p,r,frames,m=run_case(row['structured_source'],native)
    assert p==row['projection']
    assert frames==reference(json.loads(row['structured_source']))
    result=verify_calendar_projection(row,frames)
    return row,frames,result


class CalendarSourceTests(unittest.TestCase):
    def test_independent_candidates_and_trace(self):
        report=inspect_python_calendar(envelope())
        self.assertEqual(report['totals'],{'CALENDAR_MODEL_PROJECTION':1,'CALENDAR_DECLARATION':1,'CALENDAR_INPUT':2,'UNRESOLVED':1})
        self.assertEqual(report['opaque_bindings'][0]['name'],'ROOT')
        self.assertFalse(report['source_executed']);self.assertFalse(report['compiled']);self.assertFalse(report['accepted'])
        for row in report['candidates']:
            if 'matched' in row:self.assertTrue(row['matched'])
        self.assertEqual(report['candidates'][-1]['diagnostic']['code'],'unsupported_expression')
        row,frames,result=checked();self.assertTrue(result['matched'])
        self.assertEqual([e['actual'] for e in result['outcomes']],['RESERVED','CALENDAR_UPDATED','INSUFFICIENT_CAPACITY','RESERVED'])
        self.assertEqual(result['checks'][-1]['predicates'][0]['basis'],'declared_projection_scope')
        self.assertEqual(frames[2][5][0]['start'],2)

    def test_expectations_are_not_decisions_and_sets_are_typed(self):
        row,frames,_=checked();changed=SOURCE.replace("assert risks[0]['start']==2","assert risks[0]['start']==3").replace("=={'old','new'}","==['new','old']")
        other=inspect_python_calendar(envelope(changed,['test_book']))['candidates'][0]
        self.assertEqual(other['structured_source'],row['structured_source'])
        v=verify_calendar_projection(other,frames);self.assertFalse(v['matched']);self.assertEqual(sum(not c['matched'] for c in v['checks']),2)
        changed=copy.deepcopy(frames);changed[1][4][-1]['event']='foreign'
        with self.assertRaises(Invalid):verify_calendar_projection(row,changed)

    def test_refuse_wrong_calendar_and_live_alias(self):
        for old,new,reason in [("before=deepcopy(z.reservations)","before=z.reservations",'unsupported_observation_capture'),("parse_resource_calendar(cal('r2',[{'start':0,'end':2,'units':2},{'start':2,'end':8,'units':1}]),2)","cal()",'calendar_declaration_required'),("'units':1}]),2)","'units':1}]),3)",'calendar_ceiling_mismatch'),("result['calendar']=calendar","result['owner']=calendar",'unsupported_helper_mutation')]:
            with self.subTest(reason=reason):
                c=inspect_python_calendar(envelope(SOURCE.replace(old,new,1),['test_book']))['candidates'][0]
                self.assertEqual(c['kind'],'UNRESOLVED');self.assertEqual(c['diagnostic']['code'],reason)
        with self.assertRaises(Invalid):inspect_python_calendar(envelope(SOURCE+"\nROOT.read_text()\n"))
        with self.assertRaises(Invalid):inspect_python_calendar(envelope(SOURCE.replace('Path(__file__).resolve().parents[1]','Path(\"secret\").resolve().parents[1]')))

    def test_input_validation_precedence(self):
        rng=random.Random(7079)
        for _ in range(160):
            a,b=rng.choice([(0,1),(1,1),(-1,1),(True,1)])
            q=rng.choice([0,1,2,3,True,-1]);raw=dict(revision='r',source='model://test',windows=[dict(start=a,end=b,units=q)])
            expected='INVALID_CALENDAR_WINDOW_TIME' if type(a) is not int or not 0<=a<b else 'INVALID_CALENDAR_WINDOW_UNITS' if type(q) is not int or q<0 else 'CALENDAR_EXCEEDS_RESOURCE_CAPACITY' if q>2 else None
            self.assertEqual(calendar_reason(raw,2),expected)

    def test_port_no_source_execution(self):
        raw=envelope();req=dict(protocol='model-translator-port/1',operation='inspect_python_calendar',source=raw,source_sha256=digest(raw));answer=dispatch(json.dumps(req))
        self.assertEqual(answer['status'],'INSPECTED');self.assertEqual(answer['calendar_source'],inspect_python_calendar(raw))
        proc=subprocess.run([sys.executable,str(ROOT/'port.py'),'inspect_python_calendar'],input=raw,text=True,capture_output=True,check=True)
        self.assertEqual(json.loads(proc.stdout),answer)
        req['target']='mesa';self.assertEqual(dispatch(json.dumps(req))['diagnostics'][0]['code'],'inspection_target_not_applicable')
        with patch('builtins.exec',side_effect=AssertionError('source exec')),patch('pathlib.Path.read_text',side_effect=AssertionError('source read')),patch('pathlib.Path.resolve',side_effect=AssertionError('source resolve')):
            self.assertEqual(inspect_python_calendar(raw),answer['calendar_source'])

    def test_native_calendar_source(self):
        try:version=importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError:self.skipTest('native Mesa 3.5.2 not installed')
        if version!='3.5.2':self.skipTest('exact native Mesa pin unavailable')
        self.assertTrue(checked(native=True)[2]['matched'])
