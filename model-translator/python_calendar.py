"""Bounded source adapter for declared calendars, using the existing calendar IR.
No filesystem resolution, import of supplied code, or source/target execution.
"""
import ast
from collections import Counter
from dataclasses import asdict, dataclass
import inspect
import json
from ir import Invalid, digest, fields, parse, require
from python_projection import Extractor, Need, validate_source
from python_inputs import capacity_reason, ident, parameterized, pytest_name
from interval_projection import project_intervals

SCHEMA = 'capacity-ledger-python-calendar/1'
APIS = {'parse_resource_calendar': 2, 'parse_resource_capacity': 1}


def calendar_reason(raw, maximum):
    require(type(maximum) is int and 1 <= maximum <= 1000000, '$.arguments', 'unsupported_calendar_maximum')
    if type(raw) is not dict or set(raw) != {'revision', 'source', 'windows'}:
        return 'INVALID_RESOURCE_CALENDAR_FIELDS'
    for key in ('revision', 'source'):
        if not ident(raw[key]):
            return 'INVALID_CALENDAR_'+key.upper()
    if not raw['source'].startswith('model://'):
        return 'CALENDAR_SOURCE_MUST_BE_MODEL_ONLY'
    rows = raw['windows']
    if type(rows) is not list or not 1 <= len(rows) <= 128:
        return 'INVALID_CALENDAR_WINDOW_COUNT'
    last = -1
    for row in rows:
        if type(row) is not dict or set(row) != {'start','end','units'}:
            return 'INVALID_CALENDAR_WINDOW_FIELDS'
        a,b,q = row['start'],row['end'],row['units']
        if type(a) is not int or type(b) is not int or not 0 <= a < b:
            return 'INVALID_CALENDAR_WINDOW_TIME'
        if type(q) is not int or not 0 <= q <= 1000000:
            return 'INVALID_CALENDAR_WINDOW_UNITS'
        if q > maximum:
            return 'CALENDAR_EXCEEDS_RESOURCE_CAPACITY'
        if a < last:
            return 'CALENDAR_WINDOWS_OVERLAP_OR_UNSORTED'
        last = b
    return None


def input_reason(api, args):
    if api == 'parse_resource_calendar':
        return calendar_reason(*args)
    obj = args[0]
    if type(obj) is not dict:
        return capacity_reason(obj)
    reason = capacity_reason({k:v for k,v in obj.items() if k != 'calendar'})
    if reason is not None or 'calendar' not in obj:
        return reason
    if 'capacity_units' not in obj:
        return 'CALENDAR_REQUIRES_EXPLICIT_CAPACITY'
    return calendar_reason(obj['calendar'], obj['capacity_units'])


@dataclass(frozen=True)
class DeclaredResource:
    key: str
    owner: str
    units: int
    unit: str
    site: str | None
    basis: str
    calendar: dict | None


@dataclass(frozen=True)
class Observation:
    expression: dict


@dataclass(frozen=True)
class ParsedCalendar:
    raw: dict
    maximum: int


@dataclass(frozen=True)
class DeclaredLedger:
    resources: tuple[DeclaredResource, ...]


