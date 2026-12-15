"""Check a bounded literal parameterization of the declared capacity input contract.

These are parser tests, not simulated reservations. Never import the source module.
"""
import ast
import json
import math
import re
from ir import Invalid, digest, fields, parse, require
from python_projection import Extractor

SCHEMA = 'capacity-ledger-python-input-checks/1'
APIS = {'parse_resource_capacity': 1, 'parse_resource_needs': 3}


def literal(ex, node, env, depth=0):
    ex.budget -= 1
    ex.check(ex.budget >= 0 and depth <= 24, node, 'static_evaluation_limit')
    ev = lambda n: literal(ex, n, env, depth+1)
    if isinstance(node, ast.Constant):
        v = node.value
        if (v is None or type(v) is bool or type(v) is int and v.bit_length() <= 128
                or type(v) is float and math.isfinite(v) or type(v) is str and len(v) <= 1024):
            return v
    elif isinstance(node, ast.Name) and node.id in env:
        return env[node.id]
    elif isinstance(node, ast.List) and len(node.elts) <= 128:
        return [ev(n) for n in node.elts]
    elif isinstance(node, ast.Dict) and len(node.keys) <= 128:
        result = {}
        for k,v in zip(node.keys,node.values):
            value = ev(v)
            if k is None:
                ex.check(type(value) is dict,node,'literal_unpack_required')
                result.update(value)
            else:
                key = ev(k)
                ex.check(type(key) is str,node,'literal_string_key_required')
                result[key] = value
            ex.check(len(result) <= 128,node,'literal_size')
        return result
    elif isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd,ast.USub)):
        v = ev(node.operand)
        if type(v) in (int,float):
            return -v if isinstance(node.op,ast.USub) else v
    elif isinstance(node, ast.BinOp) and isinstance(node.op, ast.Pow):
        a,b = ev(node.left),ev(node.right)
        if type(a) is int and type(b) is int and abs(a) <= 10**9 and 0 <= b <= 32:
            v = a**b
            if v.bit_length() <= 128:
                return v
    ex.fail(node,'unsupported_input_literal')


def ident(value):
    return type(value) is str and bool(value.strip()) and len(value) <= 128


def quantity(value):
    return type(value) is int and 1 <= value <= 1000000


def capacity_reason(obj):
    if type(obj) is not dict:
        return 'RESOURCE_MUST_BE_OBJECT'
    require('calendar' not in obj,'$.arguments','calendar_contract_not_supported')
    for key,reason in [('id','INVALID_RESOURCE_ID'),('owner','INVALID_RESOURCE_OWNER')]:
        if not ident(obj.get(key)):
            return reason
    pair = ('capacity_units' in obj,'capacity_unit' in obj)
    if pair[0] != pair[1]:
        return 'CAPACITY_UNITS_AND_UNIT_REQUIRED_TOGETHER'
    if pair[0]:
        if not quantity(obj['capacity_units']):
            return 'INVALID_CAPACITY_UNITS'
        if not ident(obj['capacity_unit']):
            return 'INVALID_CAPACITY_UNIT'
    if obj.get('site') is not None and not ident(obj['site']):
        return 'INVALID_RESOURCE_SITE'
    return None


def needs_reason(obj,primary,resources):
    require(type(obj) is dict and type(resources) is dict,'$.arguments','needs_contract_arguments')
    if not ident(primary):
        return 'INVALID_PRIMARY_RESOURCE'
    if 'resource_requirements' not in obj:
        return None
    items = obj['resource_requirements']
    if type(items) is not list or not 1 <= len(items) <= 32:
        return 'INVALID_RESOURCE_REQUIREMENT_LIST'
    used = set()
    for item in items:
        if type(item) is not dict or set(item) != {'resource','units'}:
            return 'INVALID_RESOURCE_REQUIREMENT_FIELDS'
        key = item['resource']
        if not ident(key):
            return 'INVALID_REQUIRED_RESOURCE'
        if not quantity(item['units']):
            return 'INVALID_REQUIRED_RESOURCE_UNITS'
        if key in used:
            return 'DUPLICATE_RESOURCE_REQUIREMENT'
        if key not in resources:
            return 'REQUIRED_RESOURCE_UNKNOWN'
        used.add(key)
    return None if primary in used else 'PRIMARY_RESOURCE_REQUIREMENT_MISSING'


def pytest_name(ex,node):
    return isinstance(node,ast.Name) and ex.imports.get(node.id)==('import','pytest')


