// Trusted HOST composition for original Atlas + original Agent + original T3.
// This is an adapter over installed owner ports, never a network gateway,
// second Store, Task Engine, Publisher issuer, Kernel or Exchange.
import {createAtlasT3DesktopStorePort} from "./atlas-t3-store-port.mjs";
import {createAtlasT3OriginalPublicationPort}
 from "./atlas-t3-original-publication.mjs";
import {createAtlasSavedRef} from "../../src/project-host-port.mjs";
import {createAtlasPlanningOwner} from "../../src/atlas-planning-owner.mjs";
import {createAtlasT3NativeRecipient,createAtlasT3AgentTaskSelection}
 from "../../src/atlas-t3-native-recipient.mjs";

export function createAtlasT3OriginalHostPorts({
 invoke,authorizeCommand,
 authorizeAtlasProjectRead,issueOriginalAgentTask,readOriginalAgentTask,
 findOriginalAgentTask,currentAgentContext,continueOriginalAcceptedResult,
 recoverOriginalAcceptedResult,
 readOriginalAgentAccepted,readOriginalExchangeReceipt,verifyAtlasWrite,
 originalAgentPublisher,isHostActive,
 authorizePlanningOperation,confirmCombinedPlanningDraft,canSaveExternalDraft
}={}){
 // Every external owner is mandatory; no fallback to a licence check or
 // direct receipt of unverified Task/Result text from a user interface.
 const store=createAtlasT3DesktopStorePort({invoke,authorizeCommand});
 const agent=createAtlasT3AgentTaskSelection({
  readSaved:store.readSaved,authorizeProjectRead:authorizeAtlasProjectRead,
  issueOriginalAgentTask,readOriginalAgentTask,findOriginalAgentTask,isHostActive
 });
 const atlas=createAtlasT3NativeRecipient({
  readSaved:store.readSaved,commitSaved:store.commitSaved,
  readOriginalAgentAccepted,readOriginalExchangeReceipt,
  verifyAtlasWrite,isHostActive
 });
 // The ORIGINAL installed Agent's optional signed publication source.
 // Uses the SAME saved Atlas U05 WorkRef and existing original grant.
 // It does not publish unless the user explicitly requests it.
 const publication=originalAgentPublisher?createAtlasT3OriginalPublicationPort({
  readSaved:store.readSaved,authorizeAtlasProjectRead,
  currentAgentContext,originalAgent:originalAgentPublisher,
  originalExchange:{readReceipt:readOriginalExchangeReceipt},isHostActive
 }):null;
 // UI never chooses the Agent subject or grant. The trusted installed
 // owner resolves its current context for each explicit user selection.
 const issueSelectedWork=typeof currentAgentContext==="function"
  ? async({projectId,workId}={})=>{
    if(isHostActive()!==true)throw Error("ATLAS_T3_HOST_DISPOSED");
    const context=await currentAgentContext();
    if(isHostActive()!==true||!context||typeof context!=="object")
     throw Error("ATLAS_T3_AGENT_CONTEXT_UNAVAILABLE");
    return agent.issue(projectId,workId,context);
   }
  : null;
 // The optional ORIGINAL T3 D6 Host resolves the human-accepted Result,
 // verifies signed Kernel/Exchange authority and obtains Human consent.
 // Atlas only supplies the exact saved WorkRef, never a grant or Result ID.
 const continueSelectedResult=typeof currentAgentContext==="function"&&
  typeof continueOriginalAcceptedResult==="function"
  ? async({projectId,workId}={})=>{
    if(isHostActive()!==true)throw Error("ATLAS_T3_HOST_DISPOSED");
    const context=await currentAgentContext();
    if(isHostActive()!==true||!context||typeof context!=="object")
     throw Error("ATLAS_T3_AGENT_CONTEXT_UNAVAILABLE");
    const saved=await store.readSaved();
    const selected=createAtlasSavedRef(saved.snapshot,{projectId,workId},
     {persisted:true,dirty:false});
    const projectRight=await authorizeAtlasProjectRead({workRef:selected,context,
      purpose:"atlas.work.result.selection"});
    if(projectRight===false)
     throw Object.assign(Error("ATLAS_T3_PROJECT_READ_NOT_AUTHORIZED"),
      {code:"ATLAS_T3_PROJECT_READ_NOT_AUTHORIZED",outcome:"DENIED"});
    if(projectRight!==true)
     throw Error("ATLAS_T3_PROJECT_READ_NOT_AUTHORIZED");
    if(isHostActive()!==true)throw Error("ATLAS_T3_HOST_DISPOSED");
    let result;
    try{result=await continueOriginalAcceptedResult({workRef:selected,context});}
    catch(error){
     // An explicit original owner refusal is final even if the error code
     // otherwise resembles a lost ACK. Never erase its exact code/outcome.
     if(error?.outcome==="DENIED")throw error;
     // Native write may have committed before its Host shut down.
     // Preserve the selected SAVED WorkRef for UI read-only recovery.
     if(["ATLAS_T3_INSTALLED_D6_OUTCOME_UNKNOWN",
          "T3_D6_NATIVE_OUTCOME_UNKNOWN"].includes(error?.code))
      return Object.freeze({status:"OUTCOME_UNKNOWN",workRef:selected});
     throw error;
    }
    if(isHostActive()!==true)
     return Object.freeze({status:"OUTCOME_UNKNOWN",workRef:selected});
    if(["USER_CANCELLED","OUTCOME_UNKNOWN","OPERATION_IN_PROGRESS"].includes(result?.status))
     return Object.freeze({status:result.status,workRef:selected});
    if(result?.status!=="OWNER_READBACK_CONFIRMED"||
       result.recipientId!==atlas.recipientId||
       typeof result.operationId!=="string"||
       typeof result.resultRef!=="string"||!result.reference)
     throw Error("ATLAS_T3_ORIGINAL_D6_RESULT_UNVERIFIED");
    // D6 status is not a durable Atlas receipt: reopen the original native
    // Store and recheck original Agent, Exchange and current Atlas grant.
    const receipt=await atlas.receipt(result.operationId);
    const readback=await atlas.readback(result.operationId);
    const sameSource=(a,b)=>!!a&&!!b&&
     ["workspace_id","object_id","schema_id","revision"].every(k=>a[k]===b[k]);
    if(receipt?.state!=="COMMITTED"||readback?.state!=="PERSISTED"||
       receipt.operationId!==result.operationId||
       receipt.resultRef!==result.resultRef||
       readback.resultRef!==receipt.resultRef||
       !sameSource(receipt.reference,result.reference)||
       !sameSource(readback.reference,result.reference))
     throw Error("ATLAS_T3_ORIGINAL_RESULT_READBACK_UNVERIFIED");
    const accepted=await readOriginalAgentAccepted(result.reference);
    if(isHostActive()!==true)throw Error("ATLAS_T3_HOST_DISPOSED");
    if(accepted?.acceptanceKind!=="HUMAN_ACCEPTED_DRAFT"||
       accepted.readOnly!==true||
       accepted.workRef?.projectId!==selected.projectId||
       accepted.workRef?.workId!==selected.workId||
       String(accepted.workRef?.revision)!==selected.revision||
       !sameSource(accepted.sourceObjectRef,result.reference))
     throw Error("ATLAS_T3_SELECTED_WORK_RESULT_MISMATCH");
    return Object.freeze({status:"OWNER_READBACK_CONFIRMED",
     workRef:selected,operationId:result.operationId,resultRef:receipt.resultRef});
   }
  : null;
 // Recovery is READ ONLY and uses the original D6 recover() operation.
 // Original Agent/T3 owns the accepted Result reference and its operationId.
 // An already committed Atlas Decision has advanced the native revision:
 // therefore recovery may bind an older source WorkRef to a CURRENT selected
 // project/work, but may never dispatch a new receive() or agent Task.
 const recoverSelectedResult=typeof currentAgentContext==="function"&&
  typeof recoverOriginalAcceptedResult==="function"
  ? async({projectId,workId}={})=>{
    if(isHostActive()!==true)throw Error("ATLAS_T3_HOST_DISPOSED");
    const context=await currentAgentContext();
    if(isHostActive()!==true||!context||typeof context!=="object")
     throw Error("ATLAS_T3_AGENT_CONTEXT_UNAVAILABLE");
    const saved=await store.readSaved();
    const current=createAtlasSavedRef(saved.snapshot,{projectId,workId},
     {persisted:true,dirty:false});
    const projectRight=await authorizeAtlasProjectRead({workRef:current,context,
      purpose:"atlas.work.result.recovery"});
    if(projectRight===false)
     throw Object.assign(Error("ATLAS_T3_PROJECT_READ_NOT_AUTHORIZED"),
      {code:"ATLAS_T3_PROJECT_READ_NOT_AUTHORIZED",outcome:"DENIED"});
    if(projectRight!==true)
     throw Error("ATLAS_T3_PROJECT_READ_NOT_AUTHORIZED");
    if(isHostActive()!==true)throw Error("ATLAS_T3_HOST_DISPOSED");
    const result=await recoverOriginalAcceptedResult({projectId,workId,context});
    if(isHostActive()!==true)throw Error("ATLAS_T3_HOST_DISPOSED");
    if(result?.status==="OUTCOME_UNKNOWN"||result?.status==="OPERATION_IN_PROGRESS")
     return Object.freeze({status:result.status,workRef:current});
    if(result?.status!=="OWNER_READBACK_CONFIRMED"||
       result.recipientId!==atlas.recipientId||
       typeof result.operationId!=="string"||
       typeof result.resultRef!=="string"||!result.reference)
     throw Error("ATLAS_T3_ORIGINAL_D6_RECOVERY_UNVERIFIED");
    const receipt=await atlas.receipt(result.operationId);
    const readback=await atlas.readback(result.operationId);
    const sameSource=(a,b)=>!!a&&!!b&&
     ["workspace_id","object_id","schema_id","revision"].every(k=>a[k]===b[k]);
    if(receipt?.state!=="COMMITTED"||readback?.state!=="PERSISTED"||
       receipt.operationId!==result.operationId||
       receipt.resultRef!==result.resultRef||
       readback.resultRef!==receipt.resultRef||
       !sameSource(receipt.reference,result.reference)||
       !sameSource(readback.reference,result.reference))
     throw Error("ATLAS_T3_ORIGINAL_RESULT_READBACK_UNVERIFIED");
    const accepted=await readOriginalAgentAccepted(result.reference);
    if(isHostActive()!==true)throw Error("ATLAS_T3_HOST_DISPOSED");
    if(accepted?.acceptanceKind!=="HUMAN_ACCEPTED_DRAFT"||
       accepted.readOnly!==true||
       accepted.workRef?.projectId!==current.projectId||
       accepted.workRef?.workId!==current.workId||
       !sameSource(accepted.sourceObjectRef,result.reference))
     throw Error("ATLAS_T3_SELECTED_WORK_RESULT_MISMATCH");
    return Object.freeze({status:"OWNER_READBACK_CONFIRMED",
     workRef:Object.freeze({projectId:current.projectId,workId:current.workId,
      revision:String(accepted.workRef.revision)}),
     operationId:result.operationId,resultRef:receipt.resultRef});
   }
  : null;
 // Planning is a separate optional native capability. Existing project read
 // or Result write grants never authorize portfolio-wide calculations.
 const planning=typeof authorizePlanningOperation==="function"&&typeof currentAgentContext==="function"
  ?createAtlasPlanningOwner({readSaved:store.readSaved,currentContext:currentAgentContext,
   authorize:authorizePlanningOperation,isHostActive,commitSaved:store.commitSaved,
   confirmCombinedDraft:confirmCombinedPlanningDraft,canSaveExternalDraft}):null;
 return Object.freeze({issueTask:agent.issue,
  ...(planning?{planning}:{}),
  ...(issueSelectedWork?{issueSelectedWork}:{}),
  ...(publication?{publishSelectedResult:publication.publishSelected,
   recoverSelectedPublication:publication.recoverSelected}:{}),
  ...(continueSelectedResult?{continueSelectedResult}:{}),
  ...(recoverSelectedResult?{recoverSelectedResult}:{}),recipient:atlas});
}