class CalendarExtractor(Extractor):
    contract_names = Extractor.contract_names | {'parse_resource_calendar'}

    def module_statement(self, n):
        # Recognize the syntax of a path declaration only. It has no value here.
        if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and n.targets[0].id!='__file__':
            value=n.value
            if isinstance(value,ast.Subscript) and isinstance(value.slice,ast.Constant) and type(value.slice.value) is int and 0<=value.slice.value<=8 and isinstance(value.value,ast.Attribute) and value.value.attr=='parents':
                call=value.value.value
                if isinstance(call,ast.Call) and not call.args and not call.keywords and isinstance(call.func,ast.Attribute) and call.func.attr=='resolve':
                    base=call.func.value
                    if isinstance(base,ast.Call) and self.imported(base.func,'Path','pathlib') and len(base.args)==1 and not base.keywords and isinstance(base.args[0],ast.Name) and base.args[0].id=='__file__' and '__file__' not in self.imports:
                        self.bind(n.targets[0].id,('opaque_path',self.loc(n)),n)
                        return
        super().module_statement(n)

    def eval(self,n,env,depth=0):
        self.check(depth<=24,n,'static_evaluation_limit')
        if isinstance(n,ast.Compare) and len(n.ops)==1 and isinstance(n.ops[0],(ast.Is,ast.IsNot)) and isinstance(n.comparators[0],ast.Constant) and n.comparators[0].value is None:
            self.budget-=1;self.check(self.budget>=0,n,'static_evaluation_limit')
            v=self.eval(n.left,env,depth+1)
            return (v is None) == isinstance(n.ops[0],ast.Is)
        if isinstance(n,ast.UnaryOp) and isinstance(n.op,ast.USub) and isinstance(n.operand,ast.Constant) and type(n.operand.value) is int and 0<=n.operand.value<=10**9:
            self.budget-=1;self.check(self.budget>=0,n,'static_evaluation_limit')
            return -n.operand.value
        return super().eval(n,env,depth)

    def helper(self,fn,args,kw,depth,call):
        a=fn.args
        self.check(depth<=24 and not fn.decorator_list and fn.returns is None and not fn.type_params and not a.posonlyargs and not a.vararg and not a.kwarg and all(x.annotation is None for x in a.args+a.kwonlyargs),call,'unsupported_helper_signature')
        self.check(all(isinstance(v,ast.Constant) for v in a.defaults+list(v for v in a.kw_defaults if v is not None)),call,'unsupported_helper_default')
        defaults=[inspect.Parameter.empty]*(len(a.args)-len(a.defaults))+[self.eval(x,{},depth+1) for x in a.defaults]
        params=[inspect.Parameter(x.arg,inspect.Parameter.POSITIONAL_OR_KEYWORD,default=v) for x,v in zip(a.args,defaults)]
        params += [inspect.Parameter(x.arg,inspect.Parameter.KEYWORD_ONLY,default=inspect.Parameter.empty if v is None else self.eval(v,{},depth+1)) for x,v in zip(a.kwonlyargs,a.kw_defaults)]
        try:
            bound=inspect.Signature(params).bind(*args,**kw);bound.apply_defaults()
        except (ValueError,TypeError) as e:
            raise Invalid(self.path(call),'helper_arguments') from e
        env=dict(bound.arguments);fresh=set()
        body=fn.body[1:] if self.docstring(fn.body[0]) else fn.body
        self.check(bool(body) and isinstance(body[-1],ast.Return) and body[-1].value is not None,call,'unsupported_helper_body')
        for stmt in body[:-1]:
            if isinstance(stmt,ast.Assign) and len(stmt.targets)==1 and isinstance(stmt.targets[0],ast.Name) and stmt.targets[0].id not in env:
                name=stmt.targets[0].id;self.check(name not in self.imports,stmt,'shadowed_helper_name');env[name]=self.eval(stmt.value,env,depth+1)
                if isinstance(stmt.value,ast.Dict):fresh.add(name)
                continue
            # A single conditional insertion into a dictionary created in this helper.
            self.check(isinstance(stmt,ast.If) and not stmt.orelse and len(stmt.body)==1,stmt,'unsupported_helper_statement')
            change=stmt.body[0]
            self.check(isinstance(change,ast.Assign) and len(change.targets)==1 and isinstance(change.targets[0],ast.Subscript),stmt,'unsupported_helper_statement')
            target=change.targets[0]
            self.check(isinstance(target.value,ast.Name) and target.value.id in fresh and isinstance(target.slice,ast.Constant) and type(target.slice.value) is str,stmt,'unsupported_helper_mutation')
            condition=self.eval(stmt.test,env,depth+1)
            self.check(type(condition) is bool,stmt,'boolean_condition_required')
            if condition:
                obj=env[target.value.id];key=target.slice.value
                self.check(key not in obj and len(obj)<128,stmt,'unsupported_helper_mutation')
                obj[key]=self.eval(change.value,env,depth+1)
        return self.eval(body[-1].value,env,depth+1)

    def contract(self,key,args,n):
        if key in APIS and len(args)==APIS[key]:
            reason=input_reason(key,args)
            self.check(reason is None,n,'calendar_declaration_rejected')
            if key=='parse_resource_calendar':return ParsedCalendar(args[0],args[1])
            obj=args[0]
            self.check(set(obj)<= {'id','owner','capacity_units','capacity_unit','site','availability','calendar'},n,'unsupported_declaration_fields')
            # Availability is not part of the original parser's capacity decision.
            self.check('availability' not in obj or obj['availability']=='AVAILABLE',n,'unsupported_availability_metadata')
            explicit='capacity_units' in obj
            return DeclaredResource(obj['id'],obj['owner'],obj.get('capacity_units',1),obj.get('capacity_unit','UNSPECIFIED'),obj.get('site'),'MODEL_DECLARED' if explicit else 'LEGACY_FIXTURE_DEFAULT',obj.get('calendar'))
        if key=='CapacityLedger' and len(args)==1:
            obj=args[0]
            self.check(type(obj) is dict and 1<=len(obj)<=16 and all(isinstance(v,DeclaredResource) and k==v.key for k,v in obj.items()),n,'ledger_resource_map_required')
            return DeclaredLedger(tuple(obj.values()))
        return super().contract(key,args,n)

    def input_value(self,n,env):
        value=self.eval(n,env)
        def compatible(v,depth=0):
            return depth<=24 and (type(v) in (str,int,bool,type(None)) or type(v) is list and all(compatible(x,depth+1) for x in v) or type(v) is dict and all(type(k) is str and compatible(x,depth+1) for k,x in v.items()))
        self.check(compatible(value),n,'unsupported_input_literal')
        return value

    def parser_case(self,stmt):
        call,expected,_=self.raises(stmt,'CapacityInputError')
        self.check(isinstance(call.func,ast.Name) and not call.keywords,call,'input_test_call')
        binding=self.imports.get(call.func.id)
        self.check(binding is not None and binding[0]==self.module and binding[1] in APIS and len(call.args)==APIS[binding[1]],call,'input_test_call')
        args=[self.input_value(n,{}) for n in call.args];actual=input_reason(binding[1],args)
        return dict(api=binding[1],arguments=args,expected_reason=expected,actual_reason=actual,matched=actual is not None and (expected is None or actual==expected),source_locator=self.loc(stmt),call_source=self.loc(call))

    def raises(self,stmt,exception):
        self.check(isinstance(stmt,ast.With) and len(stmt.items)==1 and len(stmt.body)==1 and isinstance(stmt.body[0],ast.Expr),stmt,'unsupported_exception_block')
        c=stmt.items[0].context_expr;target=stmt.items[0].optional_vars
        self.check(target is None or isinstance(target,ast.Name),stmt,'unsupported_exception_binding')
        self.check(isinstance(c,ast.Call) and isinstance(c.func,ast.Attribute) and c.func.attr=='raises' and pytest_name(self,c.func.value) and len(c.args)==1 and self.imported(c.args[0],exception,self.module) and (not c.keywords or len(c.keywords)==1 and c.keywords[0].arg=='match'),stmt,'unsupported_exception_block')
        expected=None if not c.keywords else self.eval(c.keywords[0].value,{})
        self.check(expected is None or type(expected) is str and 1<=len(expected)<=96 and all(ch.isascii() and (ch.isupper() or ch=='_') for ch in expected),stmt,'unsupported_expected_exception')
        call=stmt.body[0].value
        self.check(isinstance(call,ast.Call),stmt,'unsupported_exception_block')
        return call,expected,None if target is None else target.id

    def static_value(self,n,env):
        if isinstance(n,ast.Attribute) and isinstance(n.value,ast.Name):
            resource=env.get(n.value.id)
            self.check(isinstance(resource,DeclaredResource) and n.attr in DeclaredResource.__dataclass_fields__,n,'unsupported_declaration_field')
            return getattr(resource,n.attr)
        if isinstance(n,ast.ListComp) and len(n.generators)==1:
            g=n.generators[0];call=n.elt
            self.check(isinstance(g.target,ast.Name) and not g.ifs and not g.is_async and isinstance(g.iter,(ast.List,ast.Tuple)),n,'unsupported_calendar_observation')
            self.check(isinstance(call,ast.Call) and isinstance(call.func,ast.Attribute) and call.func.attr=='available_at' and isinstance(call.func.value,ast.Attribute) and call.func.value.attr=='calendar' and len(call.args)==1 and not call.keywords and isinstance(call.args[0],ast.Name) and call.args[0].id==g.target.id,n,'unsupported_calendar_observation')
            cal=self.static_value(call.func.value,env);slots=self.eval(g.iter,{})
            self.check(type(cal) is dict and all(type(t) is int for t in slots),n,'unsupported_calendar_observation')
            return [next((w['units'] for w in cal['windows'] if w['start']<=t<w['end']),0) for t in slots]
        value=self.eval(n,env)
        self.check(type(value) in (int,str,bool,type(None)),n,'unsupported_declaration_observation')
        return value

    def predicates(self,stmt,actual_value,expected_value):
        self.check(isinstance(stmt,ast.Assert) and stmt.msg is None,stmt,'unsupported_assertion')
        nodes=stmt.test.values if isinstance(stmt.test,ast.BoolOp) and isinstance(stmt.test.op,ast.And) else [stmt.test]
        checks=[]
        for n in nodes:
            self.check(isinstance(n,ast.Compare) and len(n.ops)==1,n,'unsupported_assertion')
            if isinstance(n.ops[0],ast.IsNot) and isinstance(n.comparators[0],ast.Constant) and n.comparators[0].value is None:
                checks.append(dict(op='not_none',actual=actual_value(n.left),expected=None))
            else:
                self.check(isinstance(n.ops[0],ast.Eq),n,'unsupported_assertion')
                checks.append(dict(op='equal',actual=actual_value(n.left),expected=expected_value(n.comparators[0])))
        return dict(source=self.loc(stmt),predicates=checks)

    def static_checks(self,body):
        if len(body)==1 and isinstance(body[0],ast.With):
            case=self.parser_case(body[0]);return dict(kind='CALENDAR_INPUT',cases=[case],matched=case['matched'])
        env={};checks=[]
        for stmt in body:
            if isinstance(stmt,ast.Assign):
                self.check(len(stmt.targets)==1 and isinstance(stmt.targets[0],ast.Name) and stmt.targets[0].id not in env and stmt.targets[0].id not in self.imports,stmt,'static_assignment_required')
                value=self.eval(stmt.value,env);self.check(isinstance(value,DeclaredResource),stmt,'static_declaration_required');env[stmt.targets[0].id]=value
            else:
                check=self.predicates(stmt,lambda n:self.static_value(n,env),lambda n:self.literal_value(n))
                checks.append(evaluate_check(check,lambda v:v,lambda v:'declared_calendar_contract'))
        self.check(bool(env) and bool(checks),body[0],'static_declaration_observation_required')
        return dict(kind='CALENDAR_DECLARATION',resources=[asdict(v) for v in env.values()],checks=checks,matched=all(c['matched'] for c in checks))

    def literal_value(self,n):
        self.check(all(isinstance(x,(ast.Constant,ast.List,ast.Tuple,ast.Load,ast.UnaryOp,ast.USub)) for x in ast.walk(n)),n,'expected_literal_required')
        return self.eval(n,{})

    def observe(self,n,env,receiver,at):
        if isinstance(n,ast.Name) and n.id in env:
            saved=env[n.id]
            self.check(isinstance(saved,Observation),n,'unsupported_observation');return saved.expression
        if isinstance(n,ast.Attribute) and isinstance(n.value,ast.Name) and n.value.id==receiver and n.attr=='reservations':return dict(op='reservations',at=at)
        if isinstance(n,ast.Attribute) and n.attr=='resource' and isinstance(n.value,ast.Attribute) and n.value.attr=='value' and isinstance(n.value.value,ast.Name):
            saved=env.get(n.value.value.id)
            self.check(isinstance(saved,Observation) and saved.expression.get('op')=='blocked_pool',n,'unsupported_exception_observation');return saved.expression
        if isinstance(n,ast.Call):
            if self.imported(n.func,'deepcopy','copy') and len(n.args)==1 and not n.keywords:return self.observe(n.args[0],env,receiver,at)
            for name in ('snapshot','reservation_risks','is_work_at_risk'):
                if self.method(n,receiver,name) and not n.keywords:
                    self.check(len(n.args)==(1 if name=='is_work_at_risk' else 0),n,'unsupported_observation')
                    return dict(op=name,at=at,**({'work':self.literal_value(n.args[0])} if n.args else {}))
        if isinstance(n,ast.Subscript) and isinstance(n.slice,ast.Constant) and type(n.slice.value) in (int,str):
            key=n.slice.value;self.check(type(key) is str or 0<=key<=128,n,'unsupported_observation_index');return dict(op='field',base=self.observe(n.value,env,receiver,at),key=key)
        if isinstance(n,ast.SetComp) and len(n.generators)==1:
            g=n.generators[0]
            self.check(isinstance(g.target,ast.Name) and not g.ifs and not g.is_async and isinstance(n.elt,ast.Attribute) and isinstance(n.elt.value,ast.Name) and n.elt.value.id==g.target.id and n.elt.attr=='work' and isinstance(g.iter,ast.Attribute) and isinstance(g.iter.value,ast.Name) and g.iter.value.id==receiver and g.iter.attr=='reservations',n,'unsupported_observation')
            return dict(op='work_set',at=at)
        if isinstance(n,ast.Set):
            values=[self.literal_value(v) for v in n.elts]
            self.check(all(type(v) is str for v in values),n,'expected_string_set')
            return dict(op='literal_set',value=sorted(set(values)))
        self.check(not any(isinstance(x,ast.Tuple) for x in ast.walk(n)),n,'unsupported_observation_tuple')
        return dict(op='literal',value=self.literal_value(n))

    def model(self,body,planned):
        env={};receiver=None;ledger=None;events=[];expectations=[];checks=[]
        def save(name,value,n):
            self.check(name not in env and name not in self.imports and name!=receiver,n,'shadowed_model_name');env[name]=value
        def emit(call,expected=None,binding=None):
            self.check(receiver is not None and not call.keywords,call,'unsupported_ledger_operation')
            i=len(events);event=dict(id=f'E{i}',source=self.loc(call),submitted=i)
            if self.method(call,receiver,'reserve'):
                self.check(len(call.args)==4,call,'unsupported_ledger_operation')
                work,needs,start,end=[self.eval(n,{}) for n in call.args]
                self.check(type(needs) in (list,tuple) and all(isinstance(n,Need) for n in needs),call,'explicit_needs_required')
                event.update(kind='book',work=work,start=start,end=end,needs=[dict(pool=n.pool,amount=n.amount) for n in needs]);expectations.append(dict(event=event['id'],source=event['source'],status='BLOCKED' if expected is not False else 'RESERVED',reason=None if expected is False else expected))
                if binding is not None:save(binding,Observation(dict(op='blocked_pool',at=i+1)),call)
            elif self.method(call,receiver,'update_calendar') and expected is False:
                self.check(len(call.args)==2,call,'unsupported_ledger_operation')
                pool,cal=[self.eval(n,{}) for n in call.args];self.check(isinstance(cal,ParsedCalendar),call,'calendar_declaration_required')
                self.check(any(r.key==pool and r.units==cal.maximum for r in ledger.resources),call,'calendar_ceiling_mismatch')
                event.update(kind='update_calendar',pool=pool,calendar=cal.raw);expectations.append(dict(event=event['id'],source=event['source'],status='CALENDAR_UPDATED',reason=None))
            else:self.fail(call,'unsupported_ledger_operation')
            events.append(event)
            return dict(op='update_risks',at=i+1)
        for stmt in body:
            if isinstance(stmt,ast.Assign):
                self.check(len(stmt.targets)==1 and isinstance(stmt.targets[0],ast.Name),stmt,'model_assignment_required');name=stmt.targets[0].id
                if receiver is None:
                    value=self.eval(stmt.value,env)
                    if isinstance(value,DeclaredLedger):
                        self.check(name not in env and name not in self.imports,stmt,'shadowed_model_name');receiver=name;ledger=value
                    else:
                        self.check(type(value) is dict and all(isinstance(r,DeclaredResource) for r in value.values()),stmt,'ledger_initialization_required');save(name,value,stmt)
                elif self.method(stmt.value,receiver,'update_calendar'):
                    save(name,Observation(emit(stmt.value,False)),stmt)
                else:
                    value=stmt.value
                    # Do not silently freeze a live alias to the mutable ledger.
                    copied=isinstance(value,ast.Call) and self.imported(value.func,'deepcopy','copy')
                    fresh=any(self.method(value,receiver,k) for k in ('snapshot','reservation_risks','is_work_at_risk'))
                    self.check(copied or fresh,stmt,'unsupported_observation_capture')
                    save(name,Observation(self.observe(value,env,receiver,len(events))),stmt)
            elif isinstance(stmt,ast.Expr) and isinstance(stmt.value,ast.Call):emit(stmt.value,False)
            elif isinstance(stmt,ast.With):
                call,expected,binding=self.raises(stmt,'CapacityBlocked');emit(call,expected,binding)
            elif isinstance(stmt,ast.Assert):checks.append(self.predicates(stmt,lambda n:self.observe(n,env,receiver,len(events)),lambda n:self.observe(n,env,receiver,len(events))))
            else:self.fail(stmt,'unsupported_statement')
        self.check(ledger is not None and 1<=len(events)<=64,body[0],'request_count')
        self.check(all(r.basis=='MODEL_DECLARED' for r in ledger.resources),body[0],'explicit_capacity_required')
        resources=[asdict(r) for r in ledger.resources]
        capacities={r.key:dict(units=r.units,unit=r.unit,**({'calendar':r.calendar} if r.calendar is not None else {})) for r in ledger.resources}
        model=dict(schema='interval-requests/3',id='imported_calendar',time=dict(decision_unit='event_index',planned_unit=planned),capacities=capacities,events=events)
        source=json.dumps(model,ensure_ascii=True,separators=(',',':'))
        return dict(kind='CALENDAR_MODEL_PROJECTION',structured_source=source,projection=project_intervals(source),resource_context=resources,expectations=expectations,checks=checks)

    def candidate(self,fn,planned):
        self.budget=12000
        if fn.decorator_list:
            cases=parameterized(self,fn,apis=APIS,value=lambda ex,n,env:ex.input_value(n,env),reason=input_reason)
            return dict(kind='CALENDAR_INPUT',cases=cases,matched=all(c['matched'] for c in cases))
        a=fn.args
        self.check(fn.returns is None and not fn.type_params and not a.args and not a.posonlyargs and not a.vararg and not a.kwonlyargs and not a.kwarg,fn,'unsupported_selected_function')
        body=fn.body[1:] if self.docstring(fn.body[0]) else fn.body
        self.check(bool(body),fn,'empty_function')
        has_model=any(isinstance(n,ast.Call) and isinstance(n.func,ast.Attribute) and n.func.attr in ('reserve','update_calendar') for stmt in body for n in ast.walk(stmt))
        return self.model(body,planned) if has_model else self.static_checks(body)


