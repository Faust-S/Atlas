"""Exact 0.13.0 -> 0.13.1 upgrade/rollback on a disposable Windows runner.
No new Store, data injection, browser automation or rebuild of the old package.
"""
import copy
import hashlib
import importlib.util
import io
import json
import ntpath
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import zipfile

REPO = 'Faust-S/Atlas'
OLD_SOURCE = '6a8526b407416539646b32f9e253c7f0afee0d29'
OLD_REQUEST = 'e1319eae2bf1fd21190ccdf5cc6cab077688c2e2'
OLD_RUN = 46716434076
OLD_ARTIFACT = 15526982950
OLD_ZIP = '7d251d3e68abfa91efafb0e35ff2eb469488810d9fec193213b6f305d2b8da6e'
OLD_EXE = '4091a1fd0f27340c172f0b3f459f11fbaef998edcaa4df5e89790d4c328c5efb'
PRODUCT = 'iwxa.atlas'
LOCAL_AUDIT_INSTALLER = 'IWXA-Atlas-0.13.1-Setup.exe'
LOCAL_AUDIT_DIRECTORY = 'atlas-private-upgrade-candidate'
# This is the independently qualified native package of the prior run,
# not a rebuilt installer or an unqualified candidate.
QUALIFIED = {'source': '11f92ca6ce7ff13b9e96077f15bcca90efd9bd35',
             'request': '0b91b0710c97627328e7326df92bc31bb1b3d7c9',
             'run': 47546856873, 'artifact': 15943844514,
             'zip': '066811bf0ce47de2d99e109e34e0654f6822fbd4fcb544e88b7d2a2b2b46f961',
             'exe': 'b416eabecc23cdc73de1c974794e3998081fc4ab1c73e2c0c7b671c44b1c1203'}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def artifact_for(artifacts, name, run, request, source):
    matches = [a for a in artifacts if a['name'] == name]
    assert len(matches) == 1, 'Expected one exact installer artifact'
    a = matches[0]
    origin = a['workflow_run']
    assert a['expired'] is False and type(a['id']) is int and a['id'] > 0
    assert origin['id'] == run and origin['head_sha'] == request
    assert origin['head_branch'] == 'ci/once/atlas-unified-qualification/' + source
    assert re.fullmatch(r'sha256:[0-9a-f]{64}', a['digest'])
    return a


def verify_bundle(data, version, archive_sha, expected_exe=None):
    assert sha(data) == archive_sha, 'Installer archive digest mismatch'
    name = 'IWXA-Atlas-' + version + '-Setup.exe'
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert len(z.namelist()) == 2 and set(z.namelist()) == {name, name + '.sha256'}
        assert z.testzip() is None
        exe = z.read(name)
        actual = sha(exe)
        assert exe[:2] == b'MZ' and actual + ' *' + name == z.read(name + '.sha256').decode('utf-8').strip()
        if expected_exe is not None:
            assert actual == expected_exe, 'Installer executable digest mismatch'
        return name, exe


def copy_local_audit_candidate(runner_temp, target):
    """Take only the package built on this runner; never fetch a new candidate from Actions."""
    runner_temp = runner_temp.resolve(strict=True)
    folder = runner_temp / LOCAL_AUDIT_DIRECTORY
    name = LOCAL_AUDIT_INSTALLER
    original = folder / name
    sidecar = folder / (name + '.sha256')
    assert folder.resolve(strict=True) == folder, 'Audit candidate directory must not be redirected'
    for item in (original, sidecar):
        assert item.resolve(strict=True) == item and item.is_file(), 'Audit input must be a local regular file'
    exe = original.read_bytes()
    assert exe.startswith(b'MZ') and sidecar.read_text(encoding='utf-8').strip() == sha(exe) + ' *' + name, \
        'Audit candidate checksum or executable identity mismatch'
    copy_path = target / name
    with copy_path.open('xb') as f:
        f.write(exe)
    return copy_path


