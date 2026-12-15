"""Independent slot-based oracle; fixture Mesa is not native execution."""
from collections import Counter
import copy
import importlib.metadata
from itertools import groupby
import json
from pathlib import Path
import random
import subprocess
import sys
from types import ModuleType
import unittest
from unittest.mock import patch
from compiler import compile_model, digest, Invalid
from interval_projection import project_intervals
from port import dispatch
from test_equivalence import FixtureModel, FixtureCollector

ROOT=Path(__file__).resolve().parents[1]
SOURCE=(ROOT/'examples/calendar_requests.json').read_text(encoding='utf-8')


def calendar_record(raw):
    return dict(revision=raw['revision'],source=raw['source'],windows=tuple((w['start'],w['end'],w['units']) for w in raw['windows']))


def reference(spec):
    calendars={k:calendar_record(v['calendar']) for k,v in spec['capacities'].items() if 'calendar' in v}
    history=[]; releases={}; outcomes=[]; frames=[]
    def available(pool,t):
        if pool not in calendars: return spec['capacities'][pool]['units']
        for a,b,q in calendars[pool]['windows']:
            if a<=t<b: return q
        return 0
    def active(pool,t):
        return [r for r in history if r['pool']==pool and r['work'] not in releases and r['start']<=t<r['end']]
    def risks(pool=None):
        found=[]
        for key in sorted(spec['capacities']) if pool is None else [pool]:
            boundaries={t for r in history if r['pool']==key and r['work'] not in releases for t in (r['start'],r['end'])}
            boundaries.update(t for a,b,_ in calendars.get(key,{}).get('windows',()) for t in (a,b))
            points=sorted(boundaries)
            for a,b in zip(points,points[1:]):
                rows=active(key,a);used=sum(r['amount'] for r in rows);cap=available(key,a)
                if used>cap: found.append(dict(resource=key,start=a,end=b,used_units=used,available_units=cap,works=sorted({r['work'] for r in rows})))
        return found
    def snap(t): frames.append(copy.deepcopy((t,history,releases,calendars,outcomes,risks())))
    snap(None)
    for at,rows in groupby(enumerate(spec['events']),key=lambda pair:pair[1]['submitted']):
        for i,r in rows:
            kind=r['kind'];result=None
            if kind=='book':
                if any(x['work']==r['work'] for x in history): result=dict(status='WORK_ALREADY_RESERVED',blocked_pool=None,reason='WORK_ALREADY_RESERVED')
                else:
                    for n in sorted(r['needs'],key=lambda x:x['pool']):
                        key=n['pool']
                        if any(sum(x['amount'] for x in active(key,t))+n['amount']>available(key,t) for t in range(r['start'],r['end'])):
                            result=dict(status='INSUFFICIENT_CAPACITY',blocked_pool=key,reason='CALENDAR_CAPACITY_EXCEEDED' if key in calendars else 'CAPACITY_EXCEEDED');break
                    if result is None:
                        history.extend(dict(request=r['id'],work=r['work'],pool=n['pool'],start=r['start'],end=r['end'],amount=n['amount']) for n in r['needs'])
                        result=dict(status='RESERVED',blocked_pool=None,reason=None)
            elif kind=='update_calendar':
                key=r['pool'];calendars[key]=calendar_record(r['calendar'])
                result=dict(status='CALENDAR_UPDATED',pool=key,risks=risks(key))
            elif kind=='release_unstarted':
                work=r['work'];count=sum(x['work']==work for x in history)
                if count and work not in releases:
                    releases[work]=at;result=dict(status='RELEASED',work=work,released_count=count)
                else: result=dict(status='RELEASE_REJECTED',work=work,released_count=0)
            else: raise AssertionError(kind)
            outcomes.append(dict(phase=i,event=r['id'],kind=kind,submitted=at,**result))
        snap(at)
    return frames


def run_case(source,native=False):
    projection=project_intervals(source);result=compile_model(projection['model_source']);ns={}
    if native: exec(result['code'],ns)
    else:
        fixture=ModuleType('mesa');fixture.Model=FixtureModel;fixture.DataCollector=FixtureCollector
        with patch.dict(sys.modules,{'mesa':fixture}),patch('importlib.metadata.version',return_value='3.5.2'): exec(result['code'],ns)
    model=ns['CompiledModel']({},17);frames=[]
    def snap(): frames.append(copy.deepcopy((model.decision_time,model.bookings,model.released_at,model.calendars,model.outcomes,model.reservation_risks())))
    snap()
    for _ in range(projection['observation_steps']):model.step();snap()
    return projection,result,frames,model