def evaluate_check(check, resolve, basis):
    predicates=[]
    for p in check['predicates']:
        a=resolve(p['actual']);b=resolve(p['expected']) if p['op']=='equal' else None
        predicates.append(dict(op=p['op'],basis=basis(p['actual']),actual=sorted(a) if isinstance(a,set) else a,expected=sorted(b) if isinstance(b,set) else b,matched=a is not None if p['op']=='not_none' else a==b))
    return dict(source=check['source'],predicates=predicates,matched=all(p['matched'] for p in predicates))


def verify_calendar_projection(extraction,frames):
    """Compare supplied traces and declarations, not attest execution provenance."""
    n=len(extraction['expectations'])
    require(len(frames)==n+1,'$.trace','observation_frame_count')
    for i,f in enumerate(frames):
        require(len(f)==6 and f[0]==(None if not i else i-1) and len(f[4])==i,f'$.trace[{i}]','observation_frame_shape')
        if i:require(f[4][-1]['event']==extraction['expectations'][i-1]['event'],f'$.trace[{i}]','observation_event_order')
    def reservations(at):return [dict(resource=r['pool'],work=r['work'],start=r['start'],end=r['end'],units=r['amount']) for r in frames[at][1]]
    def snapshot(at):
        f=frames[at];resources={}
        for r in extraction['resource_context']:
            key=r['key'];v=dict(owner=r['owner'],capacity_units=r['units'],capacity_unit=r['unit'],site=r['site'],capacity_basis=r['basis'])
            if key in f[3]:
                c=f[3][key];v['calendar']=dict(revision=c['revision'],source=c['source'],windows=[dict(start=a,end=b,units=q) for a,b,q in c['windows']],source_authenticity='DECLARED_UNVERIFIED',outside_windows='ZERO_DECLARED_AVAILABILITY')
            resources[key]=v
        result=dict(evidence='MODEL_ONLY',resources=resources,reservations=reservations(at),physical_transport_and_critical_path='NOT_MODELED',economic_productivity='NOT_IDENTIFIABLE')
        if f[3]:result.update(reservation_risks=f[5],planned_slot_axis='SEPARATE_FROM_EVENT_DECISION_CLOCK')
        return result
    def resolve(v):
        op=v['op']
        if op=='literal':return v['value']
        if op=='literal_set':return set(v['value'])
        if op=='field':
            obj=resolve(v['base']);key=v['key']
            require(type(obj) is dict and key in obj or type(obj) is list and type(key) is int and 0<=key<len(obj),'$.trace','observation_field_unavailable');return obj[key]
        at=v['at'];f=frames[at]
        if op=='reservations':return reservations(at)
        if op=='snapshot':return snapshot(at)
        if op=='reservation_risks':return f[5]
        if op=='work_set':return {r['work'] for r in f[1]}
        if op=='is_work_at_risk':return next((r['resource'] for r in f[5] if v['work'] in r['works']),None)
        if op=='update_risks':return f[4][-1]['risks']
        if op=='blocked_pool':return f[4][-1]['blocked_pool']
        raise Invalid('$.trace','unsupported_observation')
    def basis(v):
        keys=[]
        while v['op']=='field':keys.append(v['key']);v=v['base']
        if v['op']=='snapshot':
            if keys and keys[0] in ('evidence','economic_productivity','physical_transport_and_critical_path','planned_slot_axis','source_authenticity','outside_windows'):
                return 'declared_projection_scope'
            if keys and keys[-1] in ('reservations','reservation_risks'):
                return 'supplied_model_history'
            return 'snapshot_history_and_declared_context'
        return 'literal' if v['op'] in ('literal','literal_set') else 'supplied_model_history'
    checks=[evaluate_check(c,resolve,basis) for c in extraction['checks']]
    outcomes=[]
    for i,e in enumerate(extraction['expectations']):
        row=frames[i+1][4][-1];actual=row['status'];reason=row.get('reason')
        if reason in ('CAPACITY_EXCEEDED','CALENDAR_CAPACITY_EXCEEDED'):reason='RESOURCE_'+reason
        matched=actual==e['status'] if e['status']!='BLOCKED' else actual in ('INSUFFICIENT_CAPACITY','WORK_ALREADY_RESERVED') and (e['reason'] is None or reason==e['reason'])
        outcomes.append(dict(event=e['event'],actual=actual,actual_reason=reason,expected=e['status'],expected_reason=e['reason'],matched=matched))
    return dict(checks=checks,outcomes=outcomes,matched=all(r['matched'] for r in checks+outcomes),accepted=False,scope='supplied_trace_and_declared_scope_not_execution_attestation')


