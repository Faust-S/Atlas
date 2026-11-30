// Run against an EXACT checkout of the original public T3 D6, not a
// copied/forked continuation. The Agent/Kernel/Exchange and Atlas native Store
// owners below are explicit test doubles. This is SOURCE interoperability,
// not proof of two installed applications or of a signed Agent .iwxa export.
import test from "node:test";
import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
import {verifyOriginalT3WorkingModule} from "../scripts/verify-original-t3-working-source.mjs";
import {empty,createProject,createItem,validate} from "../src/core.mjs";
import {createAtlasT3NativeRecipient,createAtlasT3AgentTaskSelection}
 from "../src/atlas-t3-native-recipient.mjs";
import {createAtlasT3DesktopStorePort}
 from "../desktop/src/atlas-t3-store-port.mjs";
import {createAtlasT3OriginalHostPorts}
 from "../desktop/src/atlas-t3-original-host-ports.mjs";
import {createAtlasT3OriginalSourceSelection}
 from "../desktop/src/atlas-t3-original-source-selection.mjs";
import {findConfirmedAtlasT3Decision}
 from "../src/atlas-t3-confirmed-projection.mjs";

const source=process.env.ATLAS_T3_ORIGINAL_D6_MODULE;
if(!source)throw new Error("Original T3 D6 source path is required");
const exactSource=verifyOriginalT3WorkingModule(source,
 "packages/t3-core/src/t3/native-result-continuation.mjs");
const {createTrustedNativeContinuation} = await import(pathToFileURL(exactSource).href);

