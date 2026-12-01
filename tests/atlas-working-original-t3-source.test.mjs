import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyWorkingKernelIdentity,verifyOriginalConsumerBuildReceipt} from '../scripts/verify-original-t3-working-source.mjs';
const p=JSON.parse(readFileSync(new URL('../desktop/installer/original-t3-working-source.json',import.meta.url),'utf8'));
const receipt=()=>({schema:'IWXA_T2_KERNEL_CANDIDATE_ARCHIVE/1',kernel:'0.3.6',contract:'1.3.0',
 artifactId:p.kernel.artifactId,sourceCommit:p.kernel.sourceCommit,archiveSha256:p.kernel.archiveSha256,
 releaseAccepted:false,productionActivation:false,fileCount:4,files:structuredClone(p.kernel.files)});
test('working Atlas admits exactly the unified unaccepted original Kernel identity',()=>{
 assert.equal(verifyWorkingKernelIdentity(receipt()),true);
 for(const change of [{artifactId:p.kernel.artifactId.replace('.2','.1')},{archiveSha256:'0'.repeat(64)},
 {releaseAccepted:true},{productionActivation:true},{sourceCommit:'0'.repeat(40)}])
  assert.throws(()=>verifyWorkingKernelIdentity({...receipt(),...change}),/IDENTITY_MISMATCH/);
 for(let i=0;i<4;i++){
  const wrong=receipt();wrong.files[i].sha256='0'.repeat(64);
  assert.throws(()=>verifyWorkingKernelIdentity(wrong),/IDENTITY_MISMATCH/);
 }
 const duplicate=receipt();duplicate.files[1]=duplicate.files[0];
 assert.throws(()=>verifyWorkingKernelIdentity(duplicate),/IDENTITY_MISMATCH/);
});
const consumerHash='a'.repeat(64);
const loaderHash=p.kernel.files.find(f=>f.path==='_iwxa/loader.js').sha256;
const fullLog=()=>[
 'ORIGINAL_T3_D3_ONE_DIST_ASSEMBLED',
 'original_t2_loader_sha256='+loaderHash,
 'original_t2_runtime_sha256='+p.kernel.runtimeSha256,
 'one_core_head='+p.oneCore.revision,
 'one_core_tree='+p.oneCore.tree,
 'ORIGINAL_T3_D3_OWNER_BUILD_DONE',
 'private_t3_head='+p.nativeT3.revision,
 'original_consumer_sha256='+consumerHash,
 'CENTER_PRIVATE_T3_D3_SETUP_CORE_READY',
 'installed_one_core_candidate='+p.kernel.artifactId,
 'installed_one_core_release_accepted=false',
 'original_t3_head='+p.nativeT3.revision,
 'original_consumer_sha256='+consumerHash,
].join('\n');
test('working consumer accepts the two matching original build digest lines',()=>{
 assert.equal(verifyOriginalConsumerBuildReceipt(fullLog(),consumerHash),true);
 assert.equal(verifyOriginalConsumerBuildReceipt(fullLog().replaceAll('\n','\r\n'),consumerHash),true);
});
test('working consumer rejects stale sources and incorrect original Kernel',()=>{
 const log=fullLog();
 for(const [key,value] of [
  ['original_t3_head','0'.repeat(40)],['private_t3_head','0'.repeat(40)],
  ['one_core_head','0'.repeat(40)],['one_core_tree','0'.repeat(40)],
  ['original_t2_loader_sha256','0'.repeat(64)],['original_t2_runtime_sha256','0'.repeat(64)],
  ['installed_one_core_candidate',p.kernel.artifactId.replace('.2','.1')],
  ['installed_one_core_release_accepted','true'],
 ]){
  assert.throws(()=>verifyOriginalConsumerBuildReceipt(log.replace(new RegExp('^'+key+'=.*$','m'),key+'='+value),consumerHash),/WORKING_PIN_MISMATCH/,key);
  assert.throws(()=>verifyOriginalConsumerBuildReceipt(log.replace(new RegExp('^'+key+'=.*\\n?','m'),''),consumerHash),/WORKING_PIN_MISMATCH/,key+' missing');
 }
});
test('working consumer refuses contradictory, missing or excess digests',()=>{
 const log=fullLog();
 for(const other of [log.replace('original_consumer_sha256='+consumerHash,'original_consumer_sha256='+'b'.repeat(64)),
 log.replace('original_consumer_sha256='+consumerHash+'\n',''),
 log+'\noriginal_consumer_sha256='+consumerHash,
 log+'\none_core_head='+p.oneCore.revision])
  assert.throws(()=>verifyOriginalConsumerBuildReceipt(other,consumerHash),/WORKING_PIN_MISMATCH/);
 assert.throws(()=>verifyOriginalConsumerBuildReceipt(log,'b'.repeat(64)),/WORKING_PIN_MISMATCH/);
});
test('working consumer requires all original build milestones',()=>{
 const log=fullLog();
 for(const marker of ['ORIGINAL_T3_D3_ONE_DIST_ASSEMBLED','ORIGINAL_T3_D3_OWNER_BUILD_DONE','CENTER_PRIVATE_T3_D3_SETUP_CORE_READY']){
  assert.throws(()=>verifyOriginalConsumerBuildReceipt(log.replace(marker,''),consumerHash),/WORKING_PIN_MISMATCH/);
  assert.throws(()=>verifyOriginalConsumerBuildReceipt(log+'\n'+marker,consumerHash),/WORKING_PIN_MISMATCH/);
 }
});
