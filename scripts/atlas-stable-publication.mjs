// Exact stable publication contract. This never compiles or dispatches code.
export const repository="Faust-S/Atlas";
export const version="0.13.0";
export const tag="v"+version;
export const releaseRef="release/"+version;
export const workflow="atlas-stable-publication";
export const requestPath=".github/ci-requests/"+workflow+".json";
export const qualificationWorkflow="atlas-unified-qualification";
export const qualificationRequestPath=".github/ci-requests/"+qualificationWorkflow+".json";
export const artifactName="IWXA-Atlas-"+version+"-Setup";
const sha=v=>typeof v==="string"&&/^[0-9a-f]{40}$/.test(v);
const digest=v=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
const integer=v=>Number.isSafeInteger(v)&&v>0;
const exactKeys=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&JSON.stringify(Object.keys(v).sort())===JSON.stringify([...keys].sort());
const successful=x=>x?.status==="completed"&&x?.conclusion==="success";
const fail=code=>{throw Error(code)};
export function assertPublicationRequest(event,request,{head,parents,changes}){
 if(!exactKeys(request,["workflow","prepared_sha","qualification_run_id","installer_sha256","approval","review_ref"])||
   request.workflow!==workflow||!sha(request.prepared_sha)||!integer(request.qualification_run_id)||
   !digest(request.installer_sha256)||request.approval!=="OWNER_RELEASE_APPROVED"||
   typeof request.review_ref!=="string"||!/^https:\/\/github\.com\/Faust-S\/Atlas\/(?:issues\/\d+(?:#issuecomment-\d+)?|pull\/\d+(?:#issuecomment-\d+)?|commit\/[0-9a-f]{40})$/.test(request.review_ref))
  fail("ATLAS_PUBLICATION_REQUEST_INVALID");
 const prepared=request.prepared_sha;
 if(event.created!==false||event.deleted!==false||event.forced!==false||
   event.ref!=="refs/heads/ci/once/"+workflow+"/"+prepared||
   event.before!==prepared||event.after!==head||!sha(head)||head===prepared||
   !Array.isArray(parents)||parents.length!==1||parents[0]!==prepared||
   changes!=="A\t"+requestPath)fail("ATLAS_PUBLICATION_NOT_SINGLE_APPEND");
 return prepared;
}
export function assertStableIdentity({pkg,lock,tauri,profile,cargo,rustLock}){
 if([pkg.version,lock.version,lock.packages?.[""]?.version,tauri.version,profile.version].some(v=>v!==version)||
   tauri.identifier!=="ru.iwxa.atlas"||profile.id!=="iwxa.atlas"||
   profile.data_namespace!==tauri.identifier||profile.entrypoint!=="iwxa-atlas-desktop.exe"||
   profile.architecture!=="windows-x64"||tauri.bundle?.active!==false||
   !cargo.includes('name = "iwxa-atlas-desktop"\nversion = "'+version+'"')||
   !rustLock.includes('name = "iwxa-atlas-desktop"\nversion = "'+version+'"'))
  fail("ATLAS_PUBLICATION_VERSION_MISMATCH");
}
export function assertQualificationEvidence(request,{run,jobs,artifacts,qualificationCommit,releaseHead}){
 const prepared=request.prepared_sha,branch="ci/once/"+qualificationWorkflow+"/"+prepared;
 if(releaseHead!==prepared)fail("ATLAS_PUBLICATION_RELEASE_REF_MISMATCH");
 if(!successful(run)||run.id!==request.qualification_run_id||run.event!=="push"||
   run.path!==".github/workflows/"+qualificationWorkflow+".yml"||
   run.head_branch!==branch||!sha(run.head_sha)||
   run.repository?.full_name!==repository||run.head_repository?.full_name!==repository)
  fail("ATLAS_PUBLICATION_QUALIFICATION_MISMATCH");
 if(qualificationCommit?.sha!==run.head_sha||qualificationCommit.parents?.length!==1||
   qualificationCommit.parents[0].sha!==prepared||qualificationCommit.files?.length!==1||
   qualificationCommit.files[0].filename!==qualificationRequestPath||qualificationCommit.files[0].status!=="added")
  fail("ATLAS_PUBLICATION_QUALIFICATION_SOURCE_MISMATCH");
 const required=[
  ["gate",["Verify exact request parent, diff, profile and all pins"]],
  ["source_and_original_integration / unit-tests",["Confirm exact prepared source","Atlas project regression suite","Confirm exact stable T3 0.4.0 native source and publisher","Qualify actual original T3 D6 with Atlas native recipient source","Qualify original T3 native Agent source-publisher and exact Atlas port contract","Qualify Atlas project/work and stale revision with real Center sources","Verify production desktop build","Verify final dist assets, licenses and absence of source diagnostics"]],
  ["installed_windows / installed-native-ui",["Confirm exact prepared source","Verify original Rust Native Store and persisted readback","Build and install native Atlas through original Setup Core","Qualify exact large-portfolio dependency navigation","Require all independent native qualifications","Preserve accepted stable candidate installer and SHA-256"]]
 ];
 if(!Array.isArray(jobs)||jobs.length!==required.length)fail("ATLAS_PUBLICATION_REQUIRED_JOBS_MISSING");
 for(const [name,steps] of required){
  const matches=jobs.filter(j=>j.name===name);
  if(matches.length!==1||!successful(matches[0])||matches[0].run_id!==run.id)
   fail("ATLAS_PUBLICATION_REQUIRED_JOB_FAILED");
  for(const step of steps){
   const found=matches[0].steps?.filter(s=>s.name===step);
   if(found?.length!==1||!successful(found[0]))fail("ATLAS_PUBLICATION_REQUIRED_STEP_FAILED");
  }
 }
 const accepted=artifacts?.filter(a=>a.name===artifactName);
 if(accepted?.length!==1)fail("ATLAS_PUBLICATION_ACCEPTED_ARTIFACT_MISSING");
 const a=accepted[0];
 if(a.expired!==false||!integer(a.id)||!integer(a.size_in_bytes)||
   typeof a.digest!=="string"||!/^sha256:[0-9a-f]{64}$/.test(a.digest)||
   a.workflow_run?.id!==run.id||a.workflow_run?.head_sha!==run.head_sha||
   a.workflow_run?.head_branch!==branch)
  fail("ATLAS_PUBLICATION_ARTIFACT_MISMATCH");
 return {artifactId:a.id,artifactSha256:a.digest.slice(7)};
}

export function assertReviewEvidence(request,body){
 if(typeof body!=="string")fail("ATLAS_PUBLICATION_REVIEW_MISSING");
 const lines=body.split(/\r?\n/).map(v=>v.trim());
 if(lines.filter(v=>v==="ATLAS_RELEASE_APPROVED").length!==1)fail("ATLAS_PUBLICATION_REVIEW_MISMATCH");
 for(const [key,value] of [["prepared_sha",request.prepared_sha],["qualification_run_id",request.qualification_run_id],["installer_sha256",request.installer_sha256]]){
  const matches=lines.filter(v=>v.startsWith(key+"="));
  if(matches.length!==1||matches[0]!==key+"="+value)fail("ATLAS_PUBLICATION_REVIEW_MISMATCH");
 }
}