def cases():
    rng=random.Random(7073)
    def cal(rev,cap):
        windows=[];t=rng.randint(0,2)
        for _ in range(rng.randint(1,5)):
            end=t+rng.randint(1,5);windows.append(dict(start=t,end=end,units=rng.randint(0,cap)));t=end+rng.randint(0,2)
        return dict(revision=rev,source='model://synthetic-'+rev,windows=windows)
    for i in range(180):
        m=json.loads(SOURCE);m['capacities']={k:dict(units=rng.randint(1,4),unit='slot') for k in ('a','b')}
        if i%2:m['capacities']['a']['calendar']=cal('initial',m['capacities']['a']['units'])
        m['events']=[];t=0
        for j in range(14):
            t+=rng.randint(0,2);event=dict(id=f'E{j}',source=f'synthetic#{i}-{j}',submitted=t)
            typ=rng.randrange(5)
            if typ<3:
                start=rng.randint(0,12);event.update(kind='book',work=f'W{rng.randint(0,6)}',start=start,end=start+rng.randint(1,6),needs=[dict(pool=k,amount=rng.randint(1,4)) for k in rng.sample(['a','b'],rng.randint(1,2))])
            elif typ==3:
                pool=rng.choice(['a','b']);event.update(kind='update_calendar',pool=pool,calendar=cal(f'R{j}',m['capacities'][pool]['units']))
            else:event.update(kind='release_unstarted',work=f'W{rng.randint(0,6)}')
            m['events'].append(event)
        yield json.dumps(m)