def parameterized(ex,fn,*,apis=APIS,value=literal,reason=None):
    """Exactly one literal parametrize decorator and one raises block."""
    a = fn.args
    ex.check(len(fn.decorator_list)==1 and fn.returns is None and not fn.type_params
             and not a.posonlyargs and not a.vararg and not a.kwonlyargs and not a.kwarg
             and not a.defaults and all(p.annotation is None for p in a.args),fn,'input_test_signature')
    d = fn.decorator_list[0]
    ex.check(isinstance(d,ast.Call) and isinstance(d.func,ast.Attribute) and d.func.attr=='parametrize'
             and isinstance(d.func.value,ast.Attribute) and d.func.value.attr=='mark'
             and pytest_name(ex,d.func.value.value) and len(d.args)==2 and not d.keywords,d,'input_test_parametrize')
    names = [p.arg for p in a.args]
    ex.check(2 <= len(names) <= 8 and len(set(names))==len(names) and not set(names)&ex.imports.keys(),fn,'input_test_signature')
    declared = value(ex,d.args[0],{})
    ex.check(type(declared) is str and [k.strip() for k in declared.split(',')]==names,d,'input_test_parameters')
    rows = d.args[1]
    ex.check(isinstance(rows,ast.List) and 1 <= len(rows.elts) <= 64,rows,'input_test_rows')
    body = fn.body[1:] if ex.docstring(fn.body[0]) else fn.body
    ex.check(len(body)==1 and isinstance(body[0],ast.With),fn,'input_test_body')
    w = body[0]
    ex.check(len(w.items)==1 and w.items[0].optional_vars is None and len(w.body)==1 and isinstance(w.body[0],ast.Expr),w,'input_test_raises')
    c = w.items[0].context_expr
    ex.check(isinstance(c,ast.Call) and isinstance(c.func,ast.Attribute) and c.func.attr=='raises'
             and pytest_name(ex,c.func.value) and len(c.args)==1 and ex.imported(c.args[0],'CapacityInputError',ex.module)
             and len(c.keywords)==1 and c.keywords[0].arg=='match',w,'input_test_raises')
    call = w.body[0].value
    ex.check(isinstance(call,ast.Call) and isinstance(call.func,ast.Name) and not call.keywords,call,'input_test_call')
    binding = ex.imports.get(call.func.id)
    ex.check(binding is not None and binding[0]==ex.module and binding[1] in apis and len(call.args)==apis[binding[1]],call,'input_test_call')
    api = binding[1]
    result = []
    argument_bytes = 0
    for i,row in enumerate(rows.elts):
        ex.check(isinstance(row,(ast.Tuple,ast.List)) and len(row.elts)==len(names),row,'input_test_row_shape')
        env = dict(zip(names,[value(ex,n,{}) for n in row.elts]))
        expected = value(ex,c.keywords[0].value,env)
        ex.check(type(expected) is str and re.fullmatch('[A-Z_]{1,96}',expected),row,'input_test_reason_literal')
        args = [value(ex,n,env) for n in call.args]
        # Bound expanded arguments before storing them, including repeated references.
        case_bytes = 0
        for chunk in json.JSONEncoder(ensure_ascii=True,separators=(',',':')).iterencode(args):
            case_bytes += len(chunk)
            ex.check(case_bytes<=16384 and argument_bytes+case_bytes<=65536,row,'input_test_argument_size')
        argument_bytes += case_bytes
        actual = reason(api,args) if reason is not None else (capacity_reason(*args) if api=='parse_resource_capacity' else needs_reason(*args))
        result.append(dict(case=i,api=api,arguments=args,expected_reason=expected,actual_reason=actual,
                           matched=actual==expected,source_locator=ex.loc(row),call_source=ex.loc(call)))
    return result


def check_python_inputs(text):
    raw = parse(text)
    fields(raw,'schema module source_name python functions','$')
    require(raw['schema']==SCHEMA,'$.schema','unsupported_schema')
    require(type(raw['module']) is str and len(raw['module'])<=160 and re.fullmatch(r'[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*',raw['module'],re.ASCII),'$.module','invalid_module_contract')
    require(type(raw['source_name']) is str and 1<=len(raw['source_name'])<=180 and raw['source_name'].strip() and raw['source_name'].isprintable(),'$.source_name','source_locator_required')
    require(type(raw['python']) is str and len(raw['python'].encode('utf-8','surrogatepass'))<=65536,'$.python','source_size')
    sha = digest(raw['python'])
    ex = Extractor(raw['python'],raw['source_name'],raw['module'])
    names = raw['functions']
    require(type(names) is list and 1<=len(names)<=16,'$.functions','candidate_count')
    seen = set()
    for i,key in enumerate(names):
        path = f'$.functions[{i}]'
        require(type(key) is str and len(key)<=160 and key.isidentifier(),path,'invalid_identifier')
        require(key in ex.functions,path,'unknown_function')
        require(key not in seen,path,'duplicate_candidate')
        seen.add(key)
    report = []
    for key in names:
        fn = ex.functions[key]; ex.budget = 12000
        row = dict(function=key,source_locator=ex.loc(fn))
        try:
            cases = parameterized(ex,fn)
        except Invalid as exc:
            row.update(status='NEEDS_REVIEW',diagnostic=dict(path=exc.path,code=exc.code))
        else:
            row.update(status='CHECKED',cases=cases,matched=all(c['matched'] for c in cases))
        report.append(row)
    cases = [c for row in report for c in row.get('cases',[])]
    checked = sum(row['status']=='CHECKED' for row in report)
    return dict(schema=SCHEMA,source_sha256=digest(text),python_sha256=sha,contract_module=raw['module'],
                functions=report,totals=dict(selected=len(names),checked=checked,needs_review=len(names)-checked,
                cases=len(cases),matched=sum(c['matched'] for c in cases)),
                matched=checked==len(names) and all(c['matched'] for c in cases),
                source_executed=False,compiled=False,accepted=False,
                scope='literal_negative_parser_tests; declared_contract_not_imported; exact_reason_tokens; no_calendar_or_model_execution')
