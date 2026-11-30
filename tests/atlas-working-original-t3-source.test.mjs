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
test('working consumer source, candidate and exact binary receipt cannot silently diverge',()=>{
 const hash='a'.repeat(64);
 const log=['CENTER_PRIVATE_T3_D3_SETUP_CORE_READY','original_t3_head='+p.nativeT3.revision,
 'original_consumer_sha256='+hash,'installed_one_core_candidate='+p.kernel.artifactId,
 'installed_one_core_release_accepted=false'].join('\n');
 assert.equal(verifyOriginalConsumerBuildReceipt(log,hash),true);
 for(const other of [log.replace(p.nativeT3.revision,'0'.repeat(40)),
 log.replace(p.kernel.artifactId,p.kernel.artifactId.replace('.2','.1')),
 log.replace('release_accepted=false','release_accepted=true'),
 log+'\noriginal_consumer_sha256='+hash,log.replace('CENTER_PRIVATE_T3_D3_SETUP_CORE_READY','')])
  assert.throws(()=>verifyOriginalConsumerBuildReceipt(other,hash),/WORKING_PIN_MISMATCH/);
 assert.throws(()=>verifyOriginalConsumerBuildReceipt(log,'b'.repeat(64)),/WORKING_PIN_MISMATCH/);
});