def audit_upgrade_fixtures(environ):
    """Require both distinct fixture archives before any installer is acquired or run."""
    files = []
    for key in ('ATLAS06_VISUAL_IWXA', 'ATLAS0131_WEEKLY_UPGRADE_IWXA'):
        raw = environ.get(key)
        assert raw and raw.strip(), f'Missing audit fixture: {key}'
        path = Path(raw).resolve(strict=True)
        assert path.is_file() and path.suffix.lower() == '.iwxa' and path.stat().st_size > 0, (
            f'Invalid audit fixture: {key}'
        )
        files.append(path)
    assert not files[0].samefile(files[1]), 'Audit requires two distinct fixture files'
    return tuple(files)


def copy_pinned_baseline(archive, target):
    """Use the original qualified 0.13.0 bytes even without Actions credentials."""
    if not archive.is_file() or not 0 < archive.stat().st_size <= 128 * 1024 * 1024:
        raise ValueError('Original 0.13.0 installer ZIP missing or invalid')
    name, exe = verify_bundle(archive.read_bytes(), '0.13.0', OLD_ZIP, OLD_EXE)
    copy_path = target / name
    with copy_path.open('xb') as f:
        f.write(exe)
    return copy_path


def require_clean_checkout(checkout, expected_sha):
    if not re.fullmatch(r'[0-9a-f]{40}', expected_sha) or expected_sha == OLD_SOURCE:
        raise ValueError('Expected an exact 0.13.1 source SHA')
    def git(*args):
        return subprocess.run(['git', '-C', str(checkout), *args], text=True,
                              capture_output=True, check=True, timeout=30).stdout.strip()
    if git('rev-parse', 'HEAD') != expected_sha:
        raise ValueError('Standalone checkout does not match the expected SHA')
    if git('status', '--porcelain', '--untracked-files=no'):
        raise ValueError('Standalone checkout has modified tracked files')


def require_disposable_profile(local_appdata):
    data = local_appdata.resolve(strict=True) / 'ru.iwxa.atlas'
    if os.path.lexists(data):
        raise ValueError('Existing Atlas data directory: use a clean disposable Windows profile')


def owned_visible_picker(title, pid, win32gui, win32process):
    """Find the real native dialog for this Atlas process, not another window."""
    matches = []
    def visit(hwnd, _):
        if (win32gui.IsWindowVisible(hwnd) and win32gui.GetClassName(hwnd) == '#32770'
                and win32gui.GetWindowText(hwnd) == title
                and win32process.GetWindowThreadProcessId(hwnd)[1] == pid):
            matches.append(hwnd)
        return True
    win32gui.EnumWindows(visit, None)
    if len(matches) > 1:
        raise AssertionError('More than one native Atlas file picker: ' + title)
    return matches[0] if matches else None


def api(path):
    return subprocess.run(['gh', 'api', 'repos/' + REPO + '/' + path],
                          check=True, capture_output=True, timeout=120).stdout


def download(run, request, source, artifact_name, version, target, old=False, qualified=None):
    rows = json.loads(api(f'actions/runs/{run}/artifacts?per_page=100'))['artifacts']
    a = artifact_for(rows, artifact_name, run, request, source)
    if old:
        assert a['id'] == OLD_ARTIFACT and a['digest'] == 'sha256:' + OLD_ZIP
    if qualified is not None:
        assert a['id'] == qualified['artifact'] and a['digest'] == 'sha256:' + qualified['zip']
    blob = api(f"actions/artifacts/{a['id']}/zip")
    assert len(blob) == a['size_in_bytes']
    name, exe = verify_bundle(blob, version, a['digest'][7:], OLD_EXE if old else qualified['exe'] if qualified else None)
    path = target / name
    with path.open('xb') as f:
        f.write(exe)
    return path


def verify_store(store, saved, expected):
    head = json.loads((store / 'head.json').read_bytes())
    assert head == saved and len(head['projects']) == len(expected['projects']) == 2
    for key in ('resources', 'portfolioLinks', 'calendarLibrary'):
        if key in expected:
            assert head['root'][key] == expected[key]
    actual = {}
    for ref in head['projects']:
        assert re.fullmatch(r'[0-9a-f]{64}', ref['sha256'])
        block = (store / 'blocks' / (ref['sha256'] + '.json')).read_bytes()
        assert sha(block) == ref['sha256']
        actual[ref['id']] = json.loads(block)
    assert actual == {p['id']: p for p in expected['projects']}
    return sha((store / 'head.json').read_bytes())


