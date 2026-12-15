"""Static lowering of a bounded capacity-ledger Python fixture contract.

The input is syntax, never imported or executed. This is not a general Python
interpreter. Only selected, explicitly supported ledger operations are lowered.
"""
import ast
import inspect
import json
import re
from dataclasses import dataclass
from ir import IDENT, Invalid, digest, fields, integer, parse, require, LIMIT
from interval_projection import project_intervals
from capacity_ir import unit
from python_observations import extract_snapshot_check

SCHEMA = 'capacity-ledger-python/1'
API = {'CapacityLedger', 'ResourceNeed', 'CapacityBlocked', 'CapacityInputError', 'parse_resource_capacity', 'parse_resource_needs'}
REASONS = {'RESOURCE_CAPACITY_EXCEEDED': 'INSUFFICIENT_CAPACITY', 'WORK_ALREADY_RESERVED': 'WORK_ALREADY_RESERVED'}


@dataclass(frozen=True)
class Resource:
    id: str
    owner: str
    units: int
    unit: str
    site: str | None
    origin: str


@dataclass(frozen=True)
class Need:
    pool: str
    amount: int


@dataclass(frozen=True)
class Ledger:
    resources: tuple[Resource, ...]


class Extractor:
    contract_names = API

    def __init__(self, source, source_name, module):
        self.source, self.source_name, self.module = source, source_name, module
        self.functions, self.imports = {}, {}
        self.budget = 12000
        try:
            tree = ast.parse(source)
        except (SyntaxError, ValueError, RecursionError) as e:
            raise Invalid(f'$.python:L{getattr(e,"lineno",None) or 1}', 'invalid_python') from e
        require(sum(1 for _ in ast.walk(tree)) <= 12000, '$.python', 'ast_size')
        # Ignore unrelated function bodies, not executable module statements.
        for n in tree.body:
            if isinstance(n, ast.FunctionDef):
                self.bind(n.name, ('function', n), n)
                self.functions[n.name] = n
            elif isinstance(n, ast.ImportFrom) and not n.level and n.module:
                for a in n.names:
                    self.check(a.name != '*', n, 'star_import')
                    self.bind(a.asname or a.name, (n.module, a.name), n)
            elif isinstance(n, ast.Import):
                for a in n.names:
                    self.bind(a.asname or a.name.split('.')[0], ('import', a.name), n)
            elif not self.docstring(n):
                self.module_statement(n)

    def module_statement(self, n):
        self.fail(n, 'unsupported_module_statement')

    @staticmethod
    def docstring(n):
        return isinstance(n, ast.Expr) and isinstance(n.value, ast.Constant) and type(n.value.value) is str

    def path(self, n):
        return f'$.python:L{n.lineno}'

    def loc(self, n):
        return f'{self.source_name}#L{n.lineno}-L{n.end_lineno}'

    def fail(self, n, code):
        raise Invalid(self.path(n), code)

    def check(self, ok, n, code):
        require(ok, self.path(n), code)

    def bind(self, key, value, n):
        self.check(key not in self.imports, n, 'ambiguous_module_binding')
        self.imports[key] = value

    def imported(self, n, name, module):
        return isinstance(n, ast.Name) and self.imports.get(n.id) == (module, name)

    def simple_name(self, value, n):
        self.check(type(value) is str and IDENT.fullmatch(value), n, 'invalid_identifier')
        return value

    def positive(self, value, n):
        self.check(type(value) is int and 1 <= value <= 1000000, n, 'capacity_units_required')
        return value

    def resource(self, obj, n):
        self.check(type(obj) is dict and set(obj) in ({'id','owner','capacity_units','capacity_unit'}, {'id','owner','capacity_units','capacity_unit','site'}), n, 'explicit_resource_fields_required')
        key = self.simple_name(obj['id'], n)
        owner, site = obj['owner'], obj.get('site')
        self.check(type(owner) is str and bool(owner.strip()) and (site is None or type(site) is str and bool(site.strip())), n, 'resource_metadata_required')
        return Resource(key, owner, self.positive(obj['capacity_units'], n), unit(obj['capacity_unit'], self.path(n)), site, self.loc(n))

    def eval(self, n, env, depth=0):
        self.budget -= 1
        self.check(self.budget >= 0 and depth <= 24, n, 'static_evaluation_limit')
        ev = lambda x: self.eval(x, env, depth+1)
        if isinstance(n, ast.Constant):
            v=n.value
            self.check(type(v) in (int,str,bool,type(None)) and (type(v) is not int or abs(v)<=10**9) and (type(v) is not str or len(v)<=1024), n, 'unsupported_literal')
            return v
        if isinstance(n, ast.Name):
            self.check(n.id in env,n,'unresolved_name')
            return env[n.id]
        if isinstance(n,(ast.List,ast.Tuple)):
            self.check(len(n.elts)<=128,n,'literal_size')
            vals=[ev(x) for x in n.elts]
            return tuple(vals) if isinstance(n,ast.Tuple) else vals
        if isinstance(n,ast.Dict):
            self.check(len(n.keys)<=128 and all(k is not None for k in n.keys),n,'literal_size')
            result={}
            for k,v in zip(n.keys,n.values):
                key=ev(k);self.check(type(key) is str and key not in result,n,'ambiguous_dictionary')
                result[key]=ev(v)
            return result
        if isinstance(n,ast.IfExp):
            cond=ev(n.test);self.check(type(cond) is bool,n,'boolean_condition_required')
            return ev(n.body if cond else n.orelse)
        if isinstance(n,ast.BinOp) and isinstance(n.op,ast.Add):
            a,b=ev(n.left),ev(n.right)
            self.check(type(a) is type(b) and type(a) in (list,tuple) and len(a)+len(b)<=128,n,'unsupported_addition')
            return a+b
        if isinstance(n,ast.Call) and isinstance(n.func,ast.Name):
            key=n.func.id
            self.check(key not in env,n,'shadowed_callable')
            self.check(all(k.arg is not None for k in n.keywords) and len({k.arg for k in n.keywords})==len(n.keywords),n,'unsupported_arguments')
            args=[ev(a) for a in n.args];kw={k.arg:ev(k.value) for k in n.keywords}
            binding=self.imports.get(key)
            if binding and binding[0]==self.module and binding[1] in self.contract_names:
                self.check(not kw,n,'contract_positional_arguments_required')
                return self.contract(binding[1],args,n)
            if key in self.functions:
                return self.helper(self.functions[key],args,kw,depth+1,n)
        self.fail(n,'unsupported_expression')

    def contract(self, key, args, n):
        if key=='parse_resource_capacity' and len(args)==1:
            return self.resource(args[0],n)
        if key=='ResourceNeed' and len(args)==2:
            return Need(self.simple_name(args[0],n),self.positive(args[1],n))
        if key=='CapacityLedger' and len(args)==1:
            obj=args[0]
            self.check(type(obj) is dict and 1<=len(obj)<=16 and all(isinstance(v,Resource) and k==v.id for k,v in obj.items()),n,'ledger_resource_map_required')
            return Ledger(tuple(obj.values()))
        if key=='parse_resource_needs' and len(args)==3:
            obj,primary,resources=args
            self.check(type(obj) is dict and set(obj)=={'resource_requirements'} and type(resources) is dict,n,'explicit_needs_required')
            primary=self.simple_name(primary,n)
            raw=obj['resource_requirements']
            self.check(type(raw) is list and 1<=len(raw)<=16,n,'need_count')
            entries=[];seen=set()
            for row in raw:
                self.check(type(row) is dict and set(row)=={'resource','units'},n,'need_fields')
                pool=self.simple_name(row['resource'],n)
                self.check(pool in resources and pool not in seen,n,'unknown_or_duplicate_pool')
                entries.append(Need(pool,self.positive(row['units'],n)));seen.add(pool)
            self.check(primary in seen,n,'primary_need_missing')
            return tuple(sorted(entries,key=lambda x:x.pool))
        self.fail(n,'unsupported_contract_call')

    def helper(self, fn, args, kw, depth, call):
        a=fn.args
        self.check(depth<=24,call,'static_evaluation_limit')
        self.check(not fn.decorator_list and fn.returns is None and not fn.type_params and not a.posonlyargs and not a.vararg and not a.kwonlyargs and not a.kwarg and all(x.annotation is None for x in a.args),call,'unsupported_helper_signature')
        names=[x.arg for x in a.args]
        self.check(len(names)==len(set(names)),call,'unsupported_helper_signature')
        defaults=[inspect.Parameter.empty]*(len(names)-len(a.defaults))+[self.eval(x,{},depth+1) for x in a.defaults]
        sig=inspect.Signature([inspect.Parameter(k,inspect.Parameter.POSITIONAL_OR_KEYWORD,default=v) for k,v in zip(names,defaults)])
        try:
            bound=sig.bind(*args,**kw);bound.apply_defaults()
        except TypeError as e:
            raise Invalid(self.path(call),'helper_arguments') from e
        env=dict(bound.arguments)
        body=fn.body[1:] if self.docstring(fn.body[0]) else fn.body
        self.check(bool(body) and isinstance(body[-1],ast.Return) and body[-1].value is not None,call,'unsupported_helper_body')
        for stmt in body[:-1]:
            self.check(isinstance(stmt,ast.Assign) and len(stmt.targets)==1 and isinstance(stmt.targets[0],ast.Name) and stmt.targets[0].id not in env,stmt,'unsupported_helper_statement')
            env[stmt.targets[0].id]=self.eval(stmt.value,env,depth+1)
        return self.eval(body[-1].value,env,depth+1)

    @staticmethod
    def method(node, receiver, method):
        return isinstance(node,ast.Call) and isinstance(node.func,ast.Attribute) and isinstance(node.func.value,ast.Name) and node.func.value.id==receiver and node.func.attr==method

    def reserve(self, n, receiver, ledger, requests, expectations, expected='RESERVED', reason=None):
        self.check(self.method(n,receiver,'reserve') and len(n.args)==4 and not n.keywords,n,'unsupported_ledger_operation')
        work,needs,start,end=[self.eval(x,{}) for x in n.args]
        self.simple_name(work,n)
        self.check(type(needs) in (list,tuple) and 1<=len(needs)<=16 and all(isinstance(x,Need) for x in needs),n,'explicit_needs_required')
        pools={r.id for r in ledger.resources}
        self.check(all(x.pool in pools for x in needs) and len({x.pool for x in needs})==len(needs),n,'unknown_or_duplicate_pool')
        self.check(type(start) is int and type(end) is int and 0<=start<end<=10**9,n,'invalid_interval')
        i=len(requests);rid=f'R{i}'
        requests.append(dict(id=rid,work=work,source=self.loc(n),submitted=i,start=start,end=end,needs=[dict(pool=x.pool,amount=x.amount) for x in needs]))
        expectations.append(dict(request=rid,source=self.loc(n),status=expected,original_exception=reason))

    def assertion(self, n, receiver, snapshots, count):
        expr=n.test
        self.check(n.msg is None and isinstance(expr,ast.Compare) and len(expr.ops)==1 and isinstance(expr.ops[0],ast.Eq),n,'unsupported_assertion')
        left,right=expr.left,expr.comparators[0]
        def reservations(v): return isinstance(v,ast.Attribute) and isinstance(v.value,ast.Name) and v.value.id==receiver and v.attr=='reservations'
        if isinstance(left,ast.Call) and isinstance(left.func,ast.Name) and left.func.id=='len' and 'len' not in self.imports and len(left.args)==1 and not left.keywords and reservations(left.args[0]) and isinstance(right,ast.Constant) and type(right.value) is int and right.value>=0:
            return dict(kind='reservation_count',after_requests=count,expected=right.value,source=self.loc(n))
        if reservations(left) and isinstance(right,ast.List) and not right.elts:
            return dict(kind='reservation_count',after_requests=count,expected=0,source=self.loc(n))
        if self.method(left,receiver,'snapshot') and not left.args and not left.keywords and isinstance(right,ast.Name) and right.id in snapshots:
            return dict(kind='snapshot_unchanged',after_requests=count,baseline_after_requests=snapshots[right.id],source=self.loc(n),scope='booking_history_and_fixed_resource_context')
        observation = extract_snapshot_check(self,n,left,right,snapshots,count)
        if observation is not None:
            return observation
        self.fail(n,'unsupported_assertion')

    def extract(self, function):
        require(function in self.functions,'$.function','unknown_function')
        fn=self.functions[function];a=fn.args
        self.check(not fn.decorator_list and fn.returns is None and not fn.type_params and not a.args and not a.posonlyargs and not a.vararg and not a.kwonlyargs and not a.kwarg,fn,'unsupported_selected_function')
        body=fn.body[1:] if self.docstring(fn.body[0]) else fn.body
        self.check(bool(body),fn,'empty_function')
        first=body[0]
        self.check(isinstance(first,ast.Assign) and len(first.targets)==1 and isinstance(first.targets[0],ast.Name),first,'ledger_initialization_required')
        receiver=first.targets[0].id;ledger=self.eval(first.value,{})
        self.check(isinstance(ledger,Ledger),first,'ledger_initialization_required')
        self.check(receiver not in self.imports and receiver!='len',first,'shadowed_ledger_name')
        requests=[];expectations=[];checks=[];snapshots={}
        for stmt in body[1:]:
            if isinstance(stmt,ast.Expr):
                self.reserve(stmt.value,receiver,ledger,requests,expectations)
            elif isinstance(stmt,ast.With):
                self.check(len(stmt.items)==1 and stmt.items[0].optional_vars is None and len(stmt.body)==1 and isinstance(stmt.body[0],ast.Expr),stmt,'unsupported_exception_block')
                call=stmt.items[0].context_expr
                self.check(isinstance(call,ast.Call) and isinstance(call.func,ast.Attribute) and call.func.attr=='raises' and isinstance(call.func.value,ast.Name) and self.imports.get(call.func.value.id)==('import','pytest') and len(call.args)==1 and self.imported(call.args[0],'CapacityBlocked',self.module) and len(call.keywords)==1 and call.keywords[0].arg=='match' and isinstance(call.keywords[0].value,ast.Constant),stmt,'unsupported_exception_block')
                reason=call.keywords[0].value.value
                self.check(type(reason) is str and reason in REASONS,stmt,'unsupported_expected_exception')
                self.reserve(stmt.body[0].value,receiver,ledger,requests,expectations,REASONS[reason],reason)
                expectations[-1]['expectation_source']=self.loc(stmt)
            elif isinstance(stmt,ast.Assert):
                checks.append(self.assertion(stmt,receiver,snapshots,len(requests)))
            elif isinstance(stmt,ast.Assign):
                n=stmt.value
                direct = self.method(n,receiver,'snapshot') and not n.args and not n.keywords
                copied = isinstance(n,ast.Call) and self.imported(n.func,'deepcopy','copy') and len(n.args)==1 and not n.keywords and self.method(n.args[0],receiver,'snapshot') and not n.args[0].args and not n.args[0].keywords
                self.check(len(stmt.targets)==1 and isinstance(stmt.targets[0],ast.Name) and stmt.targets[0].id not in snapshots and stmt.targets[0].id not in self.imports and stmt.targets[0].id not in (receiver,'len') and (direct or copied),stmt,'unsupported_observation')
                snapshots[stmt.targets[0].id]=len(requests)
            else:self.fail(stmt,'unsupported_statement')
        self.check(1<=len(requests)<=64,fn,'request_count')
        return ledger,requests,expectations,checks


