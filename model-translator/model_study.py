"""A portable collection of complete native experiment reports.

No storage service, repository access, or model-supplied paths.  The caller
chooses an unused directory and may place it in a private repository.
"""
import re
from pathlib import Path
from ir import LIMIT, Invalid, digest, fields, parse, require
from model_experiment import prepare_experiment, run_experiment, replay_experiment
from python_workflow import canonical

SCHEMA = 'model-translator-study/1'
ARCHIVE = 'model-translator-study-archive/1'
MAX_CASES = 24


def prepare_study(source, request):
    spec = parse(request)
    fields(spec, 'schema cases', '$.study')
    require(spec['schema'] == SCHEMA, '$.study.schema', 'unsupported_schema')
    cases = spec['cases']
    require(type(cases) is list and 1 <= len(cases) <= MAX_CASES, '$.study.cases', 'study_cases')
    seen = set()
    plans = []
    for i, case in enumerate(cases):
        path = '$.study.cases[%d]' % i
        fields(case, 'id parameters steps seed', path)
        key = case['id']
        require(type(key) is str and re.fullmatch('[A-Za-z][A-Za-z0-9_-]{0,63}', key) is not None
                and key not in seen, path+'.id', 'study_case_id')
        seen.add(key)
        plan, _ = prepare_experiment(source, case['parameters'], case['steps'], case['seed'])
        plans.append(plan)
    return cases, plans


def _name(index):
    return 'case-%03d.json' % (index+1)


def _entry(name, text):
    return dict(name=name, bytes=len(text.encode('utf-8')), sha256=digest(text))


def run_study(source, request):
    cases, plans = prepare_study(source, request)
    files = {'source.json':source, 'study.json':request}
    entries = []
    for i, (case, plan) in enumerate(zip(cases, plans)):
        result = run_experiment(source, case['parameters'], case['steps'], case['seed'])
        require(canonical(result['plan']) == canonical(plan), '$.study', 'study_plan_mismatch')
        name = _name(i)
        files[name] = canonical(result)
        entries.append(dict(id=case['id'], file=_entry(name,files[name]),
                            plan_sha256=result['plan_sha256'], report_sha256=result['report_sha256']))
    manifest = dict(schema=ARCHIVE, source=_entry('source.json',source),
                    request=_entry('study.json',request), cases=entries, accepted=False,
                    execution_attested=False)
    manifest['archive_sha256'] = digest(canonical(manifest))
    files['manifest.json'] = canonical(manifest)
    return files


def replay_study(files):
    require(type(files) is dict and all(k in files for k in ('source.json','study.json','manifest.json')),
            '$.archive', 'study_files')
    source, request = files['source.json'], files['study.json']
    cases, plans = prepare_study(source, request)
    expected = {'source.json','study.json','manifest.json'} | {_name(i) for i in range(len(cases))}
    require(set(files) == expected, '$.archive', 'study_files')
    manifest = parse(files['manifest.json'])
    fields(manifest,'schema source request cases accepted execution_attested archive_sha256','$.manifest')
    require(manifest['schema'] == ARCHIVE and manifest['accepted'] is False
            and manifest['execution_attested'] is False, '$.manifest','study_manifest')
    require(manifest['archive_sha256'] == digest(canonical({k:v for k,v in manifest.items()
            if k!='archive_sha256'})), '$.manifest','study_manifest_digest')
    require(canonical(manifest['source']) == canonical(_entry('source.json',source))
            and canonical(manifest['request']) == canonical(_entry('study.json',request)),
            '$.manifest','study_input_digest')
    rows = manifest['cases']
    require(type(rows) is list and len(rows)==len(cases), '$.manifest.cases','study_files')
    # Check the entire collection before executing anything.
    for i,(case,plan,row) in enumerate(zip(cases,plans,rows)):
        fields(row,'id file plan_sha256 report_sha256','$.manifest.cases')
        name = _name(i)
        report = parse(files[name])
        require(type(report) is dict and row['id']==case['id']
                and canonical(row['file'])==canonical(_entry(name,files[name]))
                and row['plan_sha256']==digest(canonical(plan))==report.get('plan_sha256')
                and canonical(report.get('plan'))==canonical(plan)
                and row['report_sha256']==report.get('report_sha256')
                ==digest(canonical({k:v for k,v in report.items() if k!='report_sha256'})),
                '$.manifest.cases','study_case_digest')
    results = []
    for i,case in enumerate(cases):
        checked = replay_experiment(source,files[_name(i)])
        results.append(dict(id=case['id'],**checked))
    return dict(matched=all(row['matched'] for row in results), archive_sha256=manifest['archive_sha256'],
                cases=results, accepted=False, execution_attested=False)


def _read(path):
    require(path.is_file() and not path.is_symlink(), '$.archive', 'study_regular_file')
    with path.open('rb') as stream:
        data = stream.read(LIMIT+1)
    require(len(data)<=LIMIT, '$.archive','source_size')
    try:
        return data.decode('utf-8')
    except UnicodeDecodeError as exc:
        raise Invalid('$.archive','unreadable_utf8_file') from exc


def read_archive(directory):
    directory = Path(directory)
    require(directory.is_dir() and not directory.is_symlink(), '$.archive','study_directory')
    names = set()
    for p in directory.iterdir():
        require(len(names)<MAX_CASES+3, '$.archive','study_files')
        require(p.name in ('source.json','study.json','manifest.json')
                or re.fullmatch('case-[0-9]{3}\\.json',p.name) is not None,
                '$.archive','study_files')
        names.add(p.name)
    return {name:_read(directory/name) for name in names}


def save_archive(directory, files):
    directory = Path(directory)
    # Caller chooses an unused path. Do not overwrite a previous study.
    require(not directory.exists() and not directory.is_symlink(), '$.archive','study_directory_exists')
    directory.mkdir()
    created = []
    try:
        # Manifest written last; a failed save never looks complete.
        for name in [k for k in files if k!='manifest.json']+['manifest.json']:
            with (directory/name).open('xb') as stream:
                created.append(directory/name)
                stream.write(files[name].encode('utf-8'))
    except BaseException:
        for path in reversed(created):
            path.unlink()
        directory.rmdir()
        raise
