"""One inventory of model projections and separate static contract checks."""
import json
from collections import Counter
from ir import Invalid, digest, fields, parse, require
from python_catalog import SCHEMA as MODEL_CATALOG, inspect_python
from python_inputs import parameterized
from python_static import StaticExtractor

SCHEMA='capacity-ledger-python-suite/1'


def inspect_python_suite(text):
    raw=parse(text)
    fields(raw,'schema module source_name planned_unit python functions','$')
    require(raw['schema']==SCHEMA,'$.schema','unsupported_schema')
    model=inspect_python(json.dumps(dict(raw,schema=MODEL_CATALOG),ensure_ascii=True,separators=(',',':')))
    ex=StaticExtractor(raw['python'],raw['source_name'],raw['module'])
    rows=[];counts=Counter();checks=Counter();total_bytes=0
    for candidate in model['candidates']:
        row=dict(candidate)
        if row['status']=='PROJECTABLE':
            row['kind']='MODEL_PROJECTION'
        else:
            fn=ex.functions[row['function']];ex.budget=12000
            try:
                if fn.decorator_list:
                    result=dict(kind='PARAMETERIZED_INPUT',cases=parameterized(ex,fn))
                    result['matched']=all(c['matched'] for c in result['cases'])
                else:result=ex.inspect_static(fn)
                encoded=json.dumps(result,ensure_ascii=True,separators=(',',':'))
                require(len(encoded)<=131072 and total_bytes+len(encoded)<=1048576,ex.path(fn),'suite_report_size')
                total_bytes+=len(encoded)
            except Invalid as exc:
                row.update(kind='UNRESOLVED',static_diagnostic=dict(path=exc.path,code=exc.code))
            else:
                row['model_diagnostic']=row.pop('diagnostic');row.update(status='STATIC_CHECKED',**result)
                checks['cases']+=len(result.get('cases',[]));checks['assertions']+=len(result.get('checks',[]));checks['matched_cases']+=sum(c['matched'] for c in result.get('cases',[]));checks['matched_assertions']+=sum(c['matched'] for c in result.get('checks',[]))
        counts[row['kind']]+=1;rows.append(row)
    return dict(schema=SCHEMA,source_sha256=digest(text),python_sha256=model['python_sha256'],candidates=rows,not_assessed=model['not_assessed'],totals=dict(candidates=len(rows),model_projectable=counts['MODEL_PROJECTION'],parameterized_input=counts['PARAMETERIZED_INPUT'],declaration=counts['DECLARATION'],reservation_input=counts['RESERVATION_INPUT'],needs_review=counts['UNRESOLVED'],static_cases=checks['cases'],static_assertions=checks['assertions'],matched_cases=checks['matched_cases'],matched_assertions=checks['matched_assertions']),source_executed=False,compiled=False,accepted=False,scope='separate_model_projection_and_static_contract_checks; no_execution_or_authority')
