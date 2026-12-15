import {readFileSync,appendFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {assertAuditRequest,assertQualificationRequest,auditRequestPath,requestPath,pins,networkAuditProfile,externalAuditProfile} from "./atlas-qualification-request.mjs";
const git=(...args)=>execFileSync("git",args,{encoding:"utf8"}).trim();
const event=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,"utf8"));
const mode=process.argv[2];
if(mode!==undefined&&mode!=="audit")throw Error("ATLAS_CI_UNSUPPORTED_MODE");
const audit=mode==="audit";
const request=JSON.parse(readFileSync(audit?auditRequestPath:requestPath,"utf8"));
const head=git("rev-parse","HEAD");
if(process.env.GITHUB_EVENT_NAME!=="push"||head!==process.env.GITHUB_SHA)
 throw Error("ATLAS_CI_WRONG_EVENT_OR_HEAD");
const prepared=(audit?assertAuditRequest:assertQualificationRequest)(event,request,{
 head,parents:git("show","-s","--format=%P",head).split(/\s+/),
 changes:git("diff-tree","--no-commit-id","--name-status","-r",head)
});
const integration=readFileSync(".github/workflows/manual-check.yml","utf8");
const native=readFileSync(".github/workflows/atlas-0-11-v6-windows.yml","utf8");
for(const [value,source] of [[pins.originalT3,integration],[pins.publicCenter,integration],
 [pins.centerAtlas,integration],[pins.setupCore,native]]){
 if(!source.includes("ref: "+value+"\n"))throw Error("ATLAS_CI_PIN_MISMATCH");
}
appendFileSync(process.env.GITHUB_OUTPUT,"prepared_sha="+prepared+"\n");
if(audit){
 appendFileSync(process.env.GITHUB_OUTPUT,"network_only="+String(request.profile===networkAuditProfile)+"\n");
 appendFileSync(process.env.GITHUB_OUTPUT,"external_only="+String(request.profile===externalAuditProfile)+"\n");
}
console.log("ATLAS_UNIFIED_SINGLE_REQUEST_PASS prepared="+prepared+" request="+head);
