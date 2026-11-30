import test from "node:test";
import assert from "node:assert/strict";
import {Worker} from "node:worker_threads";
import {empty,createProject,editProject,createItem,editItem,connect,createWorkCalendar,serialize} from "../src/core.mjs";
import {planChange} from "../src/trace.mjs";
import {addPortfolioLink} from "../src/portfolio.mjs";
import {setPlanWork,setPlanDates,addPlanWork,previewPlanAmendment,previewPlanAmendmentScenarios} from "../src/plan-amendment.mjs";
import {compareExecutionRecovery} from "../src/execution-recovery.mjs";

function fixture(){
 const p=createProject(empty(),{name:"Assembly",type:"engineering"});
 let s=editProject(p.state,p.id,{startDate:"2026-11-23",dueDate:"2026-12-02"});
 const cal=createWorkCalendar(s,{name:"Weekdays",weekdays:[1,2,3,4,5],excludedDates:[],additionalWorkingDates:[],source:{kind:"entered_by_user",reference:null}});
 const a=createItem(cal.state,p.id,{title:"Supply"}),b=createItem(a.state,p.id,{title:"Assembly"}),c=createItem(b.state,p.id,{title:"Check"});
 s=editItem(c.state,p.id,a.id,{estimateDays:2,actualStartDate:"2026-11-23",actualFinishDate:"2026-11-25",state:"done"});
 s=editItem(s,p.id,b.id,{estimateDays:2,durationUnit:"working_days",calendarBasis:{id:cal.id,version:1}});
 s=editItem(s,p.id,c.id,{estimateDays:3});
 s=connect(s,p.id,a.id,b.id);s=connect(s,p.id,b.id,c.id);
 const started=planChange(s,p.id,{title:"Revise assembly"});
 s=setPlanWork(started.state,p.id,started.id,{itemId:b.id,estimateDays:1}).state;
 s=editItem(s,p.id,b.id,{state:"in_progress",actualStartDate:"2026-11-25"});
 const fast=planChange(s,p.id,{title:"Shorten checks"});s=setPlanWork(fast.state,p.id,fast.id,{itemId:c.id,estimateDays:1}).state;
 const slow=planChange(s,p.id,{title:"Extend checks"});s=setPlanWork(slow.state,p.id,slow.id,{itemId:c.id,estimateDays:4}).state;
 const move=planChange(s,p.id,{title:"Move deadline"});s=setPlanDates(move.state,p.id,move.id,{startDate:"2026-11-23",dueDate:"2026-12-10"}).state;
 const extra=planChange(s,p.id,{title:"Extra independent work"});s=addPlanWork(extra.state,p.id,extra.id,{title:"Extra verification",estimateDays:10}).state;
 const next=createProject(s,{name:"Delivery",type:"engineering"});
 s=editProject(next.state,next.id,{startDate:"2026-11-23",dueDate:"2026-12-04"});
 const n=createItem(s,next.id,{title:"Deliver"});s=editItem(n.state,next.id,n.id,{estimateDays:2});s=addPortfolioLink(s,{from:p.id,to:next.id});
 return {s,p:p.id,a:a.id,b:b.id,c:c.id,next:next.id,fast:fast.id,slow:slow.id,started:started.id,move:move.id,extra:extra.id};
}
function options(f){return {asOf:"2026-11-27",usePlanForUnstarted:true,remaining:[{workId:f.b,days:2}],includePortfolioImpact:true}}
test("The same actuals and remaining estimates compare two ordinary proposals without applying either",()=>{
 const f=fixture(),raw=serialize(f.s),v=compareExecutionRecovery(f.s,f.p,options(f),[f.fast,f.slow]);
 assert.equal(v.beforeFinish,"2026-12-04");assert.equal(v.beforeSlip,2);assert.equal(v.deadline,"2026-12-02");
 assert.equal(v.beforeImpact.rows[0].projectedFinish,"2026-12-06");
 const [fast,slow]=v.options;
 assert.equal(fast.valid,true,fast.reason);assert.equal(slow.valid,true,slow.reason);
 assert.equal(fast.afterFinish,"2026-12-02");assert.equal(fast.advanceDays,2);assert.equal(fast.remainingSlip,0);
 assert.equal(slow.afterFinish,"2026-12-05");assert.equal(slow.advanceDays,-1);assert.equal(slow.remainingSlip,3);
 assert.equal(fast.impact.rows[0].id,f.next);assert.equal(fast.impact.rows[0].projectedFinish,"2026-12-04");
 assert.equal(fast.impact.source.projectedFinish,"2026-12-02");
 assert.equal(fast.workRows.length,1);assert.equal(fast.workRows[0].workId,f.c);
 assert.equal(fast.workRows[0].before.finish,"2026-12-04");assert.equal(fast.workRows[0].after.finish,"2026-12-02");
 assert.ok(!Object.hasOwn(fast,"candidate"));assert.equal(serialize(f.s),raw);
 const ordinary=previewPlanAmendment(f.s,f.p,f.fast);
 assert.equal(fast.planFinish,ordinary.rows.find(r=>r.id===f.p).afterFinish);
 assert.equal(fast.resourcePlan.conflictWorksAfter,ordinary.resourceScope.after.totals.conflictedWork);
 const exact=previewPlanAmendmentScenarios(f.s,f.p,[f.fast]).options[0];
 assert.deepEqual(exact.preview,ordinary);assert.equal(exact.candidate.projects[0].items.find(w=>w.id===f.c).estimateDays,1);
 assert.equal(exact.candidate.projects[0].items.find(w=>w.id===f.b).actualStartDate,"2026-11-25");
 assert.equal(exact.candidate.projects[0].dueDate,"2026-12-02");assert.equal(serialize(f.s),raw);
});
test("An explicitly entered duration is retained when a proposal changes the full plan estimate",()=>{
 const f=fixture(),o=options(f);o.remaining.push({workId:f.c,days:3});
 const v=compareExecutionRecovery(f.s,f.p,o,[f.fast]),a=v.options[0];
 assert.equal(a.valid,true);assert.equal(a.afterFinish,v.beforeFinish);assert.equal(a.retainedManual,1);assert.equal(a.advanceDays,0);assert.equal(a.workRows.length,0);
});
test("Started work and moving the control date do not count as execution recovery",()=>{
 const f=fixture(),o=options(f),v=compareExecutionRecovery(f.s,f.p,o,[f.started,f.fast]);
 assert.equal(v.options[0].valid,false);assert.match(v.options[0].reason,/начатую работу/);assert.equal(v.options[1].valid,true);
 const dates=compareExecutionRecovery(f.s,f.p,o,[f.move]);
 assert.equal(dates.options[0].valid,false);assert.match(dates.options[0].reason,/контрольный срок/);
 assert.throws(()=>compareExecutionRecovery(f.s,f.p,o,[f.fast,f.fast]));
});
test("A missing new-work residual or stale proposal invalidates only that alternative",()=>{
 const f=fixture(),o=options(f);o.usePlanForUnstarted=false;o.remaining.push({workId:f.c,days:3});
 let v=compareExecutionRecovery(f.s,f.p,o,[f.extra,f.fast]);
 assert.equal(v.options[0].valid,false);assert.match(v.options[0].reason,/оставшуюся длительность/);assert.equal(v.options[1].valid,true);
 v=compareExecutionRecovery(f.s,f.p,options(f),[f.extra]);
 assert.equal(v.options[0].valid,true,v.options[0].reason);assert.equal(v.options[0].newWorks,1);assert.equal(v.options[0].afterFinish,"2026-12-07");
 const stale=editItem(f.s,f.p,f.c,{estimateDays:5});
 v=compareExecutionRecovery(stale,f.p,options(f),[f.fast,"missing"]);
 assert.equal(v.options[0].valid,false);assert.match(v.options[0].reason,/изменилась/);assert.equal(v.options[1].valid,false);
});
test("The actual isolated Worker returns the same recovery comparison without writing a new plan",async()=>{
 const f=fixture(),raw=serialize(f.s),o=options(f),ids=[f.fast,f.slow],expected=compareExecutionRecovery(f.s,f.p,o,ids);
 const worker=new Worker(new URL("./fixtures/atlas-planning-node-worker.mjs",import.meta.url));
 try{
  const reply=await new Promise((resolve,reject)=>{
   worker.once("error",reject);worker.once("message",resolve);
   worker.postMessage({kind:"execution-recovery",requestId:79,snapshot:f.s,projectId:f.p,options:o,changeIds:ids});
  });
  assert.equal(reply.requestId,79);assert.equal(reply.ok,true);assert.deepEqual(reply.value,expected);assert.equal(serialize(f.s),raw);
 }finally{await worker.terminate()}
});
