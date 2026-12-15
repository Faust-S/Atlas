"""Finite source-level witness for one-shot work; fixture Mesa is not native."""
from collections import Counter
import copy
import importlib.metadata
import json
from pathlib import Path
import random
import sys
from types import ModuleType
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from compiler import compile_model, Invalid, digest
from port import dispatch
from test_equivalence import FixtureModel, FixtureAgent, FixtureCollector
from test_capacity import evaluate
from test_transfers import value

SOURCE = (ROOT/'examples/work.json').read_text(encoding='utf-8')


def reference(source, p, steps):
    spec = json.loads(source)
    phases = spec['phases']
    declarations = {r['key']:r for r in phases if r['kind']=='reserve'}
    jobs = {r['work']:dict(status='PENDING', reservation=r['reservation'], start=None, due=None, end=None, lease=None) for r in phases if r['kind']=='start_work'}
    owners = {w['reservation']:k for k,w in jobs.items()}
    balances = {(g,i):dict(v['initial']) for g,v in spec['groups'].items() for i in range(v['count'])}
    intervals = {}
    trace = []
    def snap(t, events, capacity):
        trace.append(copy.deepcopy((t, jobs, intervals, balances, events, capacity)))
    def endpoint(v): return v['group'],v['index']
    def closed(k): return k in owners and jobs[owners[k]]['status'] in ('COMPLETED','SETTLED','ABORTED')
    requirements = {r['work']:r.get('requires',[]) for r in phases if r['kind']=='start_work'}
    def blocked(key):
        missing = [(row['milestone'],jobs[row['work']]['status']) for row in requirements[key]]
        if any(status=='ABORTED' for _,status in missing): return 'PREDECESSOR_ABORTED'
        if not all(status=='SETTLED' or (milestone=='completed' and status=='COMPLETED') for milestone,status in missing): return 'DEPENDENCY_WAIT'
        return None
    snap(0, [], [])
    for t in range(1, steps+1):
        events, capacity = [], []
        def report(i,k,status,tx=None,leg=None,amounts=None):
            events.append(dict(phase=i,tick=t,work=k,status=status,transaction_status=tx,failed_leg=leg,amounts=[] if amounts is None else amounts))
        def cap(i,k,status,amount=0,until=None):
            capacity.append(dict(phase=i,tick=t,key=k,status=status,amount=amount,until=until))
        # Oracle completes by interval endpoint, then filters expired leases.
        for k,w in sorted(jobs.items()):
            if w['status']=='RUNNING' and w['due']==t:
                r=intervals.pop(w['reservation'])
                assert r==w['lease']
                w.update(status='COMPLETED',end=t)
                cap(None,w['reservation'],'WORK_RELEASED',r['amount'],r['until'])
                report(None,k,'COMPLETED')
        for k,r in sorted(intervals.items()):
            if not r['start']<=t<r['until']:
                cap(None,k,'EXPIRED',r['amount'],r['until'])
        intervals={k:r for k,r in intervals.items() if r['start']<=t<r['until']}
        for i,r in enumerate(phases):
            kind=r['kind']
            if kind in ('reserve','release'):
                k=r['key']; holder=endpoint(r['holder']); ev=lambda x:evaluate(x,balances[holder],p,t)
                if kind=='reserve' and closed(k): cap(i,k,'WORK_CLOSED')
                elif kind=='reserve' and k in owners and blocked(owners[k]): cap(i,k,blocked(owners[k]))
                elif not ev(r['when']): cap(i,k,'GUARD_FALSE')
                elif kind=='release':
                    if k not in intervals: cap(i,k,'NOT_ACTIVE')
                    else:
                        lease=intervals.pop(k);cap(i,k,'RELEASED',lease['amount'],lease['until'])
                        if k in owners and jobs[owners[k]]['status']=='RUNNING':
                            jobs[owners[k]].update(status='ABORTED',end=t);report(None,owners[k],'ABORTED_RELEASE')
                elif k in intervals: cap(i,k,'ALREADY_RESERVED')
                else:
                    q,d=ev(r['amount']),ev(r['duration']); pool=r['pool']
                    if q<=0: cap(i,k,'INVALID_AMOUNT')
                    elif not 1<=d<=10**9: cap(i,k,'INVALID_DURATION')
                    elif sum(v['amount'] for v in intervals.values() if v['pool']==pool)+q>spec['capacities'][pool]['units']: cap(i,k,'INSUFFICIENT_CAPACITY')
                    else:
                        intervals[k]=dict(pool=pool,holder=holder,amount=q,start=t,until=t+d);cap(i,k,'RESERVED',q,t+d)
            elif kind=='start_work':
                k=r['work'];w=jobs[k];lease=intervals.get(r['reservation'])
                if w['status']=='RUNNING': report(i,k,'ALREADY_RUNNING')
                elif w['status']!='PENDING': report(i,k,'WORK_CLOSED')
                elif blocked(k): report(i,k,blocked(k))
                elif lease is None: report(i,k,'NO_RESERVATION')
                else:
                    ev=lambda x:evaluate(x,balances[endpoint(declarations[r['reservation']]['holder'])],p,t)
                    if not ev(r['when']): report(i,k,'GUARD_FALSE')
                    else:
                        d=ev(r['duration'])
                        if not 1<=d<=10**9: report(i,k,'INVALID_DURATION')
                        elif d>lease['until']-t: report(i,k,'LEASE_TOO_SHORT')
                        else: w.update(status='RUNNING',start=t,due=t+d,lease=lease.copy());report(i,k,'STARTED')
            elif kind=='settle_work':
                k=r['work']; w=jobs[k]
                if w['status']!='COMPLETED': report(i,k,{'ABORTED':'WORK_ABORTED','SETTLED':'ALREADY_SETTLED'}.get(w['status'],'NOT_COMPLETED'));continue
                plan=[];failure=None
                for j,leg in enumerate(r['legs']):
                    a,b=endpoint(leg['from']),endpoint(leg['to']);s,d=balances[a],balances[b]
                    if not value(leg['when'],s,d,p): failure=('GUARD_FALSE',j);break
                    q=value(leg['amount'],s,d,p)
                    if q<=0: failure=('INVALID_AMOUNT',j);break
                    plan.append((a,b,leg['resource'],q))
                if failure is None:
                    for j,(a,_,resource,_) in enumerate(plan):
                        if sum(q for x,_,key,q in plan[:j+1] if x==a and key==resource)>balances[a][resource]: failure=('INSUFFICIENT_RESOURCE',j);break
                if failure is not None: report(i,k,'SETTLEMENT_BLOCKED',*failure)
                else:
                    balances={a:{k:v+sum(q for _,y,r,q in plan if (y,r)==(a,k))-sum(q for x,_,r,q in plan if (x,r)==(a,k)) for k,v in row.items()} for a,row in balances.items()}
                    w['status']='SETTLED';report(i,k,'SETTLED','APPLIED',None,[q for _,_,_,q in plan])
            else: raise AssertionError(kind)
        snap(t,events,capacity)
    return trace


