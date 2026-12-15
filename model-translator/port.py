"""Local stdin/stdout protocol, callable by a trusted host or a human."""
import json
import sys
from python_projection import extract_python, SCHEMA as PYTHON_SCHEMA
from python_catalog import inspect_python, SCHEMA as CATALOG_SCHEMA
from python_inputs import check_python_inputs, SCHEMA as INPUT_CHECK_SCHEMA
from python_suite import inspect_python_suite, SCHEMA as SUITE_SCHEMA
from python_calendar import inspect_python_calendar, SCHEMA as CALENDAR_SOURCE_SCHEMA
from python_workflow import prepare_python, verify_python_trace, JOB, TRACE
from agent_trajectory import prepare_agent_trajectory, verify_agent_trajectory, PROPOSAL, READBACK
from interval_projection import project_intervals, SCHEMA
from compiler import BACKENDS, compile_model, digest, fields, Invalid, LIMIT, parse, require, VERSION


def dispatch(text):
    try:
        r = parse(text)
        fields(r, 'protocol operation source source_sha256 target' if type(r) is dict and 'target' in r else 'protocol operation source source_sha256', '$request')
        require(r['protocol'] == 'model-translator-port/1', '$request.protocol', 'unsupported_protocol')
        require(r['operation'] in ('validate', 'compile', 'compile_intervals', 'compile_python', 'inspect_python', 'check_python_inputs', 'inspect_python_suite', 'inspect_python_calendar', 'prepare_python', 'verify_python_trace', 'prepare_agent_trajectory', 'verify_agent_trajectory'), '$request.operation', 'unsupported_operation')
        require(type(r['source']) is str and digest(r['source']) == r['source_sha256'], '$request.source', 'source_digest_mismatch')
        if r['operation'] in ('prepare_agent_trajectory', 'verify_agent_trajectory'):
            require('target' not in r, '$request.target', 'workflow_target_in_job')
            if r['operation'] == 'prepare_agent_trajectory':
                return {'status': 'PREPARED', 'accepted': False, 'prepared': prepare_agent_trajectory(r['source'])}
            return {'status': 'CHECKED', 'accepted': False, 'verification': verify_agent_trajectory(r['source'])}
        if r['operation'] in ('prepare_python', 'verify_python_trace'):
            require('target' not in r, '$request.target', 'workflow_target_in_job')
            if r['operation'] == 'prepare_python':
                return {'status': 'PREPARED', 'accepted': False, 'prepared': prepare_python(r['source'])}
            return {'status': 'CHECKED', 'accepted': False, 'verification': verify_python_trace(r['source'])}
        if r['operation'] == 'inspect_python_calendar':
            require('target' not in r, '$request.target', 'inspection_target_not_applicable')
            return {'status': 'INSPECTED', 'accepted': False, 'calendar_source': inspect_python_calendar(r['source'])}
        if r['operation'] == 'inspect_python_suite':
            require('target' not in r, '$request.target', 'inspection_target_not_applicable')
            return {'status': 'INSPECTED', 'accepted': False, 'suite': inspect_python_suite(r['source'])}
        if r['operation'] == 'check_python_inputs':
            require('target' not in r, '$request.target', 'input_check_target_not_applicable')
            return {'status': 'CHECKED', 'accepted': False, 'report': check_python_inputs(r['source'])}
        if r['operation'] == 'inspect_python':
            require('target' not in r, '$request.target', 'inspection_target_not_applicable')
            return {'status': 'INSPECTED', 'accepted': False, 'catalog': inspect_python(r['source'])}
        if r['operation'] == 'compile_python':
            extraction = extract_python(r['source'])
            compiled = compile_model(extraction['projection']['model_source'], r.get('target', 'mesa'))
            return {'status': 'COMPILED', 'accepted': False, 'extraction': extraction, 'result': compiled}
        if r['operation'] == 'compile_intervals':
            projection = project_intervals(r['source'])
            compiled = compile_model(projection['model_source'], r.get('target', 'mesa'))
            return {'status': 'COMPILED', 'accepted': False, 'projection': projection, 'result': compiled}
        result = compile_model(r['source'], r.get('target', 'mesa'))
        if r['operation'] == 'validate':
            del result['code']
        return {'status': 'COMPILED' if r['operation'] == 'compile' else 'VALID', 'accepted': False, 'result': result}
    except Invalid as e:
        return {'status': 'REJECTED', 'accepted': False, 'diagnostics': [{'path': e.path, 'code': e.code}]}


def main():
    if sys.argv[1:] == ['capabilities']:
        result = {'protocol': 'model-translator-port/1', 'compiler': VERSION, 'targets': {name: version for name, (version, _) in BACKENDS.items()}, 'operations': ['validate', 'compile', 'compile_intervals', 'compile_python', 'inspect_python', 'check_python_inputs', 'inspect_python_suite', 'inspect_python_calendar', 'prepare_python', 'verify_python_trace', 'prepare_agent_trajectory', 'verify_agent_trajectory'], 'source_schemas': [PYTHON_SCHEMA, CATALOG_SCHEMA, INPUT_CHECK_SCHEMA, SUITE_SCHEMA, CALENDAR_SOURCE_SCHEMA, JOB, TRACE, PROPOSAL, READBACK], 'projection_schemas': [SCHEMA, 'interval-requests/2', 'interval-requests/3'], 'schemas': ['model-translator/1', 'model-translator/2', 'model-translator/3', 'model-translator/4', 'model-translator/5', 'model-translator/6', 'model-translator/7', 'model-translator/8'], 'execution': False, 'max_request_bytes': LIMIT}
    elif not sys.argv[1:] or sys.argv[1:] in (['validate'], ['compile'], ['compile_intervals'], ['compile_python'], ['inspect_python'], ['check_python_inputs'], ['inspect_python_suite'], ['inspect_python_calendar'], ['prepare_python'], ['verify_python_trace'], ['prepare_agent_trajectory'], ['verify_agent_trajectory']):
        raw = sys.stdin.buffer.read(LIMIT+1)
        try:
            text = raw.decode('utf-8')
            if sys.argv[1:]:
                result = dispatch(json.dumps(dict(protocol='model-translator-port/1', operation=sys.argv[1], source=text, source_sha256=digest(text)), ensure_ascii=False))
            else:
                result = dispatch(text)
        except UnicodeDecodeError:
            result = {'status': 'REJECTED', 'accepted': False, 'diagnostics': [{'path': '$request', 'code': 'invalid_utf8'}]}
    else:
        raise SystemExit('Usage: python port.py [capabilities|validate|compile|compile_intervals|compile_python|inspect_python|check_python_inputs|inspect_python_suite|inspect_python_calendar|prepare_python|verify_python_trace|prepare_agent_trajectory|verify_agent_trajectory] < input.json')
    print(json.dumps(result, ensure_ascii=True, sort_keys=True, separators=(',', ':')))
    return 2 if result.get('status') == 'REJECTED' else 0


if __name__ == '__main__':
    raise SystemExit(main())
