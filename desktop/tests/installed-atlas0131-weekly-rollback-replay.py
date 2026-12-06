"""Diagnostic rollback witness on the pinned exact candidate, not a release gate."""
import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile

def load(name,file):
    spec=importlib.util.spec_from_file_location(name,Path(__file__).with_name(file))
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def main():
    assert os.name=='nt' and os.environ['GITHUB_REPOSITORY']=='Faust-S/Atlas'
    assert os.environ.get('ATLAS0131_WEEKLY_UPGRADE_IWXA')
    pin=load('atlas_exact_candidate','installed-atlas0131-replay.py')
    u=load('atlas_original_upgrade','installed-atlas0131-upgrade.py')
    changed=subprocess.check_output(['git','diff','--name-only',pin.SOURCE,'HEAD'],text=True).splitlines()
    assert all(path.startswith(('desktop/tests/','tests/','docs/','.github/workflows/')) for path in changed)
    assert 'desktop/tests/installed-atlas0131-upgrade.py' in changed
    assert 'tests/fixtures/atlas0131-weekly-upgrade.mjs' in changed
    with tempfile.TemporaryDirectory(prefix='atlas0131-exact-weekly-upgrade-',dir=os.environ['RUNNER_TEMP']) as work:
        candidate={'source':pin.SOURCE,'request':pin.REQUEST,'run':pin.RUN,
                   'artifact':pin.ARTIFACT,'zip':pin.ZIP,'exe':pin.EXE}
        u.qualify(Path(work),pin.SOURCE,pin.REQUEST,pin.RUN,diagnostic_candidate=candidate)
    print('ATLAS0131_EXACT_CANDIDATE_WEEKLY_ROLLBACK_DIAGNOSTIC_PASS',flush=True)

if __name__=='__main__':
    main()