def inspect_python_calendar(text):
    raw=parse(text);fields(raw,'schema module source_name planned_unit python functions','$')
    require(raw['schema']==SCHEMA,'$.schema','unsupported_schema')
    planned=validate_source(raw);ex=CalendarExtractor(raw['python'],raw['source_name'],raw['module'])
    names=raw['functions'];require(type(names) is list and len(names)<=64,'$.functions','candidate_count')
    if not names:names=[k for k in ex.functions if k.startswith('test_')]
    require(1<=len(names)<=64 and all(type(k) is str and len(k)<=160 and k in ex.functions for k in names),'$.functions','unknown_function')
    require(len(names)==len(set(names)),'$.functions','duplicate_candidate')
    rows=[];counts=Counter();size=0
    for name in names:
        fn=ex.functions[name];row=dict(function=name,source_locator=ex.loc(fn))
        try:
            result=ex.candidate(fn,planned)
            candidate_bytes=0
            for chunk in json.JSONEncoder(ensure_ascii=True,separators=(',',':')).iterencode(result):
                candidate_bytes+=len(chunk)
                require(candidate_bytes<=131072 and size+candidate_bytes<=1048576,ex.path(fn),'calendar_report_size')
            size+=candidate_bytes
        except Invalid as e:row.update(kind='UNRESOLVED',diagnostic=dict(path=e.path,code=e.code))
        else:row.update(result)
        counts[row['kind']]+=1;rows.append(row)
    return dict(schema=SCHEMA,source_sha256=digest(text),python_sha256=digest(raw['python']),candidates=rows,totals=dict(counts),opaque_bindings=[dict(name=k,source=v[1]) for k,v in ex.imports.items() if v[0]=='opaque_path'],source_executed=False,compiled=False,accepted=False,scope='declared_calendar_ledger_only; opaque_external_paths; no_authority_or_model_execution')
