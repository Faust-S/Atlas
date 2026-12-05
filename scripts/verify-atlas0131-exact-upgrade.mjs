import {readFileSync,appendFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
export const workflow='atlas0131-exact-upgrade';
export const requestPath='.github/ci-requests/'+workflow+'.json';
export const profile='reuse-exact-native-qualified-installer';
export const qualified=Object.freeze({source:'11f92ca6ce7ff13b9e96077f15bcca90efd9bd35',tree:'49ae7c6cb6fba86d3f16fcd7a38e6db7beed75ea',request:'0b91b0710c97627328e7326df92bc31bb1b3d7c9',run:47546856873,artifact:15943844514,zip:'066811bf0ce47de2d99e109e34e0654f6822fbd4fcb544e88b7d2a2b2b46f961',exe:'b416eabecc23cdc73de1c974794e3998081fc4ab1c73e2c0c7b671c44b1c1203'});
const sha=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const changedPaths=['A\t.github/workflows/atlas0131-exact-upgrade.yml','M\tdesktop/tests/installed-atlas0131-upgrade.py','A\tscripts/verify-atlas0131-exact-upgrade.mjs','A\ttests/atlas0131-exact-upgrade-gate.test.mjs'].sort().join('\n');
export function checkRequest(event,request,local){
 if(!exact(request,['workflow','prepared_sha','profile','qualified','reason'])||request.workflow!==workflow||request.profile!==profile||!sha(request.prepared_sha)||
  typeof request.reason!=='string'||request.reason.trim().length<12||!exact(request.qualified,Object.keys(qualified))||Object.keys(qualified).some(k=>request.qualified[k]!==qualified[k]))throw Error('ATLAS_EXACT_UPGRADE_REQUEST_INVALID');
 const p=request.prepared_sha;
 if(event.created!==false||event.deleted!==false||event.forced!==false||event.ref!=='refs/heads/ci/once/'+workflow+'/'+p||event.before!==p||event.after!==local.head||!sha(local.head)||local.head===p||
  local.parents!==p||local.changes!=='A\t'+requestPath||local.preparedParents!==qualified.source||local.sourceTree!==qualified.tree||local.preparedChanges.split('\n').sort().join('\n')!==changedPaths)throw Error('ATLAS_EXACT_UPGRADE_REQUEST_NOT_SINGLE_APPEND');
 return p;
}
export function checkQualification(run,jobs,artifacts){
 if(run.id!==qualified.run||run.head_sha!==qualified.request||run.head_branch!=='ci/once/atlas-unified-qualification/'+qualified.source||run.status!=='completed')throw Error('ATLAS_EXACT_UPGRADE_WRONG_RUN');
 for(const [id,name] of [[145757303023,'gate'],[145757340896,'source_and_original_integration / unit-tests'],[145757598764,'installed_windows / installed-native-ui']]){
  const match=jobs.filter(j=>j.id===id&&j.name===name&&j.status==='completed'&&j.conclusion==='success');if(match.length!==1)throw Error('ATLAS_EXACT_UPGRADE_MISSING_QUALIFICATION');
 }
 const name='Atlas-0.13.1-qualified-development-'+qualified.source;
 const matches=artifacts.filter(a=>a.name===name);
 const a=matches[0];
 if(matches.length!==1||a.id!==qualified.artifact||a.expired!==false||a.digest!=='sha256:'+qualified.zip||a.workflow_run?.id!==qualified.run||a.workflow_run?.head_sha!==qualified.request||a.workflow_run?.head_branch!==run.head_branch)throw Error('ATLAS_EXACT_UPGRADE_WRONG_ARTIFACT');
 return true;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
 const api=path=>JSON.parse(execFileSync('gh',['api','repos/Faust-S/Atlas/'+path],{encoding:'utf8',timeout:120000}));
 const event=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8')),request=JSON.parse(readFileSync(requestPath,'utf8'));
 const head=git('rev-parse','HEAD');
 if(process.env.GITHUB_REPOSITORY!=='Faust-S/Atlas'||process.env.GITHUB_EVENT_NAME!=='push'||head!==process.env.GITHUB_SHA||!sha(request.prepared_sha))throw Error('ATLAS_EXACT_UPGRADE_WRONG_EVENT');
 const prepared=checkRequest(event,request,{head,parents:git('show','-s','--format=%P',head),changes:git('diff-tree','--no-commit-id','--name-status','-r',head),preparedParents:git('show','-s','--format=%P',request.prepared_sha),sourceTree:git('rev-parse',qualified.source+'^{tree}'),preparedChanges:git('diff-tree','--no-commit-id','--name-status','-r',request.prepared_sha)});
 checkQualification(api('actions/runs/'+qualified.run),api('actions/runs/'+qualified.run+'/jobs?per_page=100').jobs,api('actions/runs/'+qualified.run+'/artifacts?per_page=100').artifacts);
 appendFileSync(process.env.GITHUB_OUTPUT,'prepared_sha='+prepared+'\n');
 console.log('ATLAS_EXACT_NATIVE_QUALIFICATION_REUSE_PASS');
}
