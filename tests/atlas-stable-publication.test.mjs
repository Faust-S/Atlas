import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {repository,version,workflow,requestPath,qualificationWorkflow,qualificationRequestPath,artifactName,assertPublicationRequest,assertStableIdentity,assertQualificationEvidence,assertReviewEvidence} from "../scripts/atlas-stable-publication.mjs";
const prepared="a".repeat(40),head="b".repeat(40),qualifiedRequest="c".repeat(40),checksum="d".repeat(64);
const request={workflow,prepared_sha:prepared,qualification_run_id:123,installer_sha256:checksum,approval:"OWNER_RELEASE_APPROVED",review_ref:"https://github.com/Faust-S/Atlas/issues/12"};
const event={created:false,deleted:false,forced:false,ref:"refs/heads/ci/once/"+workflow+"/"+prepared,before:prepared,after:head};
const info={head,parents:[prepared],changes:"A\t"+requestPath};
const success={status:"completed",conclusion:"success"};
const required=[
 [
  "gate",
  [
   "Verify exact request parent, diff, profile and all pins"
  ]
 ],
 [
  "source_and_original_integration / unit-tests",
  [
   "Confirm exact prepared source",
   "Atlas project regression suite",
   "Confirm exact stable T3 0.4.0 native source and publisher",
   "Qualify actual original T3 D6 with Atlas native recipient source",
   "Qualify original T3 native Agent source-publisher and exact Atlas port contract",
   "Qualify Atlas project/work and stale revision with real Center sources",
   "Verify production desktop build",
   "Verify final dist assets, licenses and absence of source diagnostics"
  ]
 ],
 [
  "installed_windows / installed-native-ui",
  [
   "Confirm exact prepared source",
   "Verify original Rust Native Store and persisted readback",
   "Build and install native Atlas through original Setup Core",
   "Qualify exact large-portfolio dependency navigation",
   "Require all independent native qualifications",
   "Preserve accepted stable candidate installer and SHA-256"
  ]
 ]
];
function fixture(){
 const branch="ci/once/"+qualificationWorkflow+"/"+prepared;
 return {releaseHead:prepared,run:{...success,id:123,event:"push",path:".github/workflows/"+qualificationWorkflow+".yml",head_branch:branch,head_sha:qualifiedRequest,repository:{full_name:repository},head_repository:{full_name:repository}},
 qualificationCommit:{sha:qualifiedRequest,parents:[{sha:prepared}],files:[{filename:qualificationRequestPath,status:"added"}]},
 jobs:required.map(([name,steps])=>({...success,name,run_id:123,steps:steps.map(name=>({...success,name}))})),
 artifacts:[{id:456,name:artifactName,size_in_bytes:2000,expired:false,digest:"sha256:"+checksum,workflow_run:{id:123,head_sha:qualifiedRequest,head_branch:branch}}]};
}
test("Publication requires an explicit exact owner request appended to a stable candidate",()=>{
 assert.equal(assertPublicationRequest(event,request,info),prepared);
 for(const changed of [{created:true},{deleted:true},{forced:true},{before:qualifiedRequest},{after:qualifiedRequest},{ref:"refs/heads/main"}])
  assert.throws(()=>assertPublicationRequest({...event,...changed},request,info),/NOT_SINGLE_APPEND/);
 for(const changed of [{parents:[prepared,head]},{parents:[qualifiedRequest]},{changes:"M\t"+requestPath},{changes:info.changes+"\nM\tsrc/core.mjs"}])
  assert.throws(()=>assertPublicationRequest(event,request,{...info,...changed}),/NOT_SINGLE_APPEND/);
 for(const changed of [{approval:"UNREVIEWED"},{qualification_run_id:0},{installer_sha256:head},{prepared_sha:"main"},{review_ref:"https://example.com"},{review_ref:"https://github.com/Faust-S/Atlas/issues/12\nextra=true"},{command:"echo unsafe"}])
  assert.throws(()=>assertPublicationRequest(event,{...request,...changed},info),/REQUEST_INVALID/);
});
test("Stable identity is an actual package version, never a renamed development executable",()=>{
 const identity={pkg:{version},lock:{version,packages:{"":{version}}},tauri:{version,identifier:"ru.iwxa.atlas",bundle:{active:false}},profile:{version,id:"iwxa.atlas",data_namespace:"ru.iwxa.atlas",entrypoint:"iwxa-atlas-desktop.exe",architecture:"windows-x64"},cargo:'name = "iwxa-atlas-desktop"\nversion = "'+version+'"',rustLock:'name = "iwxa-atlas-desktop"\nversion = "'+version+'"'};
 assert.doesNotThrow(()=>assertStableIdentity(identity));
 for(const key of ["pkg","lock","tauri","profile"]){
  const wrong=structuredClone(identity);wrong[key].version=version+"-dev.1";
  assert.throws(()=>assertStableIdentity(wrong),/VERSION_MISMATCH/);
 }
 const wrong=structuredClone(identity);wrong.profile.data_namespace="other";
 assert.throws(()=>assertStableIdentity(wrong),/VERSION_MISMATCH/);
 assert.throws(()=>assertStableIdentity({...identity,cargo:""}),/VERSION_MISMATCH/);
});
test("Only exact successful qualification with every required final gate can identify accepted bytes",()=>{
 assert.deepEqual(assertQualificationEvidence(request,fixture()),{artifactId:456,artifactSha256:checksum});
 const failures=[
  [v=>v.releaseHead=head,/RELEASE_REF_MISMATCH/],
  [v=>v.run.conclusion="failure",/QUALIFICATION_MISMATCH/],
  [v=>v.run.status="in_progress",/QUALIFICATION_MISMATCH/],
  [v=>v.run.event="workflow_dispatch",/QUALIFICATION_MISMATCH/],
  [v=>v.run.path="other.yml",/QUALIFICATION_MISMATCH/],
  [v=>v.run.head_branch="ci/once/"+qualificationWorkflow+"/"+head,/QUALIFICATION_MISMATCH/],
  [v=>v.run.head_repository.full_name="Another/Atlas",/QUALIFICATION_MISMATCH/],
  [v=>v.qualificationCommit.parents[0].sha=head,/QUALIFICATION_SOURCE_MISMATCH/],
  [v=>v.qualificationCommit.files.push({filename:"src/core.mjs",status:"modified"}),/QUALIFICATION_SOURCE_MISMATCH/],
  [v=>v.jobs.pop(),/REQUIRED_JOBS_MISSING/],
  [v=>v.jobs[1].conclusion="failure",/REQUIRED_JOB_FAILED/],
  [v=>v.jobs[2].run_id=124,/REQUIRED_JOB_FAILED/],
  [v=>v.jobs[2].steps.find(s=>s.name==="Require all independent native qualifications").conclusion="skipped",/REQUIRED_STEP_FAILED/],
  [v=>v.jobs[1].steps=v.jobs[1].steps.filter(s=>s.name!=="Verify final dist assets, licenses and absence of source diagnostics"),/REQUIRED_STEP_FAILED/],
  [v=>v.artifacts[0].name="Atlas-0.13-unqualified-candidate-"+prepared,/ACCEPTED_ARTIFACT_MISSING/],
  [v=>v.artifacts.push({...v.artifacts[0]}),/ACCEPTED_ARTIFACT_MISSING/],
  [v=>v.artifacts[0].expired=true,/ARTIFACT_MISMATCH/],
  [v=>v.artifacts[0].digest="sha256:wrong",/ARTIFACT_MISMATCH/],
  [v=>v.artifacts[0].workflow_run.head_sha=head,/ARTIFACT_MISMATCH/],
  [v=>v.artifacts[0].workflow_run.id=124,/ARTIFACT_MISMATCH/]
 ];
 for(const [change,expected] of failures){const bad=fixture();change(bad);assert.throws(()=>assertQualificationEvidence(request,bad),expected)}
});
test("Publication is a one-shot workflow using exact accepted bytes and no build",()=>{
 const yml=readFileSync(new URL("../.github/workflows/atlas-stable-publication.yml",import.meta.url),"utf8");
 assert.ok(yml.includes("ci/once/atlas-stable-publication/**")&&yml.includes(requestPath));
 assert.match(yml,/cancel-in-progress: false/);
 assert.doesNotMatch(yml,/^  (pull_request|schedule|workflow_run|release):/m);
 assert.match(yml,/needs: gate/);
 assert.ok(yml.includes("actions/artifacts/$ARTIFACT_ID/zip"));
 assert.ok(yml.includes('= "$INSTALLER_SHA256"'));
 assert.ok(yml.indexOf("ATLAS0121_DRAFT_BYTES_VERIFIED")<yml.indexOf("--draft=false --latest"));
 assert.ok(yml.includes('git/ref/tags/$RELEASE_TAG'));
 assert.doesNotMatch(yml,/npm run|cargo build|build-setup-core\.ps1|secrets: inherit/);
});

