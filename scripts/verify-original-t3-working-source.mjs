// Build/source integration only. Atlas has no second Kernel or release authority.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const pin=JSON.parse(readFileSync(new URL('../desktop/installer/original-t3-working-source.json',import.meta.url),'utf8'));
const identityPath='packages/t3-core/scripts/protected-k036-unified-candidate-identity.json';
const allowedModules=new Set([
  'packages/t3-core/src/t3/native-agent-atlas-source-publisher.mjs',
  'packages/t3-core/src/t3/native-result-continuation.mjs',
]);
const need=(ok,code)=>{if(!ok)throw Error(code);};
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{
  encoding:'utf8',stdio:['ignore','pipe','ignore']
}).trim();

export function verifyWorkingKernelIdentity(identity){
  const expected=pin.kernel;
  need(identity?.schema==='IWXA_T2_KERNEL_CANDIDATE_ARCHIVE/1'&&
    identity.kernel==='0.3.6'&&identity.contract==='1.3.0'&&
    identity.artifactId===expected.artifactId&&identity.sourceCommit===expected.sourceCommit&&
    identity.archiveSha256===expected.archiveSha256&&
    identity.releaseAccepted===false&&identity.productionActivation===false&&
    identity.fileCount===4&&Array.isArray(identity.files)&&identity.files.length===4&&
    expected.files.every(file=>identity.files.filter(row=>row?.path===file.path&&row.sha256===file.sha256).length===1),
    'ATLAS_ORIGINAL_WORKING_KERNEL_IDENTITY_MISMATCH');
  return true;
}

export function verifyOriginalT3WorkingModule(modulePath,relativePath){
  need(allowedModules.has(relativePath),'ATLAS_ORIGINAL_WORKING_MODULE_INVALID');
  const source=realpathSync(modulePath);
  const root=realpathSync(git(dirname(source),'rev-parse','--show-toplevel'));
  need(git(root,'rev-parse','HEAD')===pin.oneCore.revision&&
    git(root,'rev-parse','HEAD^{tree}')===pin.oneCore.tree,
    'ATLAS_ORIGINAL_WORKING_CORE_PIN_MISMATCH');
  need(source===realpathSync(join(root,relativePath)),
    'ATLAS_ORIGINAL_WORKING_MODULE_PATH_MISMATCH');
  // Do not treat HEAD alone as evidence of unchanged source bytes.
  for(const path of [relativePath,identityPath]){
    need(git(root,'hash-object','--no-filters',join(root,path))===git(root,'rev-parse','HEAD:'+path),
      'ATLAS_ORIGINAL_WORKING_SOURCE_BYTES_CHANGED');
  }
  verifyWorkingKernelIdentity(JSON.parse(readFileSync(join(root,identityPath),'utf8')));
  return source;
}

// The original T3 builder already emits these lines after verified assembly.
// This is build-input consistency, not a cryptographic attestation or release approval.
export function verifyOriginalConsumerBuildReceipt(log,digest){
  need(typeof log==='string'&&/^[a-f0-9]{64}$/.test(digest),
    'ATLAS_ORIGINAL_CONSUMER_RECEIPT_INVALID');
  const lines=log.split(/\r?\n/);
  const exact=(key,value,count=1)=>{
    const matches=lines.filter(line=>line.startsWith(key+'='));
    return matches.length===count&&matches.every(line=>line.slice(key.length+1).toLowerCase()===value.toLowerCase());
  };
  const loader=pin.kernel.files.find(file=>file.path==='_iwxa/loader.js');
  // The original builder reports the same consumer digest at compilation and Setup.
  need(exact('private_t3_head',pin.nativeT3.revision)&&
    exact('original_t3_head',pin.nativeT3.revision)&&
    exact('one_core_head',pin.oneCore.revision)&&
    exact('one_core_tree',pin.oneCore.tree)&&
    exact('original_t2_loader_sha256',loader.sha256)&&
    exact('original_t2_runtime_sha256',pin.kernel.runtimeSha256)&&
    exact('original_consumer_sha256',digest,2)&&
    exact('installed_one_core_candidate',pin.kernel.artifactId)&&
    exact('installed_one_core_release_accepted','false')&&
    ['ORIGINAL_T3_D3_ONE_DIST_ASSEMBLED','ORIGINAL_T3_D3_OWNER_BUILD_DONE',
      'CENTER_PRIVATE_T3_D3_SETUP_CORE_READY'].every(marker=>lines.filter(line=>line===marker).length===1),
    'ATLAS_ORIGINAL_CONSUMER_WORKING_PIN_MISMATCH');
  return true;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [verb,consumer,receipt,...rest]=process.argv.slice(2);
  need(verb==='--verify-consumer'&&consumer&&receipt&&rest.length===0,
    'ATLAS_ORIGINAL_CONSUMER_VERIFY_USAGE');
  need(statSync(consumer).isFile()&&statSync(receipt).isFile(),
    'ATLAS_ORIGINAL_CONSUMER_INPUT_MISSING');
  verifyOriginalConsumerBuildReceipt(readFileSync(receipt,'utf8'),
    createHash('sha256').update(readFileSync(consumer)).digest('hex'));
  process.stdout.write('ATLAS_ORIGINAL_WORKING_CONSUMER_PIN_PASS\n');
}