def verify_receipt(result, action, status):
    """Read the original command-specific Setup Core response contract."""
    assert result.get('status') == status, (action, result.get('status'))
    if action == '--locations-file':
        # Setup Core.Program.cs returns paths, not a product field, here.
        paths = ('programRoot', 'dataRoot', 'softwareRoot', 'modelsRoot', 'cacheRoot')
        assert set(result) == {'status', 'startWithWindows', *paths}, 'Unexpected location receipt fields'
        assert type(result['startWithWindows']) is bool
        for key in paths:
            assert isinstance(result[key], str) and ntpath.isabs(result[key]), 'Invalid location ' + key
    else:
        assert result.get('product') == PRODUCT, (action, 'Product mismatch')
    return result


def qualify(root, source, request=None, run=None, qualified=None, diagnostic_candidate=None,
            local_runner_temp=None, local_baseline_zip=None):
    assert sum(value is not None for value in (qualified, diagnostic_candidate, local_runner_temp)) <= 1
    assert local_baseline_zip is None or local_runner_temp is not None
    audit_fixtures = audit_upgrade_fixtures(os.environ) if local_runner_temp is not None else None
    if local_baseline_zip is not None:
        require_disposable_profile(Path(os.environ['LOCALAPPDATA']))
        old = copy_pinned_baseline(local_baseline_zip, root)
    else:
        old = download(OLD_RUN, OLD_REQUEST, OLD_SOURCE, 'IWXA-Atlas-0.13.0-Setup', '0.13.0', root, old=True)
    if local_runner_temp is not None:
        new = copy_local_audit_candidate(local_runner_temp, root)
    elif diagnostic_candidate is not None:
        # This mode is reachable only from the explicit pinned diagnostic
        # witness. The normal release entry point requires a qualified artifact.
        assert diagnostic_candidate['source']==source and diagnostic_candidate['request']==request and diagnostic_candidate['run']==run
        new = download(run, request, source, 'Atlas-0.13.1-unqualified-candidate-' + source, '0.13.1', root, qualified=diagnostic_candidate)
    else:
        new = download(run, request, source, 'Atlas-0.13.1-qualified-development-' + source, '0.13.1', root, qualified=qualified)
    os.environ.pop('GH_TOKEN', None)
    count = 0

    def invoke(bundle, action, status):
        nonlocal count
        count += 1
        report = root / f'receipt-{count}.json'
        subprocess.run([str(bundle), action, str(report)], check=True, timeout=120)
        result = json.loads(report.read_text(encoding='utf-8-sig'))
        return verify_receipt(result, action, status)

    for bundle, version, commit in ((old, '0.13.0', OLD_SOURCE), (new, '0.13.1', source)):
        info = invoke(bundle, '--inspect-file', 'VERIFIED')
        assert info['version'] == version and info['sourceCommit'] == commit and info['entrypoint'] == 'iwxa-atlas-desktop.exe'
    invoke(old, '--preflight-file', 'READY_FOR_FIRST_INSTALL')
    installed = invoke(old, '--install-file', 'INSTALLED_NOT_LAUNCHED')
    assert installed['version'] == '0.13.0'
    assert invoke(old, '--verify-installed-file', 'OWNED_FILES_VERIFIED')['version'] == '0.13.0'
    location = invoke(old, '--locations-file', 'LOCATIONS_VERIFIED')
    program, data = Path(location['programRoot']).resolve(), Path(location['dataRoot']).resolve()
    assert program == Path(installed['installRoot']).resolve()
    assert data == (Path(os.environ['LOCALAPPDATA']) / 'ru.iwxa.atlas').resolve()
    app = program / 'iwxa-atlas-desktop.exe'
    original_app = sha(app.read_bytes())
    os.environ['ATLAS_INSTALLED_EXE'] = str(app)
    if audit_fixtures is not None:
        archive, extended = audit_fixtures
    else:
        archive = Path(os.environ['ATLAS06_VISUAL_IWXA'])
        extended_path = os.environ.get('ATLAS0131_WEEKLY_UPGRADE_IWXA')
        extended = Path(extended_path) if extended_path else None
    assert extended is None or qualified is None, 'Earlier qualified installer predates the weekly data witness'
    with zipfile.ZipFile(archive) as z:
        assert json.loads(z.read('manifest.json'))['format'] == 'iwxa.package'
        expected = json.loads(z.read('content/objects.ndjson'))['data']['snapshot']
    assert len(expected['projects']) == 2 and expected['portfolioLinks'] and expected['resources']
    assert any(p['changes'] and p['planBaselines'] for p in expected['projects'])

    import win32gui
    import win32process
    from pywinauto import keyboard
    spec = importlib.util.spec_from_file_location('atlas_upgrade_ui', Path(__file__).with_name('installed-atlas11-v6-design.py'))
    native = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(native)
    v, d = native.v, native.d
    click = native.click_named

    def open_portfolio():
        # Fresh profile has both a rail button and a dashboard button with
        # the same accessible name. Address the actual narrow rail, whose
        # original AtlasChromeRail width is at the left of the window.
        left, top, right, bottom = win32gui.GetWindowRect(d.handle)
        options = []
        for e in native.visible_named('Портфель', 'Button'):
            r = e.rectangle()
            if (e.is_enabled() and left <= r.left < r.right <= left + 72 and
                    top < r.top < r.bottom < bottom and native.physical_button_point(e) is not None):
                options.append(e)
        assert len(options) == 1, 'Expected unique uncovered portfolio rail button'
        options[0].click_input()
        d.wait_text('Портфель проектов', 35)

    def click_scrolled(name):
        # The real compact rail is narrower than the old visual-scale
        # fixture. Do not reject a valid Work title merely for being
        # left of the former 170px sidebar boundary.
        options=native.visible_named(name,'Button')
        assert len(options)==1, 'Ambiguous native target: '+name
        target=options[0]
        if native.physical_button_point(target) is None:
            try:
                target.iface_scroll_item.ScrollIntoView()
            except Exception:
                target.set_focus()
        native.click_named_after_scroll(name,'Button')

    def launch():
        d.launch()
        win32gui.MoveWindow(d.handle, 0, 0, 820, 650, True)
        d.activate()
        d.wait_text('Настроить дашборд', 45)

    def close():
        process = d.process
        d.stop()
        assert process is not None and process.returncode == 0, 'Atlas did not close normally'

    def check_locations(bundle):
        loc = invoke(bundle, '--locations-file', 'LOCATIONS_VERIFIED')
        assert Path(loc['programRoot']).resolve() == program and Path(loc['dataRoot']).resolve() == data

    def verify_cancelled_file_pickers():
        assert d.process is not None
        for command, title, status in (
            ('Открыть копию JSON', 'Открыть архив Atlas JSON', 'Открытие копии JSON отменено.'),
            ('Открыть архив .iwxa', 'Открыть архив проектов IWXA', 'Открытие архива .iwxa отменено.'),
            ('Сохранить архив .iwxa', 'Сохранить архив проектов IWXA', 'Сохранение архива .iwxa отменено.'),
        ):
            assert owned_visible_picker(title, d.process.pid, win32gui, win32process) is None
            click('Файл', 'Button')
            click(command, 'Button')
            deadline = time.monotonic() + 35
            while time.monotonic() < deadline:
                picker = owned_visible_picker(title, d.process.pid, win32gui, win32process)
                if picker:
                    break
                time.sleep(.2)
            else:
                raise AssertionError('Native Atlas file picker did not open: ' + title)
            win32gui.SetForegroundWindow(picker)
            if win32gui.GetForegroundWindow() != picker:
                raise AssertionError('Will not send Escape to a different window')
            keyboard.send_keys('{ESC}')
            d.wait_text(status, 30)
            assert owned_visible_picker(title, d.process.pid, win32gui, win32process) is None
            assert verify_store(d.STORE, saved, expected) == head_sha
        print('ATLAS0131_NATIVE_FILE_PICKER_CANCEL_WITH_UNCHANGED_STORE_PASS', flush=True)

    try:
        assert v.saved_head_or_none() is None
        launch()
        open_portfolio()
        d.wait_text('Начать работу с Atlas', 25)
        click('Открыть архив .iwxa', 'Button')
        v.choose_archive()
        d.wait_text('Заменить портфель в черновике', 35)
        assert v.saved_head_or_none() is None
        click('Заменить портфель в черновике', 'Button')
        assert v.saved_head_or_none() is None
        click('Сохранить', 'Button')
        saved = v.await_saved(None)
        close()
        head_sha = verify_store(d.STORE, saved, expected)
        print('ATLAS0131_OLD_PORTFOLIO_SAVED_PASS', flush=True)

        def read_installed(bundle, version):
            check_locations(bundle)
            assert invoke(bundle, '--verify-installed-file', 'OWNED_FILES_VERIFIED')['version'] == version
            assert verify_store(d.STORE, saved, expected) == head_sha
            launch()
            open_portfolio()
            for p in expected['projects']:
                d.wait_text(p['name'], 35)
            click('Настройки Atlas', 'Button')
            d.wait_text('Настройки', 20)
            click('О приложении', 'Button')
            d.wait_text('Установленная версия', 20)
            native.visible_named(version)
            v.capture('atlas0131-upgrade-' + version)
            close()
            assert verify_store(d.STORE, saved, expected) == head_sha

        def upgrade():
            plan = invoke(new, '--upgrade-plan-file', 'UPGRADE_CANDIDATE_NOT_ACTIVATED')
            assert plan['installedVersion'] == '0.13.0' and plan['candidateVersion'] == '0.13.1'
            assert Path(plan['installRoot']).resolve() == program
            applied = invoke(new, '--upgrade-file', 'UPGRADED_BACKUP_RETAINED')
            assert applied['version'] == '0.13.1' and sha(app.read_bytes()) != original_app
            pending = invoke(new, '--upgrade-plan-file', 'UPGRADE_PENDING_CONFIRMATION')
            # The pending-confirmation branch does not populate installedVersion.
            # read_installed independently verifies the installed version.
            assert pending['installedVersion'] == '' and pending['candidateVersion'] == '0.13.1'
            assert Path(pending['installRoot']).resolve() == program
            read_installed(new, '0.13.1')

        upgrade()
        print('ATLAS0131_UPGRADE_COLD_READBACK_PASS', flush=True)
        if audit_fixtures is not None:
            launch()
            open_portfolio()
            verify_cancelled_file_pickers()
            close()

        if extended is not None:
            with zipfile.ZipFile(extended) as z:
                assert json.loads(z.read('manifest.json'))['format'] == 'iwxa.package'
                extended_expected = json.loads(z.read('content/objects.ndjson'))['data']['snapshot']
            assert [p['id'] for p in extended_expected['projects']] == [p['id'] for p in expected['projects']]
            assert extended_expected['projects'][0] == expected['projects'][0]
            weekly_project = extended_expected['projects'][1]
            assert len(weekly_project['weeklyCommitments']) == 2
            assert len(weekly_project['weeklyCommitmentReviews']) == 1
            review = weekly_project['weeklyCommitmentReviews'][0]
            change = next(c for c in weekly_project['changes'] if c.get('weeklyReviewId') == review['id'])
            work = next(w for w in weekly_project['items'] if w.get('changeId') == change['id'])
            assert review['followupCommitmentId'] == weekly_project['weeklyCommitments'][1]['id']
            assert change['status'] == 'approved' and 'causeKey' not in change
            assert work['title'] == 'Receive rollback supply' and work['assignee'] == 'Supply team'
            # A genuine successor archive enters the new version through its
            # usual picker and Save. No direct native block or head writes.
            launch()
            open_portfolio()
            click('Файл', 'Button')
            click('Открыть архив .iwxa', 'Button')
            v.ARCHIVE = extended
            v.choose_archive()
            d.wait_text('Заменить портфель в черновике',35)
            assert d.head() == saved
            click('Заменить портфель в черновике','Button')
            assert d.head() == saved
            click('Сохранить','Button')
            saved = v.await_saved(saved)
            close()
            expected = extended_expected
            head_sha = verify_store(d.STORE,saved,expected)
            print('ATLAS0131_WEEKLY_UPGRADE_NATIVE_SAVE_PASS',flush=True)

        rolled = invoke(new, '--rollback-upgrade-file', 'ROLLBACK_RESTORED_PREVIOUS')
        assert rolled['version'] == '0.13.0' and sha(app.read_bytes()) == original_app
        read_installed(old, '0.13.0')
        print('ATLAS0131_ROLLBACK_COLD_READBACK_PASS', flush=True)
        if extended is not None:
            print('ATLAS0131_WEEKLY_ROLLBACK_COLD_READBACK_PASS',flush=True)
            # Exercise an actual stable-version write of the linked Work,
            # not only a read-only rollback. All new fields must survive.
            launch()
            open_portfolio()
            click('График портфеля','Button')
            d.wait_text('Проектов в графике: 2 из 2.',35)
            click_scrolled('Открыть график проекта '+weekly_project['name'])
            d.window_title_contains(weekly_project['name']+' — График',25)
            # Select the real rail action, not a matching label in the
            # central graph or an accessible control from a stale frame.
            left,top,right,bottom=win32gui.GetWindowRect(d.handle)
            rail=[]
            for e in native.visible_named('Работы','Button'):
                r=e.rectangle()
                if (e.is_enabled() and left<=r.left<r.right<=left+72 and
                        top<r.top<r.bottom<bottom and native.physical_button_point(e) is not None):
                    rail.append(e)
            assert len(rail)==1,'Expected the actual Work rail button'
            native.click_named_after_scroll('Работы','Button')
            d.window_title_contains(weekly_project['name']+' — Таблица',25)
            d.wait_text('Работы проекта',35)
            # The prior failure did not establish that the table was
            # rendered. Search by the exact saved title and verify one row.
            search=d.window().child_window(title='Найти работу',control_type='Edit')
            assert search.exists(timeout=15) and search.is_enabled()
            search.set_focus()
            keyboard.send_keys('^a')
            keyboard.send_keys(work['title'],with_spaces=True)
            until=time.monotonic()+10
            while time.monotonic()<until:
                if search.get_value()==work['title']:break
                time.sleep(.25)
            else:raise AssertionError('Stable Work search did not accept exact title')
            d.wait_text('Enter: перейти к найденной работе',25)
            keyboard.send_keys('{ENTER}')
            v.capture('atlas0131-rollback-exact-work-search')
            print('ATLAS0131_WEEKLY_ROLLBACK_STABLE_WORK_TABLE_PASS',flush=True)
            native.click_named_after_scroll('Открыть работу '+work['title'],'Button')
            d.window_title_contains('Форма: Работа: '+work['title'],25)
            assert v.editor_field('Название работы',types=('Edit',)).get_value() == work['title']
            field=v.editor_field('Ответственный',types=('Edit',))
            assert field.get_value()==work['assignee'],'Stable editor did not load saved assignee'
            v.set_editor_text('Ответственный','Legacy supply team')
            field=v.editor_field('Ответственный',types=('Edit',))
            assert field.get_value()=='Legacy supply team','Stable editor input did not change'
            v.capture('atlas0131-rollback-entered-assignee')
            try:
                # These are the original documented Atlas form and Save
                # shortcuts, sent to the real focused installed window.
                # Separate input, successful draft mutation and native write.
                field.set_focus()
                keyboard.send_keys('^{ENTER}')
                v.await_no_form()
                d.window_title_contains('Не сохранено',25)
                d.wait_text('Изменение внесено в черновик.',25)
                d.wait_text('Legacy supply team',25)
                assert d.head()==saved
                print('ATLAS0131_WEEKLY_ROLLBACK_STABLE_DRAFT_PASS',flush=True)
                v.capture('atlas0131-rollback-stable-draft')
                d.activate()
                keyboard.send_keys('^s')
                saved = v.await_saved(saved)
                d.wait_text('Изменения сохранены на этом компьютере.',25)
                print('ATLAS0131_WEEKLY_ROLLBACK_STABLE_NATIVE_COMMIT_PASS',flush=True)
            except Exception:
                print('ATLAS0131_STABLE_EDIT_DIAGNOSTIC_TITLE',repr(win32gui.GetWindowText(d.handle)),flush=True)
                try:
                    print('ATLAS0131_STABLE_EDIT_DIAGNOSTIC_VISIBLE',repr(d.visible_texts())[:6000],flush=True)
                except Exception:
                    pass
                v.capture('atlas0131-rollback-stable-edit-diagnostic')
                raise
            close()
            expected = copy.deepcopy(expected)
            edited_project = next(p for p in expected['projects'] if p['id'] == weekly_project['id'])
            edited_work = next(w for w in edited_project['items'] if w['id'] == work['id'])
            edited_work['assignee'] = 'Legacy supply team'
            head_sha = verify_store(d.STORE,saved,expected)
            print('ATLAS0131_WEEKLY_ROLLBACK_STABLE_EDIT_PRESERVED_PASS',flush=True)
        upgrade()
        invoke(new, '--confirm-upgrade-file', 'UPGRADE_CONFIRMED_OLD_RELEASE_REMOVED')
        assert not Path(str(program) + '.iwxa-previous').exists()
        read_installed(new, '0.13.1')
        print('ATLAS0131_UPGRADE_CONFIRM_COLD_READBACK_PASS', flush=True)
        if extended is not None:
            print('ATLAS0131_WEEKLY_REUPGRADE_PRESERVED_ALL_FIELDS_PASS',flush=True)
    except Exception:
        try:
            v.capture('atlas0131-upgrade-failure')
        except Exception:
            pass
        raise
    finally:
        d.stop()


