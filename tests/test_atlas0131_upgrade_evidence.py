"""Source-only checks of the upgrade witness, not a simulated Windows PASS."""
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile
from unittest.mock import patch

source = Path(__file__).resolve().parents[1] / 'desktop/tests/installed-atlas0131-upgrade.py'
spec = importlib.util.spec_from_file_location('atlas_upgrade_witness', source)
u = importlib.util.module_from_spec(spec)
spec.loader.exec_module(u)


class UpgradeEvidence(unittest.TestCase):
    def bundle(self, version='0.13.1', extra=False, wrong_hash=False):
        name = 'IWXA-Atlas-' + version + '-Setup.exe'
        exe = b'MZtest-artifact-witness-only'
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w') as z:
            z.writestr(name, exe)
            z.writestr(name + '.sha256', ('0' * 64 if wrong_hash else u.sha(exe)) + ' *' + name + '\r\n')
            if extra:
                z.writestr('other.exe', exe)
        return data.getvalue(), exe

    def test_archive_identity_and_checksum(self):
        blob, exe = self.bundle()
        self.assertEqual(u.verify_bundle(blob, '0.13.1', u.sha(blob)), ('IWXA-Atlas-0.13.1-Setup.exe', exe))
        for version, digest, exe_hash in [('0.13.0', u.sha(blob), None), ('0.13.1', '0' * 64, None), ('0.13.1', u.sha(blob), '0' * 64)]:
            with self.assertRaises(AssertionError):
                u.verify_bundle(blob, version, digest, exe_hash)

    def test_audit_local_candidate_checks_exact_bytes_before_copying(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            source_dir = root / u.LOCAL_AUDIT_DIRECTORY
            source_dir.mkdir()
            run = root / 'job'
            run.mkdir()
            original = source_dir / u.LOCAL_AUDIT_INSTALLER
            raw = b'MZtest-audit-candidate'
            original.write_bytes(raw)
            sidecar = original.with_suffix(original.suffix + '.sha256')
            sidecar.write_text('0' * 64 + ' *' + original.name, encoding='utf-8')
            with self.assertRaises(AssertionError):
                u.copy_local_audit_candidate(root, run)
            self.assertEqual(list(run.iterdir()), [])
            sidecar.write_text(u.sha(raw) + ' *' + original.name, encoding='utf-8')
            installer = u.copy_local_audit_candidate(root, run)
            self.assertEqual(installer.read_bytes(), raw)
            self.assertEqual(installer.parent, run)
            with self.assertRaises(FileExistsError):
                u.copy_local_audit_candidate(root, run)

    def test_full_audit_cannot_skip_weekly_fixture_before_downloading_an_installer(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            a = root / 'Портфель до обновления.iwxa'
            b = root / 'Недельный план.iwxa'
            a.write_bytes(b'first fixture')
            env = {'ATLAS06_VISUAL_IWXA': str(a)}
            for invalid in ('', '  ', str(a)):
                with self.assertRaises(AssertionError):
                    u.audit_upgrade_fixtures({**env, 'ATLAS0131_WEEKLY_UPGRADE_IWXA': invalid})
            with self.assertRaises(FileNotFoundError):
                u.audit_upgrade_fixtures({**env, 'ATLAS0131_WEEKLY_UPGRADE_IWXA': str(b)})
            b.touch()
            both = {**env, 'ATLAS0131_WEEKLY_UPGRADE_IWXA': str(b)}
            with self.assertRaises(AssertionError):
                u.audit_upgrade_fixtures(both)
            with patch.dict(u.os.environ, both, clear=True), patch.object(u, 'download') as download:
                with self.assertRaises(AssertionError):
                    u.qualify(root, 'source', 'request', 1, local_runner_temp=root)
                download.assert_not_called()
            b.write_bytes(b'weekly fixture')
            self.assertEqual(u.audit_upgrade_fixtures(both), (a, b))

    def test_standalone_checks_baseline_before_overwriting_any_file(self):
        blob, exe = self.bundle(version='0.13.0')
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = root / 'original.zip'
            target = root / 'result'
            target.mkdir()
            archive.write_bytes(blob)
            with self.assertRaises(AssertionError):
                u.copy_pinned_baseline(archive, target)
            self.assertEqual(list(target.iterdir()), [])
            with patch.object(u, 'OLD_ZIP', u.sha(blob)), patch.object(u, 'OLD_EXE', u.sha(exe)):
                self.assertEqual(u.copy_pinned_baseline(archive, target).read_bytes(), exe)
                with self.assertRaises(FileExistsError):
                    u.copy_pinned_baseline(archive, target)

    def test_standalone_requires_exact_clean_checkout_and_unused_profile(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            def git(*args):
                return subprocess.run(['git', '-C', str(root), *args], check=True,
                                      text=True, capture_output=True).stdout.strip()
            git('init')
            (root / 'tracked').write_text('exact source', encoding='utf-8')
            git('add', 'tracked')
            git('-c', 'user.name=Example', '-c', 'user.email=example@example.com', 'commit', '-m', 'fixture')
            head = git('rev-parse', 'HEAD')
            (root / 'untracked-build-output').touch()
            u.require_clean_checkout(root, head)
            with self.assertRaises(ValueError):
                u.require_clean_checkout(root, 'a' * 40)
            (root / 'tracked').write_text('modified', encoding='utf-8')
            with self.assertRaises(ValueError):
                u.require_clean_checkout(root, head)
            u.require_disposable_profile(root)
            profile = root / 'ru.iwxa.atlas'
            profile.mkdir()
            keep = profile / 'existing'
            keep.write_text('keep', encoding='utf-8')
            with self.assertRaises(ValueError):
                u.require_disposable_profile(root)
            self.assertEqual(keep.read_text(encoding='utf-8'), 'keep')

    def test_native_picker_identity_ignores_other_process_hidden_and_non_dialog_windows(self):
        from types import SimpleNamespace
        # hwnd -> (visible, class, title, pid)
        rows = {1:(True, '#32770', 'picker', 20), 2:(False, '#32770', 'picker', 10),
                3:(True, 'Other', 'picker', 10), 4:(True, '#32770', 'other', 10),
                5:(True, '#32770', 'picker', 10)}
        gui = SimpleNamespace(EnumWindows=lambda f, ctx: [f(h,ctx) for h in rows],
                              IsWindowVisible=lambda h: rows[h][0],
                              GetClassName=lambda h: rows[h][1],
                              GetWindowText=lambda h: rows[h][2])
        procs = SimpleNamespace(GetWindowThreadProcessId=lambda h: (100,rows[h][3]))
        self.assertEqual(u.owned_visible_picker('picker',10,gui,procs),5)
        self.assertIsNone(u.owned_visible_picker('picker',30,gui,procs))
        rows[6] = rows[5]
        with self.assertRaises(AssertionError):
            u.owned_visible_picker('picker',10,gui,procs)

    def test_extra_files_and_forged_sidecar_refused(self):
        for opts in [{'extra': True}, {'wrong_hash': True}]:
            blob, _ = self.bundle(**opts)
            with self.assertRaises(AssertionError):
                u.verify_bundle(blob, '0.13.1', u.sha(blob))

    def test_artifact_origin_and_uniqueness(self):
        source, request, run = 'a' * 40, 'b' * 40, 123
        name = 'Atlas-0.13.1-qualified-development-' + source
        a = {'id': 456, 'name': name, 'expired': False, 'digest': 'sha256:' + 'c' * 64,
             'workflow_run': {'id': run, 'head_sha': request, 'head_branch': 'ci/once/atlas-unified-qualification/' + source}}
        self.assertEqual(u.artifact_for([a], name, run, request, source), a)
        for rows in [[], [a, a], [{**a, 'expired': True}], [{**a, 'name': 'other'}], [{**a, 'workflow_run': {**a['workflow_run'], 'head_sha': 'd' * 40}}]]:
            with self.assertRaises(AssertionError):
                u.artifact_for(rows, name, run, request, source)

    def test_original_location_receipt_and_strict_product_receipts(self):
        paths = {k: 'C:\\Atlas\\' + k for k in ('programRoot', 'dataRoot', 'softwareRoot', 'modelsRoot', 'cacheRoot')}
        receipt = {'status': 'LOCATIONS_VERIFIED', 'startWithWindows': False, **paths}
        self.assertEqual(u.verify_receipt(receipt, '--locations-file', 'LOCATIONS_VERIFIED'), receipt)
        invalid = [{**receipt, 'status': 'ERROR'}, {**receipt, 'dataRoot': 'relative'},
                   {**receipt, 'startWithWindows': 0}, {**receipt, 'product': 'other'},
                   {k: v for k, v in receipt.items() if k != 'programRoot'}]
        for item in invalid:
            with self.assertRaises(AssertionError):
                u.verify_receipt(item, '--locations-file', 'LOCATIONS_VERIFIED')
        valid = {'status': 'OWNED_FILES_VERIFIED', 'product': u.PRODUCT, 'version': '0.13.0'}
        self.assertEqual(u.verify_receipt(valid, '--verify-installed-file', 'OWNED_FILES_VERIFIED'), valid)
        for item in [{**valid, 'product': 'other'}, {k: v for k, v in valid.items() if k != 'product'}]:
            with self.assertRaises(AssertionError):
                u.verify_receipt(item, '--verify-installed-file', 'OWNED_FILES_VERIFIED')

    def test_stable_edit_witness_requires_exact_table_search_and_editor(self):
        route = source.read_text(encoding='utf-8')
        for witness in (
            "weekly_project['name']+' — Таблица'",
            "d.wait_text('Работы проекта',35)",
            "search.get_value()==work['title']",
            "native.click_named_after_scroll('Открыть работу '+work['title'],'Button')",
            "d.window_title_contains('Форма: Работа: '+work['title'],25)",
            "ATLAS0131_WEEKLY_ROLLBACK_STABLE_WORK_TABLE_PASS",
            "field.get_value()==work['assignee']",
            "field.get_value()=='Legacy supply team'",
            "d.window_title_contains('Не сохранено',25)",
            "keyboard.send_keys('^{ENTER}')",
            "keyboard.send_keys('^s')",
            "ATLAS0131_WEEKLY_ROLLBACK_STABLE_DRAFT_PASS",
            "ATLAS0131_WEEKLY_ROLLBACK_STABLE_NATIVE_COMMIT_PASS",
            "ATLAS0131_STABLE_EDIT_DIAGNOSTIC_VISIBLE",
            "ATLAS0131_WEEKLY_ROLLBACK_STABLE_EDIT_PRESERVED_PASS",
            "ATLAS0131_WEEKLY_REUPGRADE_PRESERVED_ALL_FIELDS_PASS",
        ):
            self.assertIn(witness, route)

    def test_store_detects_mutation_and_preserves_project_identity(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'blocks').mkdir()
            projects = [{'id': 'one', 'items': [{'id': 'w'}]}, {'id': 'two', 'changes': [{'id': 'c'}]}]
            expected = {'projects': projects, 'resources': [{'id': 'r'}], 'portfolioLinks': [{'from': 'one', 'to': 'two'}]}
            head = {'projects': [], 'root': {k: expected[k] for k in ('resources', 'portfolioLinks')}, 'generation': 'saved'}
            for project in projects:
                block = json.dumps(project).encode()
                digest = u.sha(block)
                (root / 'blocks' / (digest + '.json')).write_bytes(block)
                head['projects'].append({'id': project['id'], 'sha256': digest})
            data = json.dumps(head).encode()
            (root / 'head.json').write_bytes(data)
            self.assertEqual(u.verify_store(root, head, expected), u.sha(data))
            bad = root / 'blocks' / (head['projects'][0]['sha256'] + '.json')
            bad.write_bytes(b'{}')
            with self.assertRaises(AssertionError):
                u.verify_store(root, head, expected)


if __name__ == '__main__':
    unittest.main()
