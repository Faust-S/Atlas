"""Portable native study and replay using the original execution path."""
import copy
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from compiler import Invalid, digest
from model_study import SCHEMA, prepare_study, run_study, replay_study, read_archive, save_archive
from python_workflow import canonical
from workflow_cli import main
from test_model_experiment import load_case, require_native


def request():
    return canonical(dict(schema=SCHEMA,cases=[
        dict(id='baseline',parameters={'delta':3},steps=3,seed=17),
        dict(id='slower',parameters={'delta':1},steps=5,seed=17),
        dict(id='repeat',parameters={'delta':3},steps=3,seed=17)]))


class StudyTests(unittest.TestCase):
    def test_prevalidate_every_case(self):
        source,_,_=load_case('counter')
        cases,plans=prepare_study(source,request())
        self.assertEqual(len(cases),3)
        self.assertEqual(plans[0],plans[2])
        for bad in ('baseline','../outside'):
            q=json.loads(request());q['cases'][-1]['id']=bad
            with patch('model_study.run_experiment',side_effect=AssertionError('unexpected execution')):
                with self.assertRaises(Invalid):run_study(source,canonical(q))
        q=json.loads(request());q['cases'][-1]['parameters']={}
        with patch('model_study.run_experiment',side_effect=AssertionError('unexpected execution')):
            with self.assertRaises(Invalid):run_study(source,canonical(q))

    def test_native_full_collection(self):
        require_native(self)
        source,_,_=load_case('counter')
        files=run_study(source,request())
        self.assertEqual(len(files),6)
        self.assertEqual(files['source.json'],source)
        self.assertEqual(files['case-001.json'],files['case-003.json'])
        self.assertNotEqual(files['case-001.json'],files['case-002.json'])
        self.assertEqual(files,run_study(source,request()))
        checked=replay_study(files)
        self.assertTrue(checked['matched'])
        self.assertEqual(len(checked['cases']),3)
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'study'
            save_archive(path,files)
            self.assertEqual(read_archive(path),files)
            with self.assertRaises(Invalid):save_archive(path,files)
            (path/'other.json').write_text('{}')
            with self.assertRaises(Invalid):read_archive(path)

    def test_native_tamper_and_swap(self):
        require_native(self)
        source,_,_=load_case('counter')
        files=run_study(source,request())
        for key in ('source.json','study.json','case-001.json','manifest.json'):
            damaged=dict(files); damaged[key]+=' '
            # Manifest whitespace alone has no semantic significance.
            if key=='manifest.json':
                self.assertTrue(replay_study(damaged)['matched'])
            else:
                with self.assertRaises(Invalid):replay_study(damaged)
        damaged=dict(files)
        damaged['case-001.json']=files['case-002.json']
        m=json.loads(damaged['manifest.json'])
        r=json.loads(damaged['case-001.json'])
        m['cases'][0].update(file=dict(name='case-001.json',bytes=len(damaged['case-001.json'].encode()),
                                      sha256=digest(damaged['case-001.json'])),
                             plan_sha256=r['plan_sha256'],report_sha256=r['report_sha256'])
        m['archive_sha256']=digest(canonical({k:v for k,v in m.items() if k!='archive_sha256'}))
        damaged['manifest.json']=canonical(m)
        with patch('model_study.replay_experiment',side_effect=AssertionError('unexpected execution')):
            with self.assertRaises(Invalid):replay_study(damaged)

    def test_native_cli(self):
        require_native(self)
        def cli(*args):
            out=io.StringIO()
            with redirect_stdout(out):rc=main(list(map(str,args)))
            return rc,json.loads(out.getvalue())
        source,_,_=load_case('counter')
        with tempfile.TemporaryDirectory() as d:
            d=Path(d);s=d/'s.json';q=d/'q.json';a=d/'archive'
            s.write_text(source,encoding='utf-8');q.write_text(request(),encoding='utf-8')
            rc,result=cli('study',s,q,a)
            self.assertEqual(rc,0)
            self.assertEqual(result,json.loads(read_archive(a)['manifest.json']))
            rc,checked=cli('replay-study',a)
            self.assertEqual(rc,0);self.assertTrue(checked['matched'])
            self.assertEqual(cli('study',s,q,a)[0],2)
