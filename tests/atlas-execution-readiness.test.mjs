import test from "node:test";
import assert from "node:assert/strict";
import {empty,createProject,editProject,createItem,editItem,serialize,connect} from "../src/core.mjs";
import {addPortfolioLink} from "../src/portfolio.mjs";
import {planChange,decideChange} from "../src/trace.mjs";
import {setPlanWork} from "../src/plan-amendment.mjs";
import {forecastProjectExecution} from "../src/execution-forecast.mjs";
import {compareExecutionRecovery} from "../src/execution-recovery.mjs";
import {createAtlasT3OriginalSourceSelection} from "../desktop/src/atlas-t3-original-source-selection.mjs";

function fixture(){
 const p=createProject(empty(),{name:"Assembly"});
 let s=editProject(p.state,p.id,{startDate:"2026-11-23",dueDate:"2026-12-05"});
 const a=createItem(s,p.id,{title:"Supply"}),b=createItem(a.state,p.id,{title:"Assembly"}),c=createItem(b.state,p.id,{title:"Documentation"});
 s=editItem(c.state,p.id,a.id,{actualStartDate:"2026-11-23",actualFinishDate:"2026-11-26",state:"done",dueDate:"2026-11-25"});
 s=editItem(s,p.id,b.id,{estimateDays:3,dueDate:"2026-11-29"});
 s=editItem(s,p.id,c.id,{estimateDays:1});
 s=connect(s,p.id,a.id,b.id);
 return {s,p:p.id,a:a.id,b:b.id,c:c.id};
}
const options={asOf:"2026-11-27",usePlanForUnstarted:true};
test("Readiness distinguishes recorded lateness, residual lateness, absent deadline and unassessed resources",()=>{
 const f=fixture(),raw=serialize(f.s),v=forecastProjectExecution(f.s,f.p,options),r=v.readiness;
 assert.equal(v.available,true);assert.equal(v.finish,"2026-11-30");
 assert.equal(r.calendar,"WITHIN_DEADLINE");assert.equal(r.resources,"NOT_ASSESSED");assert.equal(r.downstream,"NO_DEPENDENTS");
 assert.deepEqual(r.workDeadlines,{withDeadline:2,assessed:2,lateRecorded:1,lateProjected:1,unknown:0,withoutDeadline:1});
 assert.equal(r.acceptanceConfirmed,false);assert.equal(r.review,true);
 assert.equal(v.rows.find(w=>w.id===f.a).deadlineSlipDays,1);
 assert.equal(v.rows.find(w=>w.id===f.b).deadlineSlipDays,1);
 assert.equal(v.rows.find(w=>w.id===f.c).deadlineSlipDays,null);
 const unavailable=forecastProjectExecution(f.s,f.p,{asOf:options.asOf});
 assert.equal(unavailable.available,false);assert.equal(unavailable.readiness.calendar,"UNAVAILABLE");
 assert.equal(unavailable.readiness.workDeadlines.unknown,1);
 assert.equal(unavailable.readiness.workDeadlines.lateRecorded,1);
 assert.equal(serialize(f.s),raw);
});
test("Pending approved changes and upstream delivery remain separate conditional questions",()=>{
 const f=fixture(),up=createProject(f.s,{name:"Shipment"}),down=createProject(up.state,{name:"Delivery"});
 let s=editProject(down.state,up.id,{startDate:"2026-11-23"});s=editProject(s,down.id,{startDate:"2026-11-23"});
 const u=createItem(s,up.id,{title:"Ship"}),d=createItem(u.state,down.id,{title:"Receive"});
 s=editItem(d.state,up.id,u.id,{estimateDays:1});s=editItem(s,down.id,d.id,{estimateDays:1});
 s=addPortfolioLink(s,{from:up.id,to:f.p});s=addPortfolioLink(s,{from:f.p,to:down.id});
 const change=planChange(s,f.p,{title:"Shorten assembly"});
 s=setPlanWork(change.state,f.p,change.id,{itemId:f.b,estimateDays:2}).state;
 s=decideChange(s,f.p,change.id,{status:"approved",rationale:"Review the shorter assembly."}).state;
 const v=forecastProjectExecution(s,f.p,{...options,includeResources:true,includePortfolioImpact:true});
 assert.equal(v.available,true);assert.equal(v.readiness.dependencies.direct,1);
 assert.equal(v.readiness.dependencies.plannedReady,"2026-11-24");
 assert.equal(v.readiness.changes.pending,1);assert.equal(v.readiness.resources,"INCOMPLETE");
 assert.equal(v.readiness.acceptanceConfirmed,false);
 const c=compareExecutionRecovery(s,f.p,options,[change.id]).options[0];
 assert.equal(c.valid,true,c.reason);assert.equal(c.workDeadlines.before.lateProjected,1);
 assert.equal(c.workDeadlines.after.lateProjected,0);assert.equal(c.workDeadlines.resolved,1);
 assert.equal(c.workDeadlines.after.lateRecorded,1);
});
test("Recorded-only completion is not accepted delivery and never invents future capacity",()=>{
 const f=fixture();let s=editItem(f.s,f.p,f.b,{actualFinishDate:"2026-11-27"});
 s=editItem(s,f.p,f.c,{actualFinishDate:"2026-11-27"});
 const v=forecastProjectExecution(s,f.p,{...options,includeResources:true});
 assert.equal(v.kind,"recorded_only");assert.equal(v.readiness.resources,"NO_REMAINING");
 assert.equal(v.readiness.acceptanceConfirmed,false);assert.equal(v.resourceAssessment,null);
});
test("T3 selection rejects missing or coercible source identifiers before reading the original owner",async()=>{
 const requested={projectId:"p",workId:"w",revision:"1"},source={workspace_id:"ws",object_id:"object",schema_id:"schema",revision:1};
 for(const bad of [{...source,object_id:undefined},{...source,workspace_id:123},{...source,schema_id:null}]){
  let calls=0;
  const owner=createAtlasT3OriginalSourceSelection({isHostActive:()=>true,
   originalAgent:{selectAcceptedForWork:async()=>({acceptanceKind:"HUMAN_ACCEPTED_DRAFT",readOnly:true,workRef:requested,sourceObjectRef:bad})},
   originalT3:{preview:async()=>{calls++;return {}},continueSelected:async()=>{calls++},recover:async()=>{calls++}}
  });
  await assert.rejects(owner.continueOriginalAcceptedResult({workRef:requested,context:{}}),{code:"ATLAS_T3_INSTALLED_SOURCE_REF_INVALID"});
  await assert.rejects(owner.recoverOriginalAcceptedResult({...requested,context:{}}),{code:"ATLAS_T3_INSTALLED_SOURCE_REF_INVALID"});
  assert.equal(calls,0);
 }
});