def standalone_audit(args):
    if os.name != 'nt' or len(args) != 4 or args[:2] != ['--standalone-audit', '--isolated-test-machine']:
        raise ValueError('Use --standalone-audit --isolated-test-machine <expected-sha> <original-0.13.0.zip> on a disposable Windows system')
    if os.environ.get('GITHUB_ACTIONS') == 'true':
        raise ValueError('The standalone lane does not run on GitHub Actions')
    source, baseline_zip = args[2], Path(args[3]).resolve(strict=True)
    checkout = Path(__file__).resolve().parents[2]
    require_clean_checkout(checkout, source)
    require_disposable_profile(Path(os.environ['LOCALAPPDATA']))
    audit_upgrade_fixtures(os.environ)
    scratch = Path(os.environ['ATLAS_STANDALONE_TEMP']).resolve(strict=True)
    if not scratch.is_dir():
        raise ValueError('ATLAS_STANDALONE_TEMP must be an existing private scratch directory')
    with tempfile.TemporaryDirectory(prefix='atlas0131-standalone-', dir=scratch) as work:
        qualify(Path(work), source, local_runner_temp=scratch, local_baseline_zip=baseline_zip)


def main():
    if sys.argv[1:2] == ['--standalone-audit']:
        standalone_audit(sys.argv[1:])
        return
    assert os.environ['GITHUB_REPOSITORY'] == REPO and os.name == 'nt'
    source, request = os.environ['ATLAS_PREPARED_SHA'], os.environ['GITHUB_SHA']
    assert re.fullmatch(r'[0-9a-f]{40}', source) and re.fullmatch(r'[0-9a-f]{40}', request)
    assert source != OLD_SOURCE and source != request
    assert sys.argv[1:] in ([], ['--audit-local'])
    with tempfile.TemporaryDirectory(prefix='atlas0131-upgrade-', dir=os.environ['RUNNER_TEMP']) as work:
        if sys.argv[1:] == ['--audit-local']:
            assert os.environ['GITHUB_REF_NAME'] == 'ci/once/atlas-windows-audit/' + source
            assert os.environ.get('ATLAS_REUSE_QUALIFIED_INSTALLER') != '1'
            qualify(Path(work), source, request, int(os.environ['GITHUB_RUN_ID']),
                    local_runner_temp=Path(os.environ['RUNNER_TEMP']))
        elif os.environ.get('ATLAS_REUSE_QUALIFIED_INSTALLER') == '1':
            qualify(Path(work), QUALIFIED['source'], QUALIFIED['request'], QUALIFIED['run'], qualified=QUALIFIED)
        else:
            qualify(Path(work), source, request, int(os.environ['GITHUB_RUN_ID']))


if __name__ == '__main__':
    main()
