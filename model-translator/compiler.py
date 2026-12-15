"""Bounded deterministic compiler with explicit target selection."""
import ast
from ir import digest, fields, Invalid, LIMIT, load_ir, parse, require
import mesa_backend

VERSION = '0.7.13'
MESA = mesa_backend.MESA
BACKENDS = {'mesa': (MESA, mesa_backend.render)}


def compile_model(text, target='mesa'):
    require(type(target) is str and target in BACKENDS, '$request.target', 'unsupported_target')
    model = load_ir(text)
    source_sha = digest(text)
    version, render = BACKENDS[target]
    code, mappings, semantics = render(model, source_sha, VERSION)
    ast.parse(code)
    return {'compiler': VERSION, 'target': target, 'target_version': version, 'source_sha256': source_sha, 'ir_sha256': model.fingerprint(), 'code_sha256': digest(code), 'code': code, 'source_map': mappings, 'semantics': semantics}
