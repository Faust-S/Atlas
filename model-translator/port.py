"""Local stdin/stdout protocol, callable by a trusted host or a human."""
import json
import sys
from compiler import BACKENDS, compile_model, digest, fields, Invalid, LIMIT, parse, require, VERSION


def dispatch(text):
    try:
        r = parse(text)
        fields(r, 'protocol operation source source_sha256 target' if type(r) is dict and 'target' in r else 'protocol operation source source_sha256', '$request')
        require(r['protocol'] == 'model-translator-port/1', '$request.protocol', 'unsupported_protocol')
        require(r['operation'] in ('validate', 'compile'), '$request.operation', 'unsupported_operation')
        require(type(r['source']) is str and digest(r['source']) == r['source_sha256'], '$request.source', 'source_digest_mismatch')
        result = compile_model(r['source'], r.get('target', 'mesa'))
        if r['operation'] == 'validate':
            del result['code']
        return {'status': 'COMPILED' if r['operation'] == 'compile' else 'VALID', 'accepted': False, 'result': result}
    except Invalid as e:
        return {'status': 'REJECTED', 'accepted': False, 'diagnostics': [{'path': e.path, 'code': e.code}]}


def main():
    if sys.argv[1:] == ['capabilities']:
        result = {'protocol': 'model-translator-port/1', 'compiler': VERSION, 'targets': {name: version for name, (version, _) in BACKENDS.items()}, 'operations': ['validate', 'compile'], 'schemas': ['model-translator/1', 'model-translator/2', 'model-translator/3', 'model-translator/4', 'model-translator/5', 'model-translator/6'], 'execution': False, 'max_request_bytes': LIMIT}
    elif not sys.argv[1:] or sys.argv[1:] in (['validate'], ['compile']):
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
        raise SystemExit('Usage: python port.py [capabilities|validate|compile] < input.json')
    print(json.dumps(result, ensure_ascii=True, sort_keys=True, separators=(',', ':')))
    return 2 if result.get('status') == 'REJECTED' else 0


if __name__ == '__main__':
    raise SystemExit(main())