test("A published review record must bind the exact source, qualification and installer",()=>{
 const body=["ATLAS_RELEASE_APPROVED","prepared_sha="+prepared,"qualification_run_id=123","installer_sha256="+checksum].join("\n");
 assert.doesNotThrow(()=>assertReviewEvidence(request,body));
 for(const bad of [null,"",body.replace(prepared,head),body.replace("123","124"),body.replace(checksum,"e".repeat(64)),body+"\nprepared_sha="+head,body.replace("ATLAS_RELEASE_APPROVED","NOT_ACCEPTED")]){
  assert.throws(()=>assertReviewEvidence(request,bad),/REVIEW_(?:MISSING|MISMATCH)/);
 }
});

// The historical 0.13.0 publication gate stays pinned to its accepted package.
test("The current 0.13.1 candidate cannot pass the frozen 0.13.0 publication identity",()=>{
 const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
 const identity={pkg:JSON.parse(read("desktop/package.json")),lock:JSON.parse(read("desktop/package-lock.json")),tauri:JSON.parse(read("desktop/src-tauri/tauri.conf.json")),profile:JSON.parse(read("desktop/installer/atlas.json")),cargo:read("desktop/src-tauri/Cargo.toml"),rustLock:read("desktop/src-tauri/Cargo.lock")};
 assert.equal(version,"0.13.0");
 assert.equal(identity.pkg.version,"0.13.1");
 assert.throws(()=>assertStableIdentity(identity),/VERSION_MISMATCH/);
 assert.equal(artifactName,"IWXA-Atlas-0.13.0-Setup");
 const evidence=fixture();evidence.artifacts[0].name="Atlas-0.13.1-qualified-development-"+prepared;
 assert.throws(()=>assertQualificationEvidence(request,evidence),/ACCEPTED_ARTIFACT_MISSING/);
});
