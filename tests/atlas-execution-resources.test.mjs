import test from "node:test";
import assert from "node:assert/strict";
import {Worker} from "node:worker_threads";
import {empty,createProject,editProject,createItem,editItem,connect,createWorkCalendar,serialize} from "../src/core.mjs";
import {addPlanningResource,editPlanningResource} from "../src/resource-planning.mjs";
import {addPortfolioLink} from "../src/portfolio.mjs";
import {planChange} from "../src/trace.mjs";
import {setPlanWork} from "../src/plan-amendment.mjs";
import {portfolioResources,resourceLoadWindow,resourceConflictPeriods} from "../src/portfolio-resources.mjs";
import {forecastProjectExecution} from "../src/execution-forecast.mjs";
import {compareExecutionRecovery} from "../src/execution-recovery.mjs";

const asOf="2026-11-27";
function fixture(){
 const a=createProject(empty(),{name:"Assembly"}),b=createProject(a.state,{name:"Other commitments"});
 let s=editProject(b.state,a.id,{startDate:"2026-11-23",dueDate:"2026-12-02"});
 s=editProject(s,b.id,{startDate:asOf});
 const res=addPlanningResource(s,{label:"Crane",capacityPct:100,availableUntil:"2026-11-29"});
 const spare=addPlanningResource(res.state,{label:"Milestone-only resource"});
 const cal=createWorkCalendar(spare.state,{name:"Weekdays",weekdays:[1,2,3,4,5],excludedDates:[],additionalWorkingDates:[],source:{kind:"entered_by_user",reference:null}});
 const f=createItem(cal.state,a.id,{title:"Supply"}),w=createItem(f.state,a.id,{title:"Assembly"}),c=createItem(w.state,a.id,{title:"Check"}),z=createItem(c.state,a.id,{title:"Milestone"});
 s=editItem(z.state,a.id,f.id,{estimateDays:2,resourceId:res.id,actualStartDate:"2026-11-23",actualFinishDate:"2026-11-25",state:"done"});
 s=editItem(s,a.id,w.id,{estimateDays:4,durationUnit:"working_days",calendarBasis:{id:cal.id,version:1},
  resourceId:res.id,allocationPct:60,actualStartDate:"2026-11-25",state:"in_progress"});
 s=editItem(s,a.id,c.id,{estimateDays:1});
 s=editItem(s,a.id,z.id,{estimateDays:0,resourceId:spare.id});
 s=connect(s,a.id,f.id,w.id);s=connect(s,a.id,w.id,c.id);
 const other=createItem(s,b.id,{title:"Other booking"});s=editItem(other.state,b.id,other.id,{estimateDays:2,resourceId:res.id,allocationPct:60});
 return {s,a:a.id,b:b.id,res:res.id,spare:spare.id,f:f.id,w:w.id,c:c.id,z:z.id,other:other.id};
}
const options=f=>({asOf,usePlanForUnstarted:true,remaining:[{workId:f.w,days:2}],includeResources:true});
test("Exact residual calendar occupancy, capacity and availability reuse the original resource sweep",()=>{
 const f=fixture(),raw=serialize(f.s),v=forecastProjectExecution(f.s,f.a,options(f)),a=v.resourceAssessment;
 assert.equal(v.available,true);assert.equal(v.finish,"2026-12-02");
 assert.equal(a.available,true,a.reason);assert.equal(a.coverage,"CONFLICTS");
 assert.equal(a.totals.openWork,3);assert.equal(a.totals.positiveUnlinked,1);
 assert.equal(a.totals.conflictedWork,1);assert.equal(a.totals.overloadDays,1);assert.equal(a.totals.unavailableDays,1);
 assert.equal(a.background.known,1);assert.equal(a.background.unknown,0);
 assert.equal(a.view.people.length,1);assert.equal(a.view.byId.has(f.spare),false);
 const group=a.view.byId.get(f.res),detail=a.workRows.find(w=>w.workId===f.w);
 assert.equal(detail.overloadDays,1);assert.equal(detail.unavailableDays,1);
 assert.equal(a.workRows.find(w=>w.workId===f.z).overloadDays,null);
 assert.equal(a.workRows.find(w=>w.workId===f.c).overloadDays,null);
 assert.equal(a.view.work.some(w=>w.id===f.f),false);
 assert.deepEqual(resourceLoadWindow(group,{startDate:asOf,days:5}).cells.map(c=>c.loadPct),[120,60,0,60,0]);
 assert.deepEqual(resourceLoadWindow(group,{startDate:asOf,days:5}).cells.map(c=>c.kind),["overload","load","empty","unavailable","outside"]);
 const periods=resourceConflictPeriods(group,{focus:{projectId:f.a,workId:f.w}});
 assert.equal(periods.periodCount,2);assert.equal(periods.focusConflict.overloadDays,1);
 assert.equal(periods.focusConflict.unavailableDays,1);
 assert.equal(serialize(f.s),raw);
});
test("Overdue, blocked and recorded-only states in other projects are not false free capacity",()=>{
 const f=fixture();let s=editPlanningResource(f.s,f.res,{label:"Crane",capacityPct:200,availableUntil:null,availableFrom:null}).state;
 s=editItem(s,f.a,f.c,{resourceId:f.res,allocationPct:20});
 s=editProject(s,f.b,{startDate:"2026-11-23"});
 s=editItem(s,f.b,f.other,{estimateDays:1,allocationPct:20});
 const done=createItem(s,f.b,{title:"No recorded finish"});
 s=editItem(done.state,f.b,done.id,{estimateDays:1,state:"done",resourceId:f.res});
 const blocked=createItem(s,f.b,{title:"Blocked"});
 s=editItem(blocked.state,f.b,blocked.id,{estimateDays:2,state:"blocked",resourceId:f.res,notBeforeDate:asOf});
 const old=createItem(s,f.b,{title:"Recorded finished"});
 s=editItem(old.state,f.b,old.id,{estimateDays:1,resourceId:f.res,actualFinishDate:"2026-11-25"});
 const partial=createItem(s,f.b,{title:"Partial ongoing"});
 s=editItem(partial.state,f.b,partial.id,{estimateDays:6,resourceId:f.res,allocationPct:20,state:"in_progress",actualStartDate:"2026-11-23"});
 const a=forecastProjectExecution(s,f.a,options(f)).resourceAssessment;
 assert.equal(a.available,true,a.reason);assert.equal(a.coverage,"INCOMPLETE");
 assert.equal(a.totals.conflictedWork,0);assert.equal(a.totals.positiveUnlinked,0);
 assert.equal(a.background.works,4);assert.equal(a.background.unknown,3);assert.equal(a.background.known,1);assert.equal(a.background.needsReview,4);
 assert.equal(a.view.work.some(w=>w.id===old.id),false);
 const known=a.view.work.find(w=>w.id===partial.id);
 assert.equal(known.startDate,asOf);assert.equal(known.finishDate,"2026-11-29");assert.equal(known.estimateDays,2);
 assert.equal(known.needsReview,true);assert.equal(a.view.byId.get(f.res).undatedWork,3);
 assert.equal(a.view.work.find(w=>w.id===blocked.id).basis,"background_unknown");
 assert.deepEqual(resourceLoadWindow(a.view.byId.get(f.res),{startDate:asOf,days:4}).cells.map(c=>c.loadPct),[80,20,0,60]);
});
test("Dependent background bookings follow the conditional delivery boundary, not stale dates",()=>{
 const a=createProject(empty(),{name:"Source"}),b=createProject(a.state,{name:"Successor"});
 let s=editProject(b.state,a.id,{startDate:"2026-11-23"});s=editProject(s,b.id,{startDate:"2026-11-23"});
 const res=addPlanningResource(s,{label:"Shared"});
 const x=createItem(res.state,a.id,{title:"Source work"}),y=createItem(x.state,b.id,{title:"Dependent work"});
 s=editItem(y.state,a.id,x.id,{estimateDays:2,resourceId:res.id});s=editItem(s,b.id,y.id,{estimateDays:2,resourceId:res.id});
 s=addPortfolioLink(s,{from:a.id,to:b.id});
 const raw=serialize(s),v=forecastProjectExecution(s,a.id,{asOf,usePlanForUnstarted:true,includeResources:true,includePortfolioImpact:true});
 assert.equal(v.finish,"2026-11-29");assert.equal(v.portfolioImpact.rows[0].projectedStart,"2026-11-29");
 const coverage=v.resourceAssessment;
 assert.equal(coverage.available,true,coverage.reason);assert.equal(coverage.coverage,"NO_KNOWN_CONFLICTS");
 assert.equal(coverage.view.work.find(w=>w.id===y.id).startDate,"2026-11-29");
 assert.deepEqual(resourceLoadWindow(coverage.view.byId.get(res.id),{startDate:asOf,days:5}).cells.map(c=>c.loadPct),[100,100,100,100,0]);
 assert.equal(coverage.totals.conflictedWork,0);assert.equal(serialize(s),raw);
 const withoutImpact=forecastProjectExecution(s,a.id,{asOf,usePlanForUnstarted:true,includeResources:true});
 assert.equal(withoutImpact.portfolioImpact,null);assert.deepEqual(withoutImpact.resourceAssessment,coverage);
});
test("A resource-only ordinary proposal can remove a residual conflict absent from the ordinary plan",()=>{
 const p=createProject(empty(),{name:"Parallel works"});
 let s=editProject(p.state,p.id,{startDate:"2026-11-23",dueDate:"2026-12-03"});
 const a=addPlanningResource(s,{label:"A"}),b=addPlanningResource(a.state,{label:"B"});
 const x=createItem(b.state,p.id,{title:"Late work"}),y=createItem(x.state,p.id,{title:"Planned later"});
 s=editItem(y.state,p.id,x.id,{estimateDays:2,resourceId:a.id});
 s=editItem(s,p.id,y.id,{estimateDays:2,resourceId:a.id,notBeforeDate:"2026-11-26"});
 const proposal=planChange(s,p.id,{title:"Use the other resource"});
 s=setPlanWork(proposal.state,p.id,proposal.id,{itemId:y.id,estimateDays:2,resourceId:b.id}).state;
 const raw=serialize(s),o={asOf,usePlanForUnstarted:true,includeResources:true};
 assert.equal(portfolioResources(s).byId.get(a.id).overloadDays,0);
 const v=compareExecutionRecovery(s,p.id,o,[proposal.id]),opt=v.options[0];
 assert.equal(opt.valid,true,opt.reason);assert.equal(opt.advanceDays,0);
 assert.equal(opt.resourcePlan.conflictWorksBefore,0);assert.equal(opt.resourcePlan.conflictWorksAfter,0);
 assert.equal(opt.resourceExecution.available,true,opt.resourceExecution.reason);
 assert.equal(opt.resourceExecution.before.conflictedWork,2);assert.equal(opt.resourceExecution.after.conflictedWork,0);
 assert.equal(opt.resourceExecution.changes.cleared,2);assert.equal(opt.resourceExecution.afterCoverage,"NO_KNOWN_CONFLICTS");
 assert.equal(serialize(s),raw);
});
test("Unlinked positive residuals are incomplete, zero-day work does not consume capacity",()=>{
 const p=createProject(empty(),{name:"Unlinked"});let s=editProject(p.state,p.id,{startDate:asOf});
 const x=createItem(s,p.id,{title:"Unlinked"}),y=createItem(x.state,p.id,{title:"Milestone"});
 s=editItem(y.state,p.id,y.id,{estimateDays:0});
 const a=forecastProjectExecution(s,p.id,{asOf,usePlanForUnstarted:true,includeResources:true}).resourceAssessment;
 assert.equal(a.available,true);assert.equal(a.coverage,"INCOMPLETE");assert.equal(a.totals.positiveUnlinked,1);
 assert.equal(a.view.people.length,0);assert.equal(a.workRows.find(w=>w.workId===y.id).remainingDays,0);
 assert.equal(forecastProjectExecution(s,p.id,{asOf,usePlanForUnstarted:true}).resourceAssessment,null);
 assert.throws(()=>forecastProjectExecution(s,p.id,{asOf,usePlanForUnstarted:true,includeResources:"yes"}));
});
test("Actual isolated Worker returns the full conditional resource view with Maps and exact intervals",async()=>{
 const f=fixture(),raw=serialize(f.s),o=options(f),expected=forecastProjectExecution(f.s,f.a,o);
 const worker=new Worker(new URL("./fixtures/atlas-planning-node-worker.mjs",import.meta.url));
 try{
  const reply=await new Promise((resolve,reject)=>{
   worker.once("error",reject);worker.once("message",resolve);
   worker.postMessage({kind:"project-execution",requestId:81,snapshot:f.s,projectId:f.a,options:o});
  });
  assert.equal(reply.requestId,81);assert.equal(reply.ok,true);assert.deepEqual(reply.value,expected);
  assert.equal(serialize(f.s),raw);
 }finally{await worker.terminate()}
});