test("Original T3 signed Result -> native Atlas decision -> cold double readback, with no repeat",async()=>{
 let snapshot=empty(),generation="native:0",nativeWrites=0,denied=false,sourceRev=2;
 let nativeReceiptOutage=false,denyApply=false,denyReadback=false,
  denyNativeCommit=false;
 const p=createProject(snapshot,{name:"Real enterprise workspace",type:"engineering"});
 snapshot=p.state;
 const w=createItem(snapshot,p.id,{title:"Documented equipment installation"});
 snapshot=w.state;
 const ref={projectId:p.id,workId:w.id,revision:String(snapshot.revision)};
 const selection=createAtlasT3AgentTaskSelection({
  readSaved:async()=>({snapshot,generation}),
  isHostActive:()=>true,
  authorizeProjectRead:async()=>true,
  findOriginalAgentTask:async({workRef})=>({status:"NOT_FOUND_CONFIRMED",
   projectId:workRef.projectId,workId:workRef.workId,sourceRevision:workRef.revision}),
  issueOriginalAgentTask:async({workRef})=>({taskId:"TASK:original-1",
   projectId:workRef.projectId,workId:workRef.workId,sourceRevision:workRef.revision}),
  readOriginalAgentTask:async taskId=>({status:"PERSISTED",taskId,
   projectId:ref.projectId,workId:ref.workId,sourceRevision:ref.revision})
 });
 const issued=await selection.issue(p.id,w.id,{workspaceId:"agent:personal"});
 assert.equal(issued.workRef.revision,ref.revision);
 const originalRef={workspace_id:"ws:personal",object_id:"result:accepted-1",
  schema_id:"iwxa.result",revision:2};
 const commands=[];
 const originalStore=createAtlasT3DesktopStorePort({
  authorizeCommand:async command=>["atlas_open","atlas_commit"].includes(command)&&
    !(denyNativeCommit&&command==="atlas_commit"),
  invoke:async(command,args)=>{
   commands.push(command);
   if(command==="atlas_open")
    return {snapshot:structuredClone(snapshot),generation,needsConfirmation:false};
   if(command==="atlas_commit"){
    if(args.expectedGeneration!==generation)
     throw Error("ORIGINAL_NATIVE_CAS_STALE");
    validate(args.snapshot);snapshot=structuredClone(args.snapshot);
    generation="native:"+(++nativeWrites);
    return {generation,revision:snapshot.revision};
   }
   throw Error("No alternative native persistence");
  }
 });
 const nativeOpts={
  recipientId:"iwxa.atlas",
  isHostActive:()=>true,
  readSaved:originalStore.readSaved,
  commitSaved:originalStore.commitSaved,
  readOriginalAgentAccepted:async()=>({
   acceptanceKind:"HUMAN_ACCEPTED_DRAFT",readOnly:true,
   taskId:issued.taskId,resultId:"RESULT:original-1",
   acceptedDigest:"a".repeat(64),archiveSha256:"b".repeat(64),
   workRef:issued.workRef,sourceObjectRef:originalRef
  }),
  readOriginalExchangeReceipt:async({sourceObjectRef,taskId,resultId,archiveSha256,recipientId})=>({
   status:"VERIFIED",taskId,resultId,archiveSha256,recipientId,
   originalSignatureVerified:true,archiveBytesVerified:true,
   originalManifestVerified:true,disclosureScope:"ORIGINAL_RESULT_ONLY",
   selectedSourceObjectRef:sourceObjectRef
  }),
  verifyAtlasWrite:async({operationId,recipientId,workRef,action})=>({
   allowed:!denied&&!(denyApply&&action==="atlas.work.result.apply")&&
    !(denyReadback&&action==="atlas.work.result.readback"),
   operationId,recipientId,projectId:workRef.projectId,
   workId:workRef.workId,revision:workRef.revision
  })
 };
 const workspace={workspace_id:originalRef.workspace_id,deleted_at:null};
 const currentWorkspace={get:()=>workspace,subscribe:()=>()=>{}};
 const context={kind:"PERSONAL",context_id:"ctx:personal",actor_id:"actor:owner",
   principal_id:"actor:owner",role_id:"role:owner",grant_id:"grant:owner",
   realm_id:"realm:local",audience:"service:atlas",resource:"ws:personal",
   purpose:"read",workspace_id:"ws:personal",organization_id:null,scope_revision:1};
 const now=()=>new Date().toISOString(),later=()=>new Date(Date.now()+60000).toISOString();
 const access={
  currentContext:()=>context,actionFor:()=> "workspace.read",
  operationDigest:()=> "a".repeat(64),
  authorize:()=>({schema:"IWXA_T3_AUTHORIZATION_DECISION/1",
   allowed:!denied,outcome:denied?"DENIED":"PERMITTED",evidenceOnly:true,
   requestDigest:"b".repeat(64),policyDigest:"c".repeat(64),statusSequence:1,
   validUntil:later(),statusObservedAt:now(),evaluatedAt:now(),
   authorityPath:[{grantId:context.grant_id}]}),
  verifyDecisionBinding:()=>true
 };
 const kernel={sessionInfo:{contract_version:"1.3.0"},
  hasOperation:o=>o==="t1.getObject",
  async getObject(ws,id){return {object:{...originalRef,workspace_id:ws,
   object_id:id,revision:sourceRev,data:{result_id:"RESULT:original-1"},
   deleted:false},relations:{incoming:[],outgoing:[]}};}
 };
 let reviews=0;
 const make=({countConsent=true}={})=>{
  const originalRecipient=createAtlasT3NativeRecipient(nativeOpts);
  return createTrustedNativeContinuation({
   kernel,accessForRead:async()=>access,currentWorkspace,
   nativeOwner:{...originalRecipient,
    receipt:async operationId=>{
     if(nativeReceiptOutage)throw Error("ORIGINAL_ATLAS_RECEIPT_UNAVAILABLE");
     return originalRecipient.receipt(operationId);
    }},
   confirmHuman:async()=>{if(countConsent)reviews++;return true;},isHostActive:()=>true
  });
 };
 // Real original D6 must preserve the Atlas owner's verified pre-write
 // refusal instead of interpreting it as a lost native ACK.
 denyApply=true;
 const refusedD6=make({countConsent:false});
 await assert.rejects(refusedD6.continueSelected(originalRef),
  {code:"ATLAS_T3_PROJECT_WRITE_NOT_AUTHORIZED",outcome:"DENIED"});
 assert.equal(nativeWrites,0,"A denied original D6 Result cannot commit Atlas");
 denyApply=false;
 // A second ORIGINAL pre-command owner, the Atlas native authorizer,
 // also reports a definite DENIED before invoking atlas_commit. The
 // original signed D6 must preserve its code and prevent a write.
 denyNativeCommit=true;
 await assert.rejects(make({countConsent:false}).continueSelected(originalRef),
  {code:"ATLAS_T3_U05_WRITE_DENIED",outcome:"DENIED"});
 assert.equal(nativeWrites,0);
 denyNativeCommit=false;
 const originalD6=make();
 const preview=await originalD6.preview(originalRef);
 assert.equal(preview.status,"AVAILABLE");
 const selectedPurposes=[];
 const originalSelection=createAtlasT3OriginalSourceSelection({
  originalT3:originalD6,isHostActive:()=>true,
  originalAgent:{selectAcceptedForWork:async({purpose,projectId,workId})=>{
   selectedPurposes.push(purpose);
   assert.equal(projectId,p.id);
   assert.equal(workId,w.id);
   return nativeOpts.readOriginalAgentAccepted(originalRef);
  }}
 });
 const atlasHost=createAtlasT3OriginalHostPorts({
  invoke:async(command,args)=>{
   if(command==="atlas_open"){
    const native=await originalStore.readSaved();
    return {snapshot:native.snapshot,generation:native.generation,needsConfirmation:false};
   }
   if(command==="atlas_commit")
    return originalStore.commitSaved(args.expectedGeneration,args.snapshot);
   throw Error("No other native command");
  },
  authorizeCommand:async c=>["atlas_open","atlas_commit"].includes(c),
  authorizeAtlasProjectRead:async()=>true,
  isHostActive:()=>true,
  currentAgentContext:async()=>({workspaceId:"agent:personal"}),
  findOriginalAgentTask:async()=>({status:"PERSISTED",taskId:issued.taskId,
   projectId:ref.projectId,workId:ref.workId,sourceRevision:ref.revision}),
  issueOriginalAgentTask:async()=>{throw Error("Task already exists");},
  readOriginalAgentTask:async()=>({status:"PERSISTED",taskId:issued.taskId,
   projectId:ref.projectId,workId:ref.workId,sourceRevision:ref.revision}),
  ...nativeOpts,
  continueOriginalAcceptedResult:originalSelection.continueOriginalAcceptedResult,
  recoverOriginalAcceptedResult:originalSelection.recoverOriginalAcceptedResult
 });
 const result=await atlasHost.continueSelectedResult({projectId:p.id,workId:w.id});
 assert.deepEqual(result.workRef,ref);
 assert.equal(result.status,"OWNER_READBACK_CONFIRMED",JSON.stringify({
  status:result.status,reason:result.reason??null,operationId:result.operationId,
  savedRevision:snapshot.revision,decisions:snapshot.projects[0].decisions.length
 }));
 assert.equal(nativeWrites,1);
 assert.equal(reviews,1);
 assert.equal(selectedPurposes[0],"atlas.result.continue");
 const pSaved=snapshot.projects.find(row=>row.id===p.id);
 assert.equal(pSaved.decisions.length,1);
 assert.equal(pSaved.items.find(row=>row.id===w.id).state,"todo");
 const displayed=findConfirmedAtlasT3Decision(snapshot,{
  projectId:p.id,workId:w.id,operationId:result.operationId,
  resultRef:result.resultRef
 });
 assert.equal(displayed.taskId,issued.taskId);
 assert.equal(displayed.resultId,"RESULT:original-1");
 assert.equal(displayed.workId,w.id);
 const firstCold=make();
 assert.equal((await firstCold.preview(originalRef)).status,"RECOVER_ONLY");
 assert.equal((await firstCold.continueSelected(originalRef)).status,"OWNER_READBACK_CONFIRMED");
 const secondCold=make();
 assert.equal((await secondCold.recover(originalRef)).status,"OWNER_READBACK_CONFIRMED");
 const recoveredThroughAtlas=await atlasHost.recoverSelectedResult({
  projectId:p.id,workId:w.id});
 assert.equal(recoveredThroughAtlas.status,"OWNER_READBACK_CONFIRMED");
 assert.deepEqual(recoveredThroughAtlas.workRef,ref);
 assert.equal(recoveredThroughAtlas.resultRef,result.resultRef);
 assert.deepEqual(findConfirmedAtlasT3Decision(snapshot,{
  projectId:p.id,workId:w.id,operationId:recoveredThroughAtlas.operationId,
  resultRef:recoveredThroughAtlas.resultRef
 }),displayed);
 assert.ok(selectedPurposes.includes("atlas.result.recover"));
 assert.ok(snapshot.revision>Number(ref.revision));
 nativeReceiptOutage=true;
 const uncertain=await atlasHost.recoverSelectedResult({projectId:p.id,workId:w.id});
 assert.equal(uncertain.status,"OUTCOME_UNKNOWN");
 nativeReceiptOutage=false;
 assert.equal((await atlasHost.recoverSelectedResult({projectId:p.id,workId:w.id})).status,
  "OWNER_READBACK_CONFIRMED");
 assert.equal(nativeWrites,1);
 assert.equal(reviews,1);
 assert.equal(commands.filter(command=>command==="atlas_commit").length,1);
 // Once a Decision exists, current Atlas JIT readback refusal is definite.
 // The current ORIGINAL D6 must propagate it, not turn it into UNKNOWN.
 denyReadback=true;
 await assert.rejects(make().recover(originalRef),
  {code:"ATLAS_T3_PROJECT_WRITE_NOT_AUTHORIZED",outcome:"DENIED"});
 assert.equal(nativeWrites,1);
 denyReadback=false;
 assert.ok(commands.filter(command=>command==="atlas_open").length>=3);
 // Original T3 D1 authority revocation blocks subsequent signed read.
 denied=true;
 await assert.rejects(secondCold.continueSelected(originalRef),
  {code:"T3_ACCESS_NOT_PERMITTED"});
 await assert.rejects(atlasHost.recoverSelectedResult({projectId:p.id,workId:w.id}),
  {code:"T3_ACCESS_NOT_PERMITTED"});
 denied=false;
 sourceRev=3;
 await assert.rejects(secondCold.continueSelected(originalRef),
  {code:"T3_D6_STALE_OR_MISSING_REFERENCE"});
 assert.equal(nativeWrites,1);
});
