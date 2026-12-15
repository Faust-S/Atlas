"""Inspect multiple declared Python fixtures without compiling or executing them."""
from collections import Counter
import json
from ir import Invalid, LIMIT, digest, fields, parse, require
from python_projection import Extractor, SCHEMA as SOURCE_SCHEMA, extract_selected, validate_source

SCHEMA = 'capacity-ledger-python-catalog/1'
MAX_FUNCTIONS = 64

# Classification describes the first observed obstacle, not a complete repair plan.
REVIEW_GROUPS = {
    'unsupported_selected_function': 'FUNCTION_SIGNATURE',
    'unsupported_helper_signature': 'FUNCTION_SIGNATURE',
    'helper_arguments': 'FUNCTION_SIGNATURE',
    'unsupported_assertion': 'OBSERVATION',
    'unsupported_observation': 'OBSERVATION',
    'unsupported_exception_block': 'OBSERVATION',
    'unsupported_expected_exception': 'OBSERVATION',
    'ledger_initialization_required': 'MODEL_CONTRACT',
    'explicit_resource_fields_required': 'MODEL_CONTRACT',
    'unsupported_contract_call': 'MODEL_CONTRACT',
    'explicit_needs_required': 'MODEL_CONTRACT',
    'unsupported_ledger_operation': 'MODEL_CONTRACT',
    'static_evaluation_limit': 'ANALYSIS_LIMIT',
    'unsupported_statement': 'CONTROL_FLOW',
    'unsupported_helper_statement': 'CONTROL_FLOW',
    'unsupported_expression': 'EXPRESSION',
    'unresolved_name': 'EXPRESSION',
}


def selected_input(raw, function):
    """Canonical compile_python envelope, using the exact original source text."""
    return dict(schema=SOURCE_SCHEMA, module=raw['module'], source_name=raw['source_name'],
                function=function, planned_unit=raw['planned_unit'], python=raw['python'])


def encode_selected(raw, function):
    return json.dumps(selected_input(raw,function),ensure_ascii=True,sort_keys=True,separators=(',',':'))


def inspect_python(text):
    raw=parse(text)
    fields(raw,'schema module source_name planned_unit python functions','$')
    require(raw['schema']==SCHEMA,'$.schema','unsupported_schema')
    planned=validate_source(raw)
    requested=raw['functions']
    require(type(requested) is list and len(requested)<=MAX_FUNCTIONS,'$.functions','candidate_count')
    ex=Extractor(raw['python'],raw['source_name'],raw['module'])
    if requested:
        seen=set()
        for i,key in enumerate(requested):
            path=f'$.functions[{i}]'
            require(type(key) is str and len(key)<=160 and key.isidentifier(),path,'invalid_identifier')
            require(key not in seen,path,'duplicate_candidate')
            require(key in ex.functions,path,'unknown_function')
            seen.add(key)
        candidates=list(requested)
    else:
        candidates=[key for key in ex.functions if key.startswith('test_')]
        require(1<=len(candidates)<=MAX_FUNCTIONS,'$.functions','candidate_count')
        require(all(len(key)<=160 for key in candidates),'$.functions','invalid_identifier')
    report=[];groups=Counter();codes=Counter();counts=Counter();n_requests=n_checks=0
    for key in candidates:
        row=dict(function=key,source_locator=ex.loc(ex.functions[key]))
        envelope=selected_input(raw,key)
        encoded=encode_selected(raw,key)
        try:
            # Match the ordinary single-function source boundary, including its size limit.
            require(len(encoded)<=LIMIT,'$','source_size')
            result=extract_selected(envelope,encoded,ex,planned)
        except Invalid as exc:
            category=REVIEW_GROUPS.get(exc.code,'OTHER_INPUT_OR_SEMANTIC_LIMIT')
            row.update(status='NEEDS_REVIEW',diagnostic=dict(path=exc.path,code=exc.code,category=category))
            groups[category]+=1;codes[exc.code]+=1
        else:
            n=len(result['expectations']);checks=len(result['checks'])
            row.update(status='PROJECTABLE',request_count=n,check_count=checks,
                       compile_source_sha256=result['source_sha256'],structured_source_sha256=result['structured_source_sha256'],
                       model_source_sha256=result['projection']['model_source_sha256'])
            n_requests+=n;n_checks+=checks
        counts[row['status']]+=1
        report.append(row)
    selected=set(candidates)
    return dict(schema=SCHEMA,source_sha256=digest(text),python_sha256=digest(raw['python']),
                selection='EXPLICIT' if requested else 'TOP_LEVEL_TEST_FUNCTIONS',
                candidates=report,not_assessed=[dict(function=k,source_locator=ex.loc(fn)) for k,fn in ex.functions.items() if k not in selected],
                totals=dict(candidates=len(report),projectable=counts['PROJECTABLE'],needs_review=counts['NEEDS_REVIEW'],requests=n_requests,checks=n_checks),
                diagnostic_categories=dict(sorted(groups.items())),diagnostic_codes=dict(sorted(codes.items())),
                compile_envelope_encoding='json ensure_ascii=True sort_keys=True separators=(comma,colon)',
                source_executed=False,compiled=False,scope='static_projection_only; one_first_diagnostic_per_candidate; not_acceptance_or_execution')
