"""Explicit local file workflow; the agent-facing port remains non-executing."""
import argparse
from copy import deepcopy
import importlib.metadata
from pathlib import Path
from ir import Invalid, LIMIT, fields, parse, require
from python_suite import SCHEMA as SUITE, inspect_python_suite
from python_calendar import SCHEMA as CALENDAR, inspect_python_calendar
from python_workflow import JOB, TRACE, PROFILES, canonical, prepare_python, verify_python_trace
from model_experiment import native_model, run_experiment, replay_experiment
from model_study import run_study, replay_study, read_archive, save_archive

PACKAGE = 'capacity-ledger-python-package/1'


def read_file(path, limit=LIMIT):
    require(path.is_file(), '$.file', 'regular_file_required')
    try:
        with path.open('rb') as stream:
            data = stream.read(limit+1)
        require(len(data)<=limit, '$.file', 'source_size')
        return data.decode('utf-8')
    except (OSError, UnicodeDecodeError) as exc:
        raise Invalid('$.file','unreadable_utf8_file') from exc


def source_args(args):
    return dict(module=args.module,source_name=args.source.name,planned_unit=args.planned_unit,
                python=read_file(args.source,LIMIT//2))


def package(job):
    p=prepare_python(job)
    result=dict(schema=PACKAGE,job=job,manifest=p['manifest'],plan_sha256=p['plan_sha256'])
    require(len(canonical(result).encode('utf-8'))<=LIMIT,'$.package','package_transport_size')
    return result


def load_package(text):
    bundle=parse(text)
    fields(bundle,'schema job manifest plan_sha256','$')
    require(bundle['schema']==PACKAGE,'$.schema','unsupported_schema')
    p=prepare_python(bundle['job'])
    require(bundle['plan_sha256']==p['plan_sha256'] and canonical(bundle['manifest'])==canonical(p['manifest']),
            '$.plan_sha256','plan_digest_mismatch')
    return bundle,p


def collect_frames(model, runtime):
    frames=[]
    for i in range(runtime['steps']+1):
        if i: model.step()
        frames.append(deepcopy([getattr(model,k) if k!='risks' else model.reservation_risks()
                                for k in runtime['frame_fields']]))
    require(not model.running,'$.runtime','model_not_completed')
    return frames


def native_trace(bundle, prepared):
    runtime=prepared['manifest']['runtime']
    model=native_model(prepared['result'],runtime['parameters'],runtime['rng'])
    frames=collect_frames(model,runtime)
    trace=canonical(dict(schema=TRACE,job=bundle['job'],plan_sha256=prepared['plan_sha256'],frames=frames))
    require(len(trace.encode('utf-8'))<=LIMIT,'$.trace','trace_transport_size')
    # Validate structure before returning; a mismatch of original assertions is
    # reported by the separate verify command, not silently treated as success.
    verify_python_trace(trace)
    return trace


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest='command',required=True)
    for name in ('inspect','prepare'):
        cmd=commands.add_parser(name)
        cmd.add_argument('source',type=Path)
        cmd.add_argument('--profile',choices=PROFILES,required=True)
        cmd.add_argument('--module',required=True)
        cmd.add_argument('--planned-unit',required=True)
        cmd.add_argument('--function',action='append' if name=='inspect' else 'store',required=name=='prepare')
    for name in ('code','run','verify'):
        commands.add_parser(name).add_argument('file',type=Path)
    sim=commands.add_parser('simulate',help='run a validated model or interval projection in native Mesa')
    sim.add_argument('source',type=Path)
    sim.add_argument('--parameters',required=True)
    sim.add_argument('--steps',type=int,required=True)
    sim.add_argument('--seed',type=int,required=True)
    replay=commands.add_parser('replay',help='reproduce a saved experiment from the same exact source')
    replay.add_argument('source',type=Path)
    replay.add_argument('report',type=Path)
    study=commands.add_parser('study',help='run a series and save full reports in a new directory')
    for name in ('source','request','directory'):
        study.add_argument(name,type=Path)
    check=commands.add_parser('replay-study',help='reproduce every saved experiment')
    check.add_argument('directory',type=Path)
    args=parser.parse_args(argv)
    try:
        if args.command=='study':
            require(not args.directory.exists() and not args.directory.is_symlink(), '$.archive','study_directory_exists')
            files=run_study(read_file(args.source),read_file(args.request))
            save_archive(args.directory,files)
            value=parse(files['manifest.json'])
        elif args.command=='replay-study':
            value=replay_study(read_archive(args.directory))
            print(canonical(value));return 0 if value['matched'] else 1
        elif args.command=='simulate':
            value=run_experiment(read_file(args.source),parse(args.parameters),args.steps,args.seed)
        elif args.command=='replay':
            value=replay_experiment(read_file(args.source),read_file(args.report))
            print(canonical(value));return 0 if value['matched'] else 1
        elif args.command=='inspect':
            source=source_args(args);fixed=args.profile=='fixed_capacity'
            value=(inspect_python_suite if fixed else inspect_python_calendar)(canonical(dict(source,schema=SUITE if fixed else CALENDAR,functions=args.function or [])))
        elif args.command=='prepare':
            value=package(canonical(dict(source_args(args),schema=JOB,profile=args.profile,function=args.function,target='mesa')))
        elif args.command=='verify':
            value=verify_python_trace(read_file(args.file))
            print(canonical(value));return 0 if value['matched'] else 1
        else:
            bundle,p=load_package(read_file(args.file))
            print(p['result']['code'] if args.command=='code' else native_trace(bundle,p),end='' if args.command=='code' else '\n')
            return 0
        print(canonical(value));return 0
    except Invalid as exc:
        print(canonical(dict(status='REJECTED',accepted=False,diagnostics=[dict(path=exc.path,code=exc.code)])))
        return 2
    except (ImportError, OSError, RuntimeError) as exc:
        print(canonical(dict(status='REJECTED',accepted=False,diagnostics=[dict(path='$.runtime',code='local_runtime_failure',detail=type(exc).__name__)])))
        return 2


if __name__=='__main__':
    raise SystemExit(main())
