"""Bounded independent producer for the existing Atlas portfolio profile.
Synthetic interoperability fixture. No Atlas SDK, runtime, schema library or trust claims.
"""
import argparse
import hashlib
import json
import uuid
import zipfile
from datetime import date, timedelta
from pathlib import Path

PROFILE = 'iwxa.atlas.portfolio'
VERSION = '1.0.0'
NOW = '2026-12-07T00:00:00Z'
OBJECTS = 'content/objects.ndjson'
WORKSPACES = 'content/workspaces.ndjson'
SCHEMA = f'schemas/{PROFILE}@{VERSION}.json'
MANIFEST = 'manifest.json'
COUNTS = dict(workspaces=1, objects=1, events=0, relations=0, assets=0, schemas=1)
MODES = ['valid', 'wrong-profile', 'wrong-unit', 'cycle', 'unknown-root', 'tampered']


def encoded(value, *, canonical=False):
    # Restricted fixture domain: ASCII member names, strings, integers,
    # booleans, null, lists and objects. Not a generic JCS implementation.
    return json.dumps(value, ensure_ascii=False, sort_keys=canonical,
                      separators=(',', ':'), allow_nan=False).encode('utf-8')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def sid(key):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, 'https://example.invalid/maintenance-pilot/' + key))


def build_plan(raw):
    inputs = json.loads(raw)
    expected = {'project_key', 'start_date', 'daily_hours', 'inspection_hours',
                'delivery_days', 'dismantling_hours', 'installation_hours', 'test_hours'}
    if set(inputs) != expected or inputs['project_key'] != 'maintenance-001':
        raise ValueError('unsupported input profile')
    start = date.fromisoformat(inputs['start_date'])
    if start.isoformat() != inputs['start_date']:
        raise ValueError('invalid start date')
    for k in expected - {'project_key', 'start_date'}:
        if type(inputs[k]) is not int or not 1 <= inputs[k] <= 365:
            raise ValueError('invalid input: ' + k)
    daily = inputs['daily_hours']
    days = lambda hours: (hours + daily - 1) // daily
    specs = [('inspect', 'Inspect and isolate', days(inputs['inspection_hours']), []),
             ('deliver', 'Deliver spare parts', inputs['delivery_days'], []),
             ('dismantle', 'Dismantle equipment', days(inputs['dismantling_hours']), ['inspect']),
             ('install', 'Install spare parts', days(inputs['installation_hours']), ['dismantle', 'deliver']),
             ('test', 'Commission and test', days(inputs['test_hours']), ['install'])]
    source_id = sid('input')
    source_hash = digest(raw)
    source = {'id': source_id, 'kind': 'other', 'locator': 'urn:sha256:' + source_hash,
              'status': 'never', 'observedAt': None, 'summary': None, 'error': None}
    works, links, finish = [], [], {}
    for key, title, duration, predecessors in specs:
        works.append(dict(id=sid(key), title=title, state='todo', priority='normal',
                          estimateDays=duration, durationUnit='elapsed_days', sourceId=source_id))
        links.extend({'from': sid(p), 'to': sid(key)} for p in predecessors)
        finish[key] = max((finish[p] for p in predecessors), default=0) + duration
    total = max(finish.values())
    project = dict(id=sid('project'), name='Heat exchanger maintenance', type='engineering',
                   status='planned', goal='Prepare an indicative maintenance plan',
                   description='External calculation v1; input SHA-256: ' + source_hash,
                   startDate=start.isoformat(), dueDate=None, stages=[], items=works,
                   dependencies=links, sources=[source], risks=[], decisions=[], createdAt=NOW)
    snapshot = dict(schema='atlas.project/1', revision=1, projects=[project])
    return snapshot, dict(durationDays=total, estimatedFinish=(start + timedelta(days=total)).isoformat(),
                          inputSha256=source_hash, workIds=[w['id'] for w in works],
                          durations=[w['estimateDays'] for w in works])


def package(snapshot, mode='valid'):
    schema = {'$schema': 'https://json-schema.org/draft/2020-12/schema', 'type': 'object',
              'required': ['snapshot'], 'additionalProperties': False,
              'properties': {'snapshot': {'type': 'object', 'required': ['schema', 'revision', 'projects'],
                                           'properties': {'schema': {'const': 'atlas.project/1'},
                                                          'revision': {'type': 'integer', 'minimum': 0},
                                                          'projects': {'type': 'array'}},
                                           'additionalProperties': True}}}
    data = {'snapshot': snapshot}
    wid = 'iwxa:example:maintenance-001'
    obj = dict(object_id='portfolio', workspace_id=wid, schema_id=PROFILE, schema_version=VERSION,
               created_by_service='example.independent-planner', updated_by_service='example.independent-planner',
               created_at=NOW, updated_at=NOW, revision=max(1, snapshot['revision']), data=data, extensions={})
    ws = dict(workspace_id=wid, profile=PROFILE, capabilities=['portfolio'], read_only=False,
              created_at=NOW, updated_at=NOW)
    schema_row = dict(schema_id=PROFILE, schema_version=VERSION, preserve_unknown=False,
                      canonical_sha256=digest(encoded(schema, canonical=True)), json_schema=schema, embedded={})
    if mode == 'wrong-profile':
        obj['schema_id'] = 'example.unsupported'
    if mode == 'wrong-unit':
        snapshot['projects'][0]['items'][0]['durationUnit'] = 'hours'
    if mode == 'cycle':
        snapshot['projects'][0]['dependencies'].append({'from': sid('test'), 'to': sid('inspect')})
    if mode == 'unknown-root':
        snapshot['unknownCriticalData'] = True
    payload = {OBJECTS: encoded(obj) + b'\n', WORKSPACES: encoded(ws) + b'\n', SCHEMA: encoded(schema_row) + b'\n'}
    files = [dict(path=p, size=len(payload[p]), sha256=digest(payload[p])) for p in sorted(payload)]
    manifest = dict(format='iwxa.package', format_version='1.0', encryption='none', created_at=NOW,
                    workspaces=[wid], workspace_states=[dict(workspace_id=wid, updated_at=NOW)],
                    options=dict(include_history=False, include_assets=False, include_relations=False, include_schemas=True),
                    counts=COUNTS, files=files,
                    package_digest=digest(''.join(f"{f['path']}\t{f['sha256']}\n" for f in files).encode()),
                    semantic_digest=digest(encoded(data, canonical=True)))
    if mode == 'tampered':
        payload[OBJECTS] = payload[OBJECTS].replace(b'Inspect', b'Changed', 1)
    return {MANIFEST: encoded(manifest) + b'\n', **payload}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('input', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--mode', choices=MODES, default='valid')
    args = parser.parse_args()
    snapshot, report = build_plan(args.input.read_bytes())
    files = package(snapshot, args.mode)
    with zipfile.ZipFile(args.output, 'x', compression=zipfile.ZIP_STORED) as z:
        for path, content in files.items():
            z.writestr(path, content)
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    main()
