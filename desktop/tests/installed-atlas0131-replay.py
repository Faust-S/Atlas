"""One-off diagnostic replay of the exact previously built, unqualified installer.
No recompilation, no test-only IPC, no promotion of a failed build to a release.
All saved data originate from the ordinary installed application's UI.
"""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

SOURCE='d0eef77c5e1d913ba9118f87c809dd5cb270ebf1'
REQUEST='e3d52e294dacb31ac373a60ce4143579ab7f0d26'
RUN=47569980439
ARTIFACT=15954519196
ZIP='574e3fde9e8b0b0097265ebe32d3bb8ace667b465d5777a7f0141b522e67ee9a'
EXE='b4f9121ae5ff5b3802b6a114f3df78d90e0a083d1f6b6faff943937e1a4e74c4'

def load_module(name,file):
    spec=importlib.util.spec_from_file_location(name,Path(__file__).with_name(file))
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def main():
    assert os.name=='nt' and os.environ['GITHUB_REPOSITORY']=='Faust-S/Atlas'
    # Test code can be corrected independently. The installed application,
    # original subject source and all build inputs must remain byte-identical.
    changed=subprocess.check_output(['git','diff','--name-only',SOURCE,'HEAD'],text=True).splitlines()
    allowed={
        'desktop/tests/installed-atlas-unified-network.py',
        'desktop/tests/installed-atlas0131-replay.py',
        'tests/atlas-weekly-response.test.mjs',
        'docs/ATLAS_WEEKLY_RESPONSE_RU.md',
        'desktop/tests/installed-atlas0131-upgrade.py',
        'desktop/tests/installed-atlas0131-weekly-rollback-replay.py',
        'tests/fixtures/atlas0131-weekly-upgrade.mjs',
        'tests/atlas0131-weekly-upgrade.test.mjs',
        'tests/test_atlas0131_upgrade_evidence.py',
        '.github/workflows/atlas-unified-qualification.yml',
    }
    assert set(changed)<=allowed and 'desktop/tests/installed-atlas0131-replay.py' in changed
    u=load_module('atlas_original_upgrade_witness','installed-atlas0131-upgrade.py')
    with tempfile.TemporaryDirectory(prefix='atlas0131-native-replay-',dir=os.environ['RUNNER_TEMP']) as work:
        root=Path(work)
        setup=u.download(RUN,REQUEST,SOURCE,'Atlas-0.13.1-unqualified-candidate-'+SOURCE,'0.13.1',root,
                         qualified={'artifact':ARTIFACT,'zip':ZIP,'exe':EXE})
        os.environ.pop('GH_TOKEN',None)
        count=0
        def invoke(action,status):
            nonlocal count
            count+=1
            receipt=root/f'receipt-{count}.json'
            subprocess.run([str(setup),action,str(receipt)],check=True,timeout=120)
            return u.verify_receipt(json.loads(receipt.read_text(encoding='utf-8-sig')),action,status)
        info=invoke('--inspect-file','VERIFIED')
        assert info['sourceCommit']==SOURCE and info['version']=='0.13.1' and info['entrypoint']=='iwxa-atlas-desktop.exe'
        invoke('--preflight-file','READY_FOR_FIRST_INSTALL')
        installed=invoke('--install-file','INSTALLED_NOT_LAUNCHED')
        assert installed['version']=='0.13.1'
        assert invoke('--verify-installed-file','OWNED_FILES_VERIFIED')['version']=='0.13.1'
        loc=invoke('--locations-file','LOCATIONS_VERIFIED')
        program,data=Path(loc['programRoot']).resolve(),Path(loc['dataRoot']).resolve()
        assert program==Path(installed['installRoot']).resolve()
        assert data==(Path(os.environ['LOCALAPPDATA'])/'ru.iwxa.atlas').resolve()
        app=program/'iwxa-atlas-desktop.exe'
        assert app.is_file() and not (data/'atlas-store-v1'/'head.json').exists()
        os.environ['ATLAS_INSTALLED_EXE']=str(app)
        os.environ['ATLAS_SETUP_CORE_PACKAGE']=str(setup)
        print('ATLAS0131_EXACT_REPLAY_PACKAGE_PASS source='+SOURCE+' sha256='+EXE,flush=True)
        script=Path(__file__).with_name('installed-atlas-unified-network.py')
        subprocess.run([sys.executable,str(script)],check=True,timeout=1200)
        print('ATLAS0131_EXACT_REPLAY_NATIVE_ROUTE_PASS',flush=True)

if __name__=='__main__':
    main()
