"""Bounded declaration observations and reservation-input checks; no simulation."""
import ast
import json
from dataclasses import dataclass, asdict
from ir import require
from python_projection import Extractor, Need, Ledger
from python_inputs import capacity_reason, needs_reason, ident, quantity, pytest_name, literal


@dataclass(frozen=True)
class Declaration:
    key: str
    owner: str
    units: int
    unit: str
    basis: str
    site: str | None


def reservation_reason(pools, needs, start, end):
    if type(start) is not int or type(end) is not int or start < 0 or end <= start:
        return 'INVALID_RESERVATION_WINDOW'
    if not needs or len({n.pool for n in needs}) != len(needs):
        return 'INVALID_RESOURCE_REQUIREMENTS'
    if any(n.pool not in pools or not quantity(n.amount) for n in needs):
        return 'INVALID_RESOURCE_REQUIREMENTS'
    return None


class StaticExtractor(Extractor):
    def eval(self, n, env, depth=0):
        if isinstance(n, ast.UnaryOp):
            return literal(self, n, env, depth)
        return super().eval(n, env, depth)

    def record(self, key, args, actual, n):
        row=dict(api=key,arguments=args,actual=actual,source=self.loc(n))
        for chunk in json.JSONEncoder(ensure_ascii=True,separators=(',',':')).iterencode(row):
            self.report_bytes+=len(chunk)
            self.check(self.report_bytes<=65536,n,'static_declaration_size')
        self.calls.append(row)

    def contract(self, key, args, n):
        if key == 'parse_resource_capacity' and len(args) == 1:
            obj = args[0]
            self.check(type(obj) is dict and set(obj)<= {'id','owner','capacity_units','capacity_unit','site'},n,'unsupported_declaration_fields')
            self.check(capacity_reason(obj) is None, n, 'declaration_input_rejected')
            explicit = 'capacity_units' in obj
            result = Declaration(obj['id'], obj['owner'], obj.get('capacity_units', 1),
                                 obj.get('capacity_unit', 'UNSPECIFIED'),
                                 'MODEL_DECLARED' if explicit else 'LEGACY_FIXTURE_DEFAULT', obj.get('site'))
            self.record(key,args,asdict(result),n)
            return result
        if key == 'parse_resource_needs' and len(args) == 3:
            self.check(type(args[0]) is dict and set(args[0])<={'resource_requirements'} and type(args[2]) is dict and all(type(v) in (str,int,bool,type(None)) for v in args[2].values()),n,'unsupported_declaration_fields')
            self.check(needs_reason(*args) is None, n, 'declaration_input_rejected')
            obj, primary, _ = args
            result = tuple(Need(r['resource'],r['units']) for r in sorted(obj['resource_requirements'],key=lambda x:x['resource'])) if 'resource_requirements' in obj else (Need(primary,1),)
            self.record(key,args,[asdict(v) for v in result],n)
            return result
        if key == 'ResourceNeed' and len(args) == 2:
            self.check(type(args[0]) is str and type(args[1]) in (int,bool,str,type(None)),n,'raw_need_literal_required')
            return Need(*args)
        if key == 'CapacityLedger' and len(args) == 1:
            obj = args[0]
            self.check(type(obj) is dict and 1 <= len(obj) <= 16 and all(isinstance(v,Declaration) and k==v.key for k,v in obj.items()),n,'ledger_resource_map_required')
            return Ledger(tuple(obj.values()))
        self.fail(n,'unsupported_static_contract_call')

    def observation(self, node, env):
        if isinstance(node, ast.Tuple):
            return tuple(self.observation(n,env) for n in node.elts)
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
            value = env.get(node.value.id)
            self.check(isinstance(value,Declaration) and node.attr in Declaration.__dataclass_fields__,node,'unsupported_declaration_field')
            return getattr(value,node.attr)
        return self.eval(node,env)

    def declaration(self, body):
        env, checks = {}, []
        for stmt in body:
            if isinstance(stmt, ast.Assign):
                self.check(len(stmt.targets)==1 and isinstance(stmt.targets[0],ast.Name),stmt,'static_assignment_required')
                name=stmt.targets[0].id
                self.check(name not in env and name not in self.imports,stmt,'shadowed_static_name')
                value=self.eval(stmt.value,env)
                self.check(isinstance(value,Declaration) or type(value) is tuple and all(isinstance(n,Need) for n in value),stmt,'static_declaration_required')
                env[name]=value
            elif isinstance(stmt,ast.Assert):
                node=stmt.test
                self.check(stmt.msg is None and isinstance(node,ast.Compare) and len(node.ops)==1 and isinstance(node.ops[0],ast.Eq),stmt,'static_equality_required')
                actual=self.observation(node.left,env)
                # The expected expression must be a literal or ResourceNeed tuple,
                # never a parser call or a second observation of the actual result.
                self.check(all(isinstance(n,(ast.Tuple,ast.Load,ast.Constant)) or isinstance(n,ast.Call) and self.imported(n.func,'ResourceNeed',self.module) and not n.keywords or isinstance(n,ast.Name) and self.imported(n,'ResourceNeed',self.module) for n in ast.walk(node.comparators[0])),stmt,'static_expected_literal_required')
                expected=self.eval(node.comparators[0],{})
                remaining=[256]
                def encode(v):
                    remaining[0]-=1
                    self.check(remaining[0]>=0,stmt,'static_assertion_size')
                    if isinstance(v,Need): return asdict(v)
                    if isinstance(v,tuple): return [encode(x) for x in v]
                    self.check(type(v) in (str,int,bool,type(None)),stmt,'static_assertion_value')
                    return v
                checks.append(dict(source=self.loc(stmt),actual=encode(actual),expected=encode(expected),matched=actual==expected))
            else:self.fail(stmt,'unsupported_static_statement')
        self.check(bool(checks) and bool(self.calls),body[0],'static_declaration_observation_required')
        return dict(kind='DECLARATION', declarations=self.calls, checks=checks,matched=all(c['matched'] for c in checks))

    def invalid_reservations(self, body):
        self.check(len(body)==3 and isinstance(body[0],ast.Assign) and isinstance(body[1],ast.For) and isinstance(body[2],ast.Assert),body[0],'reservation_input_test_shape')
        first,loop,last=body
        self.check(len(first.targets)==1 and isinstance(first.targets[0],ast.Name),first,'ledger_initialization_required')
        receiver=first.targets[0].id; ledger=self.eval(first.value,{})
        self.check(isinstance(ledger,Ledger) and receiver not in self.imports,first,'ledger_initialization_required')
        self.check(isinstance(loop.target,ast.Name) and loop.target.id!=receiver and loop.target.id not in self.imports and not loop.orelse and len(loop.body)==1 and isinstance(loop.body[0],ast.With),loop,'reservation_input_loop_shape')
        self.check(isinstance(loop.iter,(ast.List,ast.Tuple)) and 1<=len(loop.iter.elts)<=64,loop,'reservation_input_rows')
        w=loop.body[0]
        self.check(len(w.items)==1 and w.items[0].optional_vars is None and len(w.body)==1 and isinstance(w.body[0],ast.Expr),w,'reservation_input_raises')
        c=w.items[0].context_expr
        self.check(isinstance(c,ast.Call) and isinstance(c.func,ast.Attribute) and c.func.attr=='raises' and pytest_name(self,c.func.value) and len(c.args)==1 and self.imported(c.args[0],'CapacityInputError',self.module) and (not c.keywords or len(c.keywords)==1 and c.keywords[0].arg=='match'),w,'reservation_input_raises')
        expected=None if not c.keywords else self.eval(c.keywords[0].value,{})
        self.check(expected is None or expected in ('INVALID_RESERVATION_WINDOW','INVALID_RESOURCE_REQUIREMENTS'),w,'reservation_input_reason')
        call=w.body[0].value
        self.check(self.method(call,receiver,'reserve') and not call.keywords,call,'reservation_input_call')
        cases=[]; pools={r.key for r in ledger.resources}
        for i,row in enumerate(loop.iter.elts):
            env={loop.target.id:self.eval(row,{})};args=[]
            for a in call.args:
                if isinstance(a,ast.Starred):
                    self.check(isinstance(a.value,ast.Name) and a.value.id==loop.target.id,a,'reservation_input_unpack')
                    value=env[a.value.id];self.check(type(value) in (tuple,list) and len(value)<=4,a,'reservation_input_unpack');args.extend(value)
                else:args.append(self.eval(a,env))
            self.check(len(args)==4 and ident(args[0]) and type(args[1]) in (list,tuple) and all(isinstance(n,Need) for n in args[1]),call,'reservation_input_arguments')
            work,needs,start,end=args
            actual=reservation_reason(pools,needs,start,end)
            # A valid input would require a model decision and can mutate the ledger.
            self.check(actual is not None,row,'reservation_requires_model_execution')
            cases.append(dict(case=i,source=self.loc(row),call_source=self.loc(call),work=work,needs=[asdict(n) for n in needs],start=start,end=end,expected_reason=expected,actual_reason=actual,matched=expected is None or actual==expected))
        node=last.test
        def reservations(n):return isinstance(n,ast.Attribute) and isinstance(n.value,ast.Name) and n.value.id==receiver and n.attr=='reservations'
        empty=(isinstance(node,ast.UnaryOp) and isinstance(node.op,ast.Not) and reservations(node.operand) or isinstance(node,ast.Compare) and len(node.ops)==1 and isinstance(node.ops[0],ast.Eq) and reservations(node.left) and isinstance(node.comparators[0],ast.List) and not node.comparators[0].elts)
        self.check(last.msg is None and empty,last,'reservation_input_final_assertion')
        return dict(kind='RESERVATION_INPUT',declarations=self.calls,resources=[asdict(r) for r in ledger.resources],cases=cases,checks=[dict(source=self.loc(last),kind='empty_ledger',basis='all_calls_rejected_before_booking',actual=0,expected=0,matched=True)],matched=all(r['matched'] for r in cases))

    def inspect_static(self, fn):
        self.calls=[]; self.budget=12000; self.report_bytes=0
        a=fn.args
        self.check(not fn.decorator_list and fn.returns is None and not fn.type_params and not a.args and not a.posonlyargs and not a.vararg and not a.kwonlyargs and not a.kwarg,fn,'static_function_signature')
        body=fn.body[1:] if self.docstring(fn.body[0]) else fn.body
        self.check(bool(body),fn,'empty_function')
        if any(isinstance(n,ast.For) for n in body):return self.invalid_reservations(body)
        return self.declaration(body)
