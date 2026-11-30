import {readFileSync,appendFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {repository,requestPath,releaseRef,assertPublicationRequest,assertStableIdentity,assertQualificationEvidence,assertReviewEvidence} from "./atlas-stable-publication.mjs";
const json=p=>JSON.parse(readFileSync(p,"utf8"));
const git=(...args)=>execFileSync("git",args,{encoding:"utf8"}).trim();
const api=p=>JSON.parse(execFileSync("gh",["api","repos/"+repository+"/"+p],{encoding:"utf8",maxBuffer:16*1024*1024}));
if(process.env.GITHUB_REPOSITORY!==repository||process.env.GITHUB_EVENT_NAME!=="push")throw Error("ATLAS_PUBLICATION_WRONG_EVENT");
const head=git("rev-parse","HEAD");
if(head!==process.env.GITHUB_SHA)throw Error("ATLAS_PUBLICATION_WRONG_HEAD");
const request=json(requestPath),event=json(process.env.GITHUB_EVENT_PATH);
const prepared=assertPublicationRequest(event,request,{head,parents:git("show","-s","--format=%P",head).split(/\s+/),changes:git("diff-tree","--no-commit-id","--name-status","-r",head)});
assertStableIdentity({pkg:json("desktop/package.json"),lock:json("desktop/package-lock.json"),
 tauri:json("desktop/src-tauri/tauri.conf.json"),profile:json("desktop/installer/atlas.json"),
 cargo:readFileSync("desktop/src-tauri/Cargo.toml","utf8"),rustLock:readFileSync("desktop/src-tauri/Cargo.lock","utf8")});
const run=api("actions/runs/"+request.qualification_run_id);
if(!/^[0-9a-f]{40}$/.test(run.head_sha??""))throw Error("ATLAS_PUBLICATION_QUALIFICATION_SHA_INVALID");
const evidence=assertQualificationEvidence(request,{run,
 jobs:api("actions/runs/"+request.qualification_run_id+"/jobs?per_page=100").jobs,
 artifacts:api("actions/runs/"+request.qualification_run_id+"/artifacts?per_page=100").artifacts,
 qualificationCommit:api("commits/"+run.head_sha),
 releaseHead:api("git/ref/heads/"+releaseRef).object.sha});
// The linked record binds the publication decision to these exact bytes.
// It is not a substitute for the actual independent review performed outside CI.
const review=new URL(request.review_ref);
const parts=review.pathname.split("/");
const kind=parts[3],id=parts[4];
let body;
if(kind==="commit"){
 const c=api("commits/"+id);
 if(c.sha!==id)throw Error("ATLAS_PUBLICATION_REVIEW_REF_MISMATCH");
 body=c.commit?.message;
}else if(review.hash){
 const commentId=review.hash.slice("#issuecomment-".length);
 const c=api("issues/comments/"+commentId);
 if(String(c.id)!==commentId||c.issue_url!=="https://api.github.com/repos/"+repository+"/issues/"+id)
  throw Error("ATLAS_PUBLICATION_REVIEW_REF_MISMATCH");
 body=c.body;
}else{
 const issue=api("issues/"+id);
 if(String(issue.number)!==id)throw Error("ATLAS_PUBLICATION_REVIEW_REF_MISMATCH");
 body=issue.body;
}
assertReviewEvidence(request,body);
const outputs={prepared_sha:prepared,run_id:request.qualification_run_id,artifact_id:evidence.artifactId,
 artifact_sha256:evidence.artifactSha256,installer_sha256:request.installer_sha256,review_ref:request.review_ref};
appendFileSync(process.env.GITHUB_OUTPUT,Object.entries(outputs).map(([k,v])=>k+"="+v+"\n").join(""));
console.log("ATLAS_STABLE_PUBLICATION_EVIDENCE_PASS",JSON.stringify(outputs));
