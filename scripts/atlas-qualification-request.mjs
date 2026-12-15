// Owner's one-shot public CI contract. Never consume commands or credentials
// from a request; all workflow pins and the permitted profile are fixed here.
export const workflow="atlas-unified-qualification";
export const requestPath=".github/ci-requests/"+workflow+".json";
export const profile="full-source-original-integration-installed-windows";
export const pins=Object.freeze({
 originalT3:"d055952b2fb56371dcf36559187d2afb9b70db89",
 publicCenter:"52229f4e9f0d41ff835bad3e9f1f722a84599ff8",
 centerAtlas:"e5cc6ff593aa12eec3da8e8940ad5af5819b66fd",
 setupCore:"0ef7544e2a6fd5fab5994f7f25abbb960063908c"
});
export const auditWorkflow="atlas-windows-audit";
export const auditRequestPath=".github/ci-requests/"+auditWorkflow+".json";
export const auditProfile="source-and-installed-windows-no-distribution";
export const networkAuditProfile="installed-windows-network-no-distribution";
export const externalAuditProfile="installed-windows-external-add-no-distribution";
const sha=value=>typeof value==="string"&&/^[0-9a-f]{40}$/.test(value);
export function assertQualificationRequest(event,request,details){
 return assertRequest(event,request,details,{workflow,profile,requestPath});
}
export function assertAuditRequest(event,request,details){
 return assertRequest(event,request,details,{workflow:auditWorkflow,profile:request?.profile===externalAuditProfile?externalAuditProfile:request?.profile===networkAuditProfile?networkAuditProfile:auditProfile,requestPath:auditRequestPath});
}
function assertRequest(event,request,{head,parents,changes},{workflow,profile,requestPath}){
 const exactKeys=(value,keys)=>value&&typeof value==="object"&&!Array.isArray(value)&&
  JSON.stringify(Object.keys(value).sort())===JSON.stringify([...keys].sort());
 if(!exactKeys(request,["workflow","prepared_sha","profile","pins","reason"])||
    request.workflow!==workflow||request.profile!==profile||!sha(request.prepared_sha)||
    typeof request.reason!=="string"||request.reason.trim().length<12||
    !exactKeys(request.pins,Object.keys(pins))||
    Object.keys(pins).some(k=>request.pins[k]!==pins[k]))throw Error("ATLAS_CI_REQUEST_INVALID");
 const prepared=request.prepared_sha;
 if(event.created!==false||event.deleted!==false||event.forced!==false||
    event.ref!=="refs/heads/ci/once/"+workflow+"/"+prepared||
    event.before!==prepared||event.after!==head||!sha(head)||head===prepared||
    !Array.isArray(parents)||parents.length!==1||parents[0]!==prepared||
    changes!=="A\t"+requestPath)throw Error("ATLAS_CI_REQUEST_NOT_SINGLE_APPEND");
 return prepared;
}