def validate_source(raw, selected=False):
    require(type(raw['module']) is str and len(raw['module'])<=160 and re.fullmatch(r'[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*',raw['module'],re.ASCII),'$.module','invalid_module_contract')
    require(type(raw['source_name']) is str and 1<=len(raw['source_name'])<=180 and raw['source_name'].strip() and raw['source_name'].isprintable(),'$.source_name','source_locator_required')
    if selected:
        require(type(raw['function']) is str and len(raw['function'])<=160 and raw['function'].isidentifier(),'$.function','invalid_identifier')
    require(type(raw['python']) is str and len(raw['python'].encode('utf-8','surrogatepass'))<=LIMIT//2,'$.python','source_size')
    digest(raw['python'])
    planned=unit(raw['planned_unit'],'$.planned_unit')
    return planned


def extract_selected(raw, text, ex, planned):
    ex.budget = 12000
    ledger,requests,expectations,checks=ex.extract(raw['function'])
    model=dict(schema='interval-requests/2',id='imported_capacity',time=dict(decision_unit='request_index',planned_unit=planned),capacities={r.id:dict(units=r.units,unit=r.unit) for r in ledger.resources},requests=requests)
    lowered=json.dumps(model,ensure_ascii=True,separators=(',',':'))
    projection=project_intervals(lowered)
    return dict(schema=SCHEMA,source_sha256=digest(text),python_sha256=digest(raw['python']),function=raw['function'],function_source=ex.loc(ex.functions[raw['function']]),contract_module=raw['module'],structured_source=lowered,structured_source_sha256=digest(lowered),projection=projection,expectations=expectations,checks=checks,resource_context=[vars(r) for r in ledger.resources],scope='static_fixture_contract; declared_api_not_imported; request_order_not_event_clock; fixed_capacity; owner_site_metadata_not_authority; checks_not_executed',source_executed=False)


def extract_python(text):
    raw=parse(text)
    fields(raw,'schema module source_name function planned_unit python','$')
    require(raw['schema']==SCHEMA,'$.schema','unsupported_schema')
    planned=validate_source(raw,selected=True)
    ex=Extractor(raw['python'],raw['source_name'],raw['module'])
    return extract_selected(raw,text,ex,planned)
