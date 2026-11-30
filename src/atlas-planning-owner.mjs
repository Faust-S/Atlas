// Native owner port for the existing Atlas models. No transport, planner,
// Task, Workflow, storage or grant issuer is implemented here.
import {validate} from "./core.mjs";
import {portfolioSchedule} from "./portfolio-schedule.mjs";
import {portfolioResources} from "./portfolio-resources.mjs";
import {forecastProjectExecution} from "./execution-forecast.mjs";
import {compareExecutionRecovery} from "./execution-recovery.mjs";
import {inspectResourceConflictResolution,compareResourceConflictResolution} from "./resource-conflict-resolution.mjs";
import {createCombinedExecutionAmendment} from "./plan-amendment.mjs";

export const ATLAS_PLANNING_OPERATIONS=Object.freeze([
 "portfolio.schedule","portfolio.resources","project.inspect","project.forecast",
 "project.recovery","resource.inspect","resource.compare"
]);
const fail=code=>{throw Object.assign(Error(code),{code});};
const deny=()=>{throw Object.assign(Error("ATLAS_PLANNING_NOT_AUTHORIZED"),{code:"ATLAS_PLANNING_NOT_AUTHORIZED",outcome:"DENIED"});};
const requireValue=(ok,code="ATLAS_PLANNING_INPUT_INVALID")=>{if(!ok)fail(code);};
const record=v=>v!==null&&typeof v==="object"&&!Array.isArray(v)&&
 (Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
function fields(v,required,optional=[]){
 requireValue(record(v)&&required.every(k=>Object.hasOwn(v,k))&&
  Object.keys(v).every(k=>required.includes(k)||optional.includes(k)));
 return v;
}
const id=v=>{requireValue(typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=256);return v;};
const isRevision=v=>typeof v==="string"&&/^(0|[1-9]\d*)$/.test(v)&&Number.isSafeInteger(Number(v));
const isGeneration=v=>typeof v==="string"&&v!=="none"&&v.length>0&&v.length<=256&&v.trim()===v;
const sourcePin=s=>{
 fields(s,["generation","revision"]);
 requireValue(isGeneration(s.generation)&&isRevision(s.revision));
 return {generation:s.generation,revision:s.revision};
};
const samePin=(a,b)=>a.generation===b.generation&&a.revision===b.revision;
// Native JSON object key order is not semantic (Rust and JS differ).
const canonical=v=>JSON.stringify(v,(_k,x)=>record(x)?
 Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const pin=head=>({generation:head.generation,revision:String(head.snapshot.revision)});
const project=(snapshot,projectId)=>{
 const p=snapshot.projects.find(p=>p.id===id(projectId));
 if(!p)fail("ATLAS_PLANNING_PROJECT_NOT_FOUND");
 return p;
};
function page(rows,input){
 const offset=input.offset??0,limit=input.limit??128;
 requireValue(Number.isSafeInteger(offset)&&offset>=0&&
  Number.isSafeInteger(limit)&&limit>=1&&limit<=512);
 return {total:rows.length,offset,rows:rows.slice(offset,offset+limit),
  nextOffset:offset+limit<rows.length?offset+limit:null};
}
function forecastOptions(v){
 fields(v,["asOf","remaining","usePlanForUnstarted","includePortfolioImpact","includeResources"]);
 requireValue(typeof v.asOf==="string"&&v.asOf.length===10&&Array.isArray(v.remaining)&&
  v.remaining.length<=10000&&["usePlanForUnstarted","includePortfolioImpact","includeResources"].every(k=>typeof v[k]==="boolean"));
 for(const r of v.remaining){
  fields(r,["workId"],["days","readyDate"]);id(r.workId);
  requireValue(r.days==null||Number.isSafeInteger(r.days));
  requireValue(r.readyDate==null||typeof r.readyDate==="string"&&r.readyDate.length===10);
 }
 return v;
}
function changes(v,combined){
 requireValue(Array.isArray(v)&&v.length>=1&&v.length<=2&&new Set(v).size===v.length&&
  typeof combined==="boolean"&&(!combined||v.length===2));
 v.forEach(id);return v;
}
function cleanSelection(v){
 fields(v,["focus","targetResourceIds","workDelayDays","projectDelayDays","allowSequence"],
  ["companion","additionalWorks","companionTargetResourceIds"]);
 const ref=r=>{fields(r,["projectId","workId"]);id(r.projectId);id(r.workId);};
 ref(v.focus);if(v.companion!=null)ref(v.companion);
 if(v.additionalWorks!==undefined){requireValue(Array.isArray(v.additionalWorks)&&v.additionalWorks.length<=2);v.additionalWorks.forEach(ref);}
 for(const k of ["targetResourceIds","companionTargetResourceIds"]){
  if(v[k]!==undefined){requireValue(Array.isArray(v[k])&&v[k].length<=3);v[k].forEach(id);}
 }
 return v;
}
// A wire response is JSON, never a JS Map/Set silently serialized to {}.
// Internal sourceStamp, full candidate snapshots and resource view caches
// are not returned. A large result is refused, never silently truncated.
function wire(v){
 const raw=JSON.stringify(v,(k,x)=>{
  if(["sourceStamp","candidate","view"].includes(k))return undefined;
  if(x instanceof Map)return Array.from(x.entries());
  if(x instanceof Set)return Array.from(x);
  return x;
 });
 requireValue(typeof raw==="string"&&new TextEncoder().encode(raw).length<=2*1024*1024,
  "ATLAS_PLANNING_RESPONSE_LIMIT");
 return JSON.parse(raw);
}
function requestCopy(request){
 const raw=JSON.stringify(request);
 requireValue(typeof raw==="string"&&new TextEncoder().encode(raw).length<=256*1024);
 return JSON.parse(raw);
}
function calculate(snapshot,operation,input){
 switch(operation){
  case "portfolio.schedule":{
   fields(input,[],["offset","limit"]);
   const r=portfolioSchedule(snapshot);
   return {...page(r.rows,input),totals:r.totals,warning:r.warning};
  }
  case "portfolio.resources":{
   fields(input,[],["offset","limit"]);
   const r=portfolioResources(snapshot);
   const rows=r.people.map(p=>({id:p.id,label:p.label,capacityPct:p.capacityPct,
    availableFrom:p.availableFrom,availableUntil:p.availableUntil,projectCount:p.projectCount,
    itemCount:p.itemCount,datedWork:p.datedWork,undatedWork:p.undatedWork,
    overloadDays:p.overloadDays,unavailableDays:p.unavailableDays}));
   return {...page(rows,input),totals:r.totals,warning:r.warning};
  }
  case "project.inspect":{
   fields(input,["projectId"],["offset","limit"]);
   const p=project(snapshot,input.projectId);
   const work=p.items.map(w=>({id:w.id,title:w.title,state:w.state,estimateDays:w.estimateDays??null,
    durationUnit:w.durationUnit??"elapsed_days",calendarBasis:w.calendarBasis??null,
    actualStartDate:w.actualStartDate??null,actualFinishDate:w.actualFinishDate??null,
    dueDate:w.dueDate??null,notBeforeDate:w.notBeforeDate??null,
    resourceId:w.resourceId??null,allocationPct:w.allocationPct??null,
    dependencies:p.dependencies.filter(d=>d.to===w.id).map(d=>d.from)}));
   return {projectId:p.id,name:p.name,status:p.status,
    startDate:p.startDate??null,dueDate:p.dueDate??null,work:page(work,input),
    proposals:(p.changes??[]).filter(c=>c.planAmendments?.length&&!c.planAppliedAt)
     .map(c=>({id:c.id,title:c.title,status:c.status,amendmentCount:c.planAmendments.length}))};
  }
  case "project.forecast":
   fields(input,["projectId","options"]);project(snapshot,input.projectId);
   return forecastProjectExecution(snapshot,input.projectId,forecastOptions(input.options));
  case "project.recovery":
   fields(input,["projectId","options","changeIds","includeCombined"]);project(snapshot,input.projectId);
   return compareExecutionRecovery(snapshot,input.projectId,forecastOptions(input.options),
    changes(input.changeIds,input.includeCombined),{includeCombined:input.includeCombined});
  case "resource.inspect":
   fields(input,["resourceId"]);return inspectResourceConflictResolution(snapshot,id(input.resourceId));
  case "resource.compare":
   fields(input,["resourceId","selection"]);return compareResourceConflictResolution(snapshot,id(input.resourceId),cleanSelection(input.selection));
  default:fail("ATLAS_PLANNING_OPERATION_UNSUPPORTED");
 }
}

/**
 * Only the original trusted Host constructs this owner. authorize is a
 * repeatable, current rights check, not a UI flag or one-shot consent.
 * All seven operations require portfolio scope: even one project's forecast
 * depends on shared resources and external predecessors.
 */
export function createAtlasPlanningOwner({readSaved,currentContext,authorize,isHostActive,
 commitSaved,confirmCombinedDraft,canSaveExternalDraft}={}){
 requireValue([readSaved,currentContext,authorize,isHostActive].every(f=>typeof f==="function"),
  "ATLAS_PLANNING_HOST_REQUIRED");
 const active=()=>requireValue(isHostActive()===true,"ATLAS_PLANNING_HOST_INACTIVE");
 async function context(){
  active();const value=await currentContext();active();
  requireValue(record(value)&&Object.keys(value).length>0,"ATLAS_PLANNING_CONTEXT_REQUIRED");
  const copied=structuredClone(value);
  requireValue(typeof canonical(copied)==="string","ATLAS_PLANNING_CONTEXT_REQUIRED");
  return copied;
 }
 async function current(expected){
  requireValue(canonical(await context())===canonical(expected),"ATLAS_PLANNING_CONTEXT_CHANGED");
 }
 async function allowed(operation,source,input,ctx){
  active();
  const result=await authorize({operation,scope:"portfolio",source:source?structuredClone(source):null,
   input:structuredClone(input),context:structuredClone(ctx)});
  if(result!==true)deny();
  await current(ctx);
 }
 async function load(){
  active();const head=await readSaved();active();
  requireValue(head&&isGeneration(head.generation)&&head.needs_confirmation!==true&&head.needsConfirmation!==true,
   "ATLAS_PLANNING_SAVED_HEAD_REQUIRED");
  validate(head.snapshot);
  return {generation:head.generation,snapshot:structuredClone(head.snapshot)};
 }
 function exact(head,source){
  requireValue(samePin(pin(head),source),"ATLAS_PLANNING_SOURCE_CHANGED");
 }
 async function unchanged(before,ctx){
  const after=await load();exact(after,pin(before));
  requireValue(canonical(after.snapshot)===canonical(before.snapshot),"ATLAS_PLANNING_HEAD_INCONSISTENT");
  await current(ctx);
 }
 async function readHead(){
  const ctx=await context();
  await allowed("portfolio.head",null,{},ctx);
  const before=await load(),source=pin(before);
  await allowed("portfolio.head",source,{},ctx);
  await unchanged(before,ctx);
  return {owner:"iwxa.atlas",source,operations:[...ATLAS_PLANNING_OPERATIONS],
   draftAvailable:writeAvailable};
 }
 async function run(raw){
  const r=fields(requestCopy(raw),["operation","source","input"]);
  requireValue(ATLAS_PLANNING_OPERATIONS.includes(r.operation),"ATLAS_PLANNING_OPERATION_UNSUPPORTED");
  const source=sourcePin(r.source),ctx=await context();
  await allowed(r.operation,source,r.input,ctx);
  const before=await load();exact(before,source);
  const value=wire(calculate(before.snapshot,r.operation,r.input));
  await allowed(r.operation,source,r.input,ctx);
  await unchanged(before,ctx);
  return {owner:"iwxa.atlas",operation:r.operation,source,
   input:r.input,status:"CALCULATED",readOnly:true,acceptanceConfirmed:false,value};
 }
 const writeAvailable=[commitSaved,confirmCombinedDraft,canSaveExternalDraft].every(f=>typeof f==="function");
 let saving=false;
 // This is NOT a model-callable read operation. The native Host invokes it
 // only for the explicit user action and supplies confirmation for the exact
 // recomputed proposal. Normal Atlas approval and application stay separate.
 async function saveCombinedDraft(raw){
  requireValue(writeAvailable,"ATLAS_PLANNING_DRAFT_OWNER_REQUIRED");
  requireValue(!saving,"ATLAS_PLANNING_DRAFT_IN_PROGRESS");
  saving=true;
  try{
   const r=fields(requestCopy(raw),["source","input"]),source=sourcePin(r.source);
   const input=fields(r.input,["projectId","options","changeIds","title","rationale"]);
   id(input.projectId);forecastOptions(input.options);changes(input.changeIds,true);
   requireValue(typeof input.title==="string"&&input.title.trim().length>0&&input.title.length<=240&&
    typeof input.rationale==="string"&&input.rationale.trim().length>=8&&input.rationale.length<=2000);
   const operation="project.combined.draft",ctx=await context();
   await allowed(operation,source,input,ctx);
   const before=await load();exact(before,source);project(before.snapshot,input.projectId);
   const comparison=compareExecutionRecovery(before.snapshot,input.projectId,input.options,input.changeIds,{includeCombined:true});
   requireValue(comparison.combined?.valid===true,"ATLAS_PLANNING_COMBINED_NOT_AVAILABLE");
   const draft=createCombinedExecutionAmendment(before.snapshot,input.projectId,input.changeIds,
    {title:input.title,rationale:input.rationale});
   const change=project(draft.state,input.projectId).changes.find(c=>c.id===draft.changeId);
   requireValue(change?.status==="proposed"&&!change.planAppliedAt&&change.planAmendments?.length>0,
    "ATLAS_PLANNING_DRAFT_INVALID");
   const proposal=wire({source,input,comparison:comparison.combined,change});
   if(await confirmCombinedDraft(structuredClone(proposal))!==true)return {status:"USER_CANCELLED",source};
   await allowed(operation,source,input,ctx);
   await unchanged(before,ctx);
   requireValue(await canSaveExternalDraft({source:structuredClone(source),context:structuredClone(ctx)})===true,
    "ATLAS_PLANNING_DIRTY_OR_UNAVAILABLE");
   // Recheck context and head after asynchronous consent/dirty checks.
   await current(ctx);await unchanged(before,ctx);
   let receipt=null;
   try{receipt=await commitSaved(before.generation,draft.state);}
   catch(error){if(error?.outcome==="DENIED")throw error;}
   // Once a native write was attempted, no retries. Read back exact proposed
   // revision, generation and complete candidate, even if its ACK was lost.
   try{
    await current(ctx);
    const observed=await load(),saved=pin(observed);
    if(saved.generation!==source.generation&&
     (!receipt||receipt.generation===saved.generation)&&
     canonical(observed.snapshot)===canonical(draft.state)){
     await allowed("project.inspect",saved,{projectId:input.projectId},ctx);
     await unchanged(observed,ctx);
     return {status:"DRAFT_SAVED",owner:"iwxa.atlas",source,saved,
      projectId:input.projectId,changeId:draft.changeId,approved:false,applied:false};
    }
   }catch{/* the native write may already have committed */}
   return {status:"OUTCOME_UNKNOWN",source};
  }finally{saving=false;}
 }
 return Object.freeze({readHead,run,...(writeAvailable?{saveCombinedDraft}:{})});
}
