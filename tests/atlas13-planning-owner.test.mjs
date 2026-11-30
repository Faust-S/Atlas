import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {empty,createProject,editProject,createItem,editItem,connect,serialize} from "../src/core.mjs";
import {planChange} from "../src/trace.mjs";
import {setPlanWork} from "../src/plan-amendment.mjs";
import {portfolioSchedule} from "../src/portfolio-schedule.mjs";
import {portfolioResources} from "../src/portfolio-resources.mjs";
import {forecastProjectExecution} from "../src/execution-forecast.mjs";
import {compareExecutionRecovery} from "../src/execution-recovery.mjs";
import {compareResourceConflictResolution} from "../src/resource-conflict-resolution.mjs";
import {fixture as conflictFixture,choice} from "./fixtures/atlas12-resource-conflict-resolution.mjs";
import {createAtlasPlanningOwner,calculateAtlasPlanning,ATLAS_PLANNING_OPERATIONS} from "../src/atlas-planning-owner.mjs";

function fixture(){
 const p=createProject(empty(),{name:"Engineering",type:"engineering"});
 let s=editProject(p.state,p.id,{startDate:"2026-12-01",dueDate:"2026-12-12"});
 const a=createItem(s,p.id,{title:"Prepare"}),b=createItem(a.state,p.id,{title:"Assemble"});
 s=editItem(b.state,p.id,a.id,{estimateDays:6});s=editItem(s,p.id,b.id,{estimateDays:6});s=connect(s,p.id,a.id,b.id);
 const q=planChange(s,p.id,{title:"Shorten preparation"});s=setPlanWork(q.state,p.id,q.id,{itemId:a.id,estimateDays:4}).state;
 const r=planChange(s,p.id,{title:"Shorten assembly"});s=setPlanWork(r.state,p.id,r.id,{itemId:b.id,estimateDays:4}).state;
 return {s,p:p.id,ids:[q.id,r.id],work:[a.id,b.id],options:{asOf:"2026-12-01",remaining:[],usePlanForUnstarted:true,includePortfolioImpact:true,includeResources:false}};
}
function owner(snapshot,overrides={}){
 let head={generation:"g1",snapshot},context={workspaceId:"personal",contextEpoch:"1"},writes=0,reads=0;
 const auth=[];
 const options={readSaved:async()=>{reads++;return structuredClone(head);},currentContext:async()=>structuredClone(context),isHostActive:()=>true,
  authorize:async r=>{auth.push(r);return true;},...overrides};
 return {port:createAtlasPlanningOwner(options),auth,setHead:s=>{head={generation:"g2",snapshot:s};},setContext:c=>{context=c;},
  source:()=>({generation:head.generation,revision:String(head.snapshot.revision)}),reads:()=>reads,writes:()=>writes,
  store:async(g,s)=>{writes++;assert.equal(g,head.generation);head={generation:"g2",snapshot:structuredClone(s)};return {generation:"g2"};},current:()=>head.snapshot};
}
const call=(h,operation,input)=>h.port.run({operation,source:h.source(),input});
test("Owner runs original calendar and forecast; native snapshot stays identical",async()=>{
 const f=fixture(),h=owner(f.s),raw=serialize(f.s);
 const head=await h.port.readHead();assert.deepEqual(head.source,h.source());assert.deepEqual(head.operations,ATLAS_PLANNING_OPERATIONS);assert.equal(head.draftAvailable,false);
 const cal=await call(h,"portfolio.schedule",{limit:1});assert.deepEqual(cal.value.rows,portfolioSchedule(f.s).rows.slice(0,1));assert.deepEqual(cal.value.totals,portfolioSchedule(f.s).totals);
 const forecast=await call(h,"project.forecast",{projectId:f.p,options:f.options});assert.equal(forecast.value.finish,forecastProjectExecution(f.s,f.p,f.options).finish);
 assert.equal(forecast.acceptanceConfirmed,false);assert.equal(forecast.readOnly,true);assert.equal(serialize(f.s),raw);assert.ok(h.auth.every(x=>x.scope==="portfolio"));assert.equal(typeof h.port.saveCombinedDraft,"undefined");
});
test("Inspection, resources and recovery are native calculations with no candidate snapshot",async()=>{
 const f=fixture(),h=owner(f.s),p=await call(h,"project.inspect",{projectId:f.p,limit:1});
 assert.equal(p.value.work.total,2);assert.equal(p.value.work.nextOffset,1);assert.deepEqual(p.value.proposals.map(x=>x.id),f.ids);
 assert.deepEqual((await call(h,"project.inspect",{projectId:f.p,offset:1,limit:1})).value.work.rows[0].dependencies,[f.work[0]]);
 assert.deepEqual((await call(h,"portfolio.resources",{})).value.totals,portfolioResources(f.s).totals);
 const input={projectId:f.p,options:f.options,changeIds:f.ids,includeCombined:true},result=await call(h,"project.recovery",input);
 const expected=compareExecutionRecovery(f.s,f.p,f.options,f.ids,{includeCombined:true});assert.equal(expected.combined.valid,true,expected.combined.reason);
 assert.equal(result.value.combined.afterFinish,expected.combined.afterFinish);assert.ok(!Object.hasOwn(result.value.combined,"candidate"));
});
test("Conflict alternatives use the original model without exporting the serialized source stamp",async()=>{
 const f=conflictFixture(),h=owner(f.snapshot),input={resourceId:f.resourceId,selection:choice(f)};
 assert.equal((await call(h,"resource.inspect",{resourceId:f.resourceId})).value.resourceId,f.resourceId);
 const r=await call(h,"resource.compare",input),expected=compareResourceConflictResolution(f.snapshot,f.resourceId,input.selection);
 assert.equal(r.value.options.length,expected.options.length);assert.equal(r.value.options.find(x=>x.id==="assignment").source.after.overloadDays,expected.options.find(x=>x.id==="assignment").source.after.overloadDays);assert.equal(Object.hasOwn(r.value,"sourceStamp"),false);
});
test("No authorization means no read; forged context or unknown verb is rejected",async()=>{
 const f=fixture(),h=owner(f.s,{authorize:async()=>false});await assert.rejects(call(h,"portfolio.schedule",{}),{code:"ATLAS_PLANNING_NOT_AUTHORIZED"});assert.equal(h.reads(),0);
 await assert.rejects(h.port.run({operation:"atlas_commit",source:h.source(),input:{}}),{code:"ATLAS_PLANNING_OPERATION_UNSUPPORTED"});
 const ok=owner(f.s);await assert.rejects(ok.port.run({operation:"portfolio.schedule",source:ok.source(),input:{},context:{admin:true}}),{code:"ATLAS_PLANNING_INPUT_INVALID"});
});
test("Stale generation, changed context and recovery never release a calculation",async()=>{
 const f=fixture(),h=owner(f.s),old=h.source();h.setHead(editProject(f.s,f.p,{name:"Changed"}));
 await assert.rejects(h.port.run({operation:"portfolio.schedule",source:old,input:{}}),{code:"ATLAS_PLANNING_SOURCE_CHANGED"});
 let n=0;const c=owner(f.s,{currentContext:async()=>({epoch:++n})});await assert.rejects(call(c,"portfolio.schedule",{}),{code:"ATLAS_PLANNING_CONTEXT_CHANGED"});
 const d=owner(f.s,{readSaved:async()=>({generation:"g1",snapshot:f.s,needsConfirmation:true})});await assert.rejects(call(d,"portfolio.schedule",{}),{code:"ATLAS_PLANNING_SAVED_HEAD_REQUIRED"});
});
test("A head change during a calculation and same-pin inconsistent data are refused",async()=>{
 const f=fixture(),changed=editProject(f.s,f.p,{name:"Changed"});let reads=0;
 const h=owner(f.s,{readSaved:async()=>++reads===1?{generation:"g1",snapshot:f.s}:{generation:"g2",snapshot:changed}});
 await assert.rejects(call(h,"portfolio.schedule",{}),{code:"ATLAS_PLANNING_SOURCE_CHANGED"});
 const bad=structuredClone(f.s);bad.projects[0].name="Other";reads=0;
 const b=owner(f.s,{readSaved:async()=>({generation:"g1",snapshot:++reads===1?f.s:bad})});await assert.rejects(call(b,"portfolio.schedule",{}),{code:"ATLAS_PLANNING_HEAD_INCONSISTENT"});
});
test("Forecast assumptions must be explicit and unknown fields fail",async()=>{
 const f=fixture(),h=owner(f.s);await assert.rejects(call(h,"project.forecast",{projectId:f.p,options:{asOf:"2026-12-01"}}),{code:"ATLAS_PLANNING_INPUT_INVALID"});
 await assert.rejects(call(h,"project.forecast",{projectId:f.p,options:{...f.options,remaining:[{workId:f.work[0],days:1,confirmed:true}]}}),{code:"ATLAS_PLANNING_INPUT_INVALID"});
 await assert.rejects(call(h,"portfolio.schedule",{limit:513}),{code:"ATLAS_PLANNING_INPUT_INVALID"});
});
function draftInput(h,f){return {source:h.source(),input:{projectId:f.p,options:f.options,changeIds:f.ids,title:"Combined",rationale:"Compare independent edits"}};}
function writable(f,{confirm=async()=>true,clean=true,loseAck=false,loseRead=false,changeDuringConsent=false,guard}={}){
 let h;h=owner(f.s,{commitSaved:async(g,s)=>{const receipt=await h.store(g,s);if(loseAck)throw Error("lost ACK");return receipt;},
  confirmCombinedDraft:async p=>{assert.equal(p.change.status,"proposed");assert.equal(p.comparison.valid,true);if(changeDuringConsent)h.setHead(editProject(f.s,f.p,{name:"Changed during consent"}));return confirm(p);},
  withExternalDraft:guard??(async(_scope,write)=>{if(clean)await write();}),
  ...(loseRead?{readSaved:async()=>{if(h.writes())throw Error("lost read");return {generation:"g1",snapshot:f.s};}}:{})});return h;
}
test("Explicit native confirmation saves only an ordinary proposed amendment under edit exclusion",async()=>{
 const f=fixture(),h=writable(f),r=await h.port.saveCombinedDraft(draftInput(h,f));assert.equal(r.status,"DRAFT_SAVED");assert.equal(h.writes(),1);assert.equal(r.approved,false);assert.equal(r.applied,false);
 const p=h.current().projects[0],old=f.s.projects[0];assert.deepEqual(p.items,old.items);assert.deepEqual(p.dependencies,old.dependencies);assert.deepEqual(p.changes.slice(0,-1),old.changes);
 const change=p.changes.find(x=>x.id===r.changeId);assert.equal(change.status,"proposed");assert.equal(change.planAmendments.length,2);
});
test("Cancellation, dirty UI or concurrent edits leave the native Store untouched",async()=>{
 const f=fixture(),a=writable(f,{confirm:async()=>false});assert.equal((await a.port.saveCombinedDraft(draftInput(a,f))).status,"USER_CANCELLED");assert.equal(a.writes(),0);
 const b=writable(f,{clean:false});await assert.rejects(b.port.saveCombinedDraft(draftInput(b,f)),{code:"ATLAS_PLANNING_DIRTY_OR_UNAVAILABLE"});assert.equal(b.writes(),0);
 const c=writable(f,{changeDuringConsent:true});await assert.rejects(c.port.saveCombinedDraft(draftInput(c,f)),{code:"ATLAS_PLANNING_SOURCE_CHANGED"});assert.equal(c.writes(),0);
});
test("Lost acknowledgement is read back; unavailable readback is neither success nor replay",async()=>{
 const f=fixture(),a=writable(f,{loseAck:true});assert.equal((await a.port.saveCombinedDraft(draftInput(a,f))).status,"DRAFT_SAVED");assert.equal(a.writes(),1);
 const b=writable(f,{loseAck:true,loseRead:true}),r=await b.port.saveCombinedDraft(draftInput(b,f));assert.equal(r.status,"OUTCOME_UNKNOWN");assert.equal(b.writes(),1);assert.equal(typeof r.changeId,"string");
});
test("The trusted exclusion callback is single-use and cannot be invoked after release",async()=>{
 const f=fixture();let delayed;const h=writable(f,{guard:async(_scope,write)=>{delayed=write;}});
 await assert.rejects(h.port.saveCombinedDraft(draftInput(h,f)),{code:"ATLAS_PLANNING_DIRTY_OR_UNAVAILABLE"});await assert.rejects(delayed(),{code:"ATLAS_PLANNING_DRAFT_GUARD_REUSED"});assert.equal(h.writes(),0);
 const old=owner(f.s,{commitSaved:async()=>{},confirmCombinedDraft:async()=>true,canSaveExternalDraft:async()=>true});assert.equal(old.port.saveCombinedDraft,undefined);
});
const hash=s=>createHash("sha256").update(s).digest("hex");
const cli=fileURLToPath(new URL("../scripts/atlas-planning-snapshot.mjs",import.meta.url));
const execute=r=>spawnSync(process.execPath,[cli],{input:JSON.stringify(r),encoding:"utf8",maxBuffer:4*1024*1024});
test("Archive computation invokes the same Atlas code and does not impersonate native head",()=>{
 const f=fixture(),snapshotText=serialize(f.s),input={projectId:f.p,options:f.options},operation="project.forecast";
 const request={snapshotText,snapshotSha256:hash(snapshotText),archiveSha256:"a".repeat(64),revision:String(f.s.revision),operation,input};
 const raw=execute(request);assert.equal(raw.status,0,raw.stderr);const r=JSON.parse(raw.stdout);
 assert.equal(r.mode,"VERIFIED_ARCHIVE_CALCULATION");assert.equal(r.liveNativeHead,false);assert.equal(r.readOnly,true);assert.equal(r.acceptanceConfirmed,false);
 assert.deepEqual(r.value,calculateAtlasPlanning(f.s,operation,input));assert.deepEqual(r.input,input);assert.equal(r.source.snapshotSha256,request.snapshotSha256);
 for(const invalid of [{...request,snapshotSha256:"b".repeat(64)},{...request,revision:"0"},{...request,operation:"project.combined.draft"},{...request,path:"any"}]){const v=execute(invalid);assert.equal(v.status,1);assert.equal(v.stdout,"");}
});
