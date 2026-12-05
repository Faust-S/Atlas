import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {workflow,requestPath,profile,qualified,checkRequest,checkQualification} from '../scripts/verify-atlas0131-exact-upgrade.mjs';
const prepared='a'.repeat(40),head='b'.repeat(40),branch='ci/once/atlas-unified-qualification/'+qualified.source;
const request={workflow,prepared_sha:prepared,profile,qualified:{...qualified},reason:'Test the exact existing package'};
const event={created:false,deleted:false,forced:false,ref:'refs/heads/ci/once/'+workflow+'/'+prepared,before:prepared,after:head};
const local={head,parents:prepared,changes:'A\t'+requestPath,preparedParents:qualified.source,sourceTree:qualified.tree,preparedChanges:'A\t.github/workflows/atlas0131-exact-upgrade.yml\nM\tdesktop/tests/installed-atlas0131-upgrade.py\nA\tscripts/verify-atlas0131-exact-upgrade.mjs\nA\ttests/atlas0131-exact-upgrade-gate.test.mjs'};
const run={id:qualified.run,head_sha:qualified.request,head_branch:branch,status:'completed',conclusion:'failure'};
const jobs=[[145757303023,'gate'],[145757340896,'source_and_original_integration / unit-tests'],[145757598764,'installed_windows / installed-native-ui']].map(([id,name])=>({id,name,status:'completed',conclusion:'success'}));
const artifact={id:qualified.artifact,expired:false,name:'Atlas-0.13.1-qualified-development-'+qualified.source,digest:'sha256:'+qualified.zip,workflow_run:{id:qualified.run,head_sha:qualified.request,head_branch:branch}};
test('Allow only a new one-shot request, exact product source and test-only changes',()=>{
 assert.equal(checkRequest(event,request,local),prepared);
 for(const e of [{...event,forced:true},{...event,before:head},{...event,ref:'refs/heads/main'}])assert.throws(()=>checkRequest(e,request,local));
 for(const l of [{...local,preparedParents:head},{...local,sourceTree:head},{...local,preparedChanges:local.preparedChanges+'\nM\tsrc/core.mjs'},{...local,changes:'M\t'+requestPath}])assert.throws(()=>checkRequest(event,request,l));
 assert.throws(()=>checkRequest(event,{...request,qualified:{...qualified,artifact:1}},local));
});
test('Reuse successful gate, source and installed jobs from the exact previous failed-upgrade run',()=>{
 assert.equal(checkQualification(run,jobs,[artifact]),true);
 for(const a of [[],[artifact,artifact],[{...artifact,expired:true}],[{...artifact,digest:'sha256:'+'f'.repeat(64)}],[{...artifact,name:'Atlas-0.13.1-unqualified-candidate-'+qualified.source}]])assert.throws(()=>checkQualification(run,jobs,a));
 assert.throws(()=>checkQualification({...run,head_sha:head},jobs,[artifact]));
 assert.throws(()=>checkQualification(run,jobs.map((j,i)=>i===2?{...j,conclusion:'failure'}:j),[artifact]));
});
test('Windows witness pins exact source, ZIP and executable, no build step and original upgrade operations',()=>{
 const py=readFileSync(new URL('../desktop/tests/installed-atlas0131-upgrade.py',import.meta.url),'utf8'),wf=readFileSync(new URL('../.github/workflows/atlas0131-exact-upgrade.yml',import.meta.url),'utf8');
 for(const value of Object.values(qualified).filter(v=>v!==qualified.tree))assert.ok(py.includes(String(value)),String(value));
 for(const action of ['--upgrade-file','--rollback-upgrade-file','--confirm-upgrade-file'])assert.ok(py.includes(action));
 assert.match(wf,/needs: gate/);assert.match(wf,/ATLAS_REUSE_QUALIFIED_INSTALLER: '1'/);assert.doesNotMatch(wf,/tauri build|cargo build|build-setup-core/);
});