def generated(code,p,steps,native=False):
    ns={}
    if native: exec(code,ns)
    else:
        fixture=ModuleType('mesa');fixture.Model,fixture.Agent,fixture.DataCollector=FixtureModel,FixtureAgent,FixtureCollector
        with patch.dict(sys.modules,{'mesa':fixture}),patch('importlib.metadata.version',return_value='3.5.2'): exec(code,ns)
    model=ns['CompiledModel'](p,17);trace=[]
    def snap():
        balances={(g,i):a.state.copy() for g,agents in model.groups.items() for i,a in enumerate(agents)}
        trace.append(copy.deepcopy((model.logical_tick,model.works,model.reservations,balances,model.work_outcomes,model.capacity_outcomes)))
    snap()
    for _ in range(steps): model.step();snap()
    return trace,model


def cases():
    rng=random.Random(6062026)
    for i in range(300):
        m=json.loads(SOURCE);a,w,r,settle=m['phases']
        m['capacities']['machine']['units']=rng.randint(0,5)
        for g in m['groups'].values():
            for k in g['initial']: g['initial'][k]=rng.randint(0,16)
        a['amount']=rng.randint(1,3)
        if i%3==0: w['when']={'op':'ge','args':[{'clock':'tick'},rng.randint(1,7)]}
        if i%5==0: a['when']={'op':'le','args':[{'clock':'tick'},rng.randint(1,6)]}
        if i%4==0: settle['legs'][0]['when']={'op':'ge','args':[{'state':'cash'},10]}
        if i%2==0:
            m['phases'].append(dict(a,key='other',holder={'group':'buyer','index':0},duration=2,amount=1,source='synthetic#competing'))
            if i%6==0: m['phases'].append(dict(w,work='otherWork',reservation='other',duration=1,source='synthetic#otherWork'))
        rng.shuffle(m['phases'])
        p=dict(m['parameters'],length=rng.randint(1,6),work_duration=rng.randint(-1,5),early=rng.randint(0,9),price=rng.randint(0,8),quantity=rng.randint(0,5),fee=rng.randint(0,4))
        yield json.dumps(m),p