class CalendarPlanTests(unittest.TestCase):
    def compare(self,source,native=False):
        spec=json.loads(source);p,r,frames,model=run_case(source,native);self.assertEqual(frames,reference(spec));self.assertFalse(model.running)
        reports=model.datacollector.model_vars
        self.assertEqual(reports['booking.decision_time'],[f[0] for f in frames])
        self.assertEqual(reports['booking.accepted_history'],[len({x['work'] for x in f[1]}) for f in frames])
        self.assertEqual(reports['booking.active_records'],[sum(x['work'] not in f[2] for x in f[1]) for f in frames])
        self.assertEqual(reports['booking.released_works'],[len(f[2]) for f in frames])
        self.assertEqual(reports['booking.risk_segments'],[len(f[5]) for f in frames])
        for pool,info in spec['capacities'].items():
            for t in range(21):
                q=sum(x['amount'] for x in model.bookings if x['pool']==pool and x['work'] not in model.released_at and x['start']<=t<x['end'])
                self.assertEqual(model.planned_reserved(pool,t),q)
                cal=frames[-1][3].get(pool)
                self.assertEqual(model.planned_available(pool,t),next((v for a,b,v in cal['windows'] if a<=t<b),0) if cal else info['units'])
        before=copy.deepcopy((model.bookings,model.outcomes,model.calendars,model.released_at,reports));model.step();self.assertEqual((model.bookings,model.outcomes,model.calendars,model.released_at,reports),before)
        return frames,model

    def test_revision_release_history(self):
        frames,model=self.compare(SOURCE)
        self.assertEqual([e['status'] for e in model.outcomes],['RESERVED','CALENDAR_UPDATED','RESERVED','RELEASED','RESERVED','WORK_ALREADY_RESERVED','RELEASE_REJECTED'])
        self.assertEqual(frames[2][5],[dict(resource='a',start=3,end=6,used_units=2,available_units=1,works=['old'])])
        self.assertEqual(frames[3][5],[]);self.assertEqual(model.released_at,{'old':2})
        self.assertEqual([r['work'] for r in model.bookings],['old','old','new','replacement','replacement'])
        self.assertEqual(model.planned_reserved('b',4),1)

    def test_closed_gap_and_atomicity(self):
        m=json.loads(SOURCE);m['capacities']['b']['calendar']=dict(revision='gap',source='model://gap',windows=[dict(start=0,end=4,units=1),dict(start=5,end=20,units=1)])
        frames,model=self.compare(json.dumps(m));self.assertEqual(model.outcomes[0]['blocked_pool'],'b');self.assertEqual(model.outcomes[0]['reason'],'CALENDAR_CAPACITY_EXCEEDED');self.assertFalse(frames[1][1]);self.assertEqual(model.planned_available('b',4),0)
        self.assertEqual(model.outcomes[3]['status'],'RELEASE_REJECTED')

    def test_180_cases(self):
        counts=Counter()
        for i,source in enumerate(cases()):
            with self.subTest(case=i):
                _,model=self.compare(source);counts.update(e['status'] for e in model.outcomes)
        self.assertEqual(sum(counts.values()),2520)
        self.assertEqual(set(counts),{'RESERVED','INSUFFICIENT_CAPACITY','WORK_ALREADY_RESERVED','RELEASED','RELEASE_REJECTED','CALENDAR_UPDATED'})

    def test_long_calendar_no_slot_loop(self):
        m=json.loads(SOURCE);m['capacities']['a']['calendar']['windows']=[dict(start=0,end=10**9,units=2)];m['events']=m['events'][:2];m['events'][0].update(start=0,end=10**9);m['events'][1].update(submitted=10**9,calendar=dict(revision='large',source='model://large',windows=[dict(start=0,end=10**9-1,units=2),dict(start=10**9-1,end=10**9,units=1)]))
        p,_,frames,model=run_case(json.dumps(m));self.assertEqual(p['observation_steps'],2);self.assertEqual(frames[-1][5],[dict(resource='a',start=10**9-1,end=10**9,used_units=2,available_units=1,works=['old'])]);self.assertEqual(model.planned_available('a',10**9),0)

    def test_validation_and_port(self):
        p,r,_,_=run_case(SOURCE);req=dict(protocol='model-translator-port/1',operation='compile_intervals',source=SOURCE,source_sha256=digest(SOURCE));response=dispatch(json.dumps(req));self.assertEqual(response['projection'],p);self.assertEqual(response['result'],r);self.assertFalse(response['accepted']);self.assertEqual(json.loads(subprocess.run([sys.executable,str(ROOT/'port.py'),'compile_intervals'],input=SOURCE,text=True,capture_output=True,check=True).stdout),response)
        for i,row in enumerate(p['mapping']):self.assertEqual(row['source_locator'],r['source_map'][i]['source_locator'])
        def bad(edit,reason):
            m=json.loads(SOURCE);edit(m)
            with self.assertRaises(Invalid) as e:project_intervals(json.dumps(m))
            self.assertEqual(e.exception.code,reason)
        bad(lambda m:m['events'][0].update(kind='execute'),'unsupported_phase')
        bad(lambda m:m['events'][1].update(id='e1'),'duplicate_request')
        bad(lambda m:m['events'][3].update(submitted=0),'nonchronological_submissions')
        bad(lambda m:m['events'][1].update(pool='unknown'),'unknown_capacity_pool')
        bad(lambda m:m['events'][1]['calendar'].update(windows=[]),'calendar_window_count')
        bad(lambda m:m['events'][1]['calendar']['windows'][1].update(start=6),'calendar_overlap_or_unsorted')
        bad(lambda m:m['events'][1]['calendar']['windows'][0].update(units=3),'calendar_capacity_range')
        bad(lambda m:m['events'][1]['calendar']['windows'][0].update(start=True),'integer_required')
        bad(lambda m:m['events'][1]['calendar'].update(source='external'),'model_calendar_source_required')
        bad(lambda m:m['events'][3].update(authority=True),'unsupported_fields')
        bad(lambda m:m['events'][0]['needs'][0].update(amount=0),'positive_amount_required')
        bad(lambda m:m['capacities']['a'].update(calendar=None),'unsupported_fields')

    def test_mutations(self):
        original=compile_model
        for old,new in [("self.calendars[pool] = calendar","pass"),("self.released_at[work] = self.decision_time","pass"),("if work in self.accepted_works:","if work in self.accepted_works and work not in self.released_at:"),("if used > available:","if used >= available:")]:
            def mutated(source):
                result=original(source);self.assertIn(old,result['code']);result['code']=result['code'].replace(old,new);return result
            with patch(__name__+'.compile_model',side_effect=mutated):_,_,actual,_=run_case(SOURCE)
            self.assertNotEqual(actual,reference(json.loads(SOURCE)),old)

    def test_native_cases(self):
        try:version=importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError:self.skipTest('native Mesa 3.5.2 not installed')
        if version!='3.5.2':self.skipTest('exact native Mesa pin unavailable')
        for i,source in enumerate(cases()):
            with self.subTest(case=i):self.compare(source,True)