class WorkTests(unittest.TestCase):
    def compare(self,source,p,steps,native=False):
        expected=reference(source,p,steps);actual,model=generated(compile_model(source)['code'],p,steps,native)
        self.assertEqual(actual,expected)
        for status in ('PENDING','RUNNING','COMPLETED','ABORTED','SETTLED'):
            self.assertEqual(model.datacollector.model_vars['work.'+status.lower()],[sum(w['status']==status for w in f[1].values()) for f in expected])
        for resource in json.loads(source)['resources']:
            total=sum(row.get(resource,0) for row in expected[0][3].values())
            self.assertEqual(model.datacollector.model_vars['resource.'+resource],[total]*(steps+1))
        for key in expected[0][1]:
            self.assertLessEqual(sum(e['status']=='SETTLED' and e['work']==key for f in actual for e in f[4]),1)
        return Counter(e['status'] for f in actual for e in f[4])

    def test_300_cases(self):
        statuses=Counter()
        for i,(source,p) in enumerate(cases()):
            with self.subTest(case=i): statuses.update(self.compare(source,p,8))
        self.assertTrue({'STARTED','COMPLETED','ABORTED_RELEASE','SETTLED','SETTLEMENT_BLOCKED','ALREADY_SETTLED','NOT_COMPLETED','WORK_ABORTED','LEASE_TOO_SHORT','NO_RESERVATION','INVALID_DURATION','GUARD_FALSE','WORK_CLOSED','ALREADY_RUNNING'}<=set(statuses))

    def test_completion_boundary_and_abort(self):
        p=json.loads(SOURCE)['parameters']; code=compile_model(SOURCE)['code']
        trace,_=generated(code,dict(p,length=2),5)
        self.assertEqual([f[1]['delivery']['status'] for f in trace],['PENDING','RUNNING','RUNNING','SETTLED','SETTLED','SETTLED'])
        self.assertEqual(trace[2][3],trace[0][3]);self.assertEqual(trace[3][3][('buyer',0)]['cash'],3)
        self.assertEqual(trace[3][5][0]['status'],'WORK_RELEASED');self.assertEqual(trace[3][3],trace[5][3]);self.assertEqual(trace[3][2],{})
        trace,_=generated(code,dict(p,early=2),6)
        self.assertEqual(trace[2][1]['delivery']['status'],'ABORTED')
        self.assertTrue(all(f[3]==trace[0][3] for f in trace));self.assertEqual(trace[-1][2],{})
        trace,_=generated(code,dict(p,length=1),4)
        self.assertTrue(all(f[1]['delivery']['status']=='PENDING' for f in trace))

    def test_settlement_retry_and_no_duplicate(self):
        m=json.loads(SOURCE);m['groups']['buyer']['initial']['cash']=7;m['groups']['carrier']['initial']['cash']=5
        m['phases'].append(dict(kind='transfer',source='synthetic#funding',**{'from':{'group':'carrier','index':0},'to':{'group':'buyer','index':0},'resource':'cash','when':{'op':'eq','args':[{'state':'cash'},5]},'amount':3}))
        # Funding is independent; execute it only after the first blocked settlement, via local state gate.
        m['groups']['carrier']['initial']['ready']=0
        m['phases'][-1]['when']={'op':'eq','args':[{'state':'ready'},2]}
        m['phases'].append(dict(kind='local',group='carrier',source='synthetic#delay',when={'op':'lt','args':[{'state':'ready'},3]},set={'ready':{'op':'add','args':[{'state':'ready'},1]}}))
        trace,_=generated(compile_model(json.dumps(m))['code'],m['parameters'],6)
        self.assertEqual(trace[3][1]['delivery']['status'],'COMPLETED')
        self.assertIn('SETTLEMENT_BLOCKED',[e['status'] for e in trace[3][4]])
        self.assertEqual(trace[4][1]['delivery']['status'],'SETTLED')
        self.assertEqual(trace[4][3][('buyer',0)]['cash'],1)
        self.assertEqual(trace[6][3],trace[4][3]);self.assertIn('ALREADY_SETTLED',[e['status'] for e in trace[6][4]])

    def test_links_and_provenance(self):
        result=compile_model(SOURCE);p=dict(protocol='model-translator-port/1',operation='compile',source=SOURCE,source_sha256=digest(SOURCE));self.assertEqual(dispatch(json.dumps(p))['result'],result)
        self.assertEqual(len(result['source_map'][3]['legs']),3)
        def bad(edit,reason):
            m=json.loads(SOURCE);edit(m)
            with self.assertRaises(Invalid) as e: compile_model(json.dumps(m))
            self.assertEqual(e.exception.code,reason)
        bad(lambda m:m.update(schema='model-translator/4'),'unsupported_phase')
        bad(lambda m:m['phases'][1].update(reservation='missing'),'unknown_reservation_key')
        bad(lambda m:m['phases'][1].update(work='bad key'),'invalid_identifier')
        bad(lambda m:m['phases'][1].update(duration={'op':'eq','args':[1,1]}),'integer_required')
        bad(lambda m:m['phases'].append(m['phases'][1]),'duplicate_work')
        bad(lambda m:m['phases'].append(dict(m['phases'][1],work='new')),'shared_work_reservation')
        bad(lambda m:m['phases'][3].update(work='missing'),'unknown_work')
        bad(lambda m:m['phases'].append(m['phases'][3]),'duplicate_settlement')

    def test_mutations(self):
        code=compile_model(SOURCE)['code'];p=json.loads(SOURCE)['parameters']
        for params,old,new in [(dict(p,length=2),"self.logical_tick == work['due']","self.logical_tick > work['due']"),(dict(p,early=2),"self._abort_released_work('jobA')","pass"),(p,"if work['status'] == 'COMPLETED':","if work['status'] in ('COMPLETED','SETTLED'):"),(p,"work['status'] = 'SETTLED'","pass"),(dict(p,length=1),"if t + duration > lease['until']:","if False:")]:
            self.assertIn(old,code);expected=reference(SOURCE,params,5);actual,_=generated(code.replace(old,new),params,5);self.assertNotEqual(actual,expected)

    def test_native_cases(self):
        try: installed=importlib.metadata.version('mesa')
        except importlib.metadata.PackageNotFoundError: self.skipTest('native Mesa 3.5.2 not installed')
        if installed!='3.5.2': self.skipTest('exact native Mesa pin unavailable')
        for i,(source,p) in enumerate(cases()):
            with self.subTest(case=i): self.compare(source,p,8,native=True)
