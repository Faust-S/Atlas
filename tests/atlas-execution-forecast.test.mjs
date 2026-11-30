import test from "node:test";
import assert from "node:assert/strict";
import {Worker} from "node:worker_threads";
import {empty,createProject,editProject,createItem,editItem,connect,createWorkCalendar,serialize} from "../src/core.mjs";
import {addPortfolioLink} from "../src/portfolio.mjs";
import {capturePlanBaseline} from "../src/plan-baseline.mjs";
import {forecastProjectExecution,inspectExecutionInputs} from "../src/execution-forecast.mjs";
import {calculatePlanningRequest} from "../desktop/src/planning-worker-protocol.mjs";

function fixture(){
 const p=createProject(empty(),{name:"Manufacture",type:"engineering"});
 let s=editProject(p.state,p.id,{startDate:"2026-11-23",dueDate:"2026-12-02"});
 const calendar=createWorkCalendar(s,{name:"Weekdays",weekdays:[1,2,3,4,5],excludedDates:[],additionalWorkingDates:[],source:{kind:"entered_by_user",reference:null}});
 const a=createItem(calendar.state,p.id,{title:"Supply"}),b=createItem(a.state,p.id,{title:"Assemble"}),c=createItem(b.state,p.id,{title:"Check"});
 s=editItem(c.state,p.id,a.id,{estimateDays:2});
 s=editItem(s,p.id,b.id,{estimateDays:4,durationUnit:"working_days",calendarBasis:{id:calendar.id,version:1}});
 s=editItem(s,p.id,c.id,{estimateDays:1});s=connect(s,p.id,a.id,b.id);s=connect(s,p.id,b.id,c.id);
 return {s,p:p.id,a:a.id,b:b.id,c:c.id};
}
const asOf="2026-11-27";
test("Residual CPM preserves pinned working calendars, recorded finish and immutable baseline",()=>{
 const f=fixture(),baseline=capturePlanBaseline(f.s,f.p,{recordedAt:"2026-11-23T12:00:00.000Z"});
 let s=editItem(baseline.state,f.p,f.a,{state:"done",actualStartDate:"2026-11-23",actualFinishDate:"2026-11-25"});
 s=editItem(s,f.p,f.b,{state:"in_progress",actualStartDate:"2026-11-25"});
 const raw=serialize(s),options={asOf,usePlanForUnstarted:true,remaining:[{workId:f.b,days:2}]};
 const v=forecastProjectExecution(s,f.p,options);
 assert.equal(v.available,true);assert.equal(v.kind,"remaining");
 assert.equal(v.currentPlanFinish,"2026-12-02");assert.equal(v.finish,"2026-12-02");
 assert.equal(v.finishShiftDays,0);assert.equal(v.deadlineSlipDays,0);
 assert.equal(v.rows[0].actualFinish,"2026-11-25");assert.equal(v.rows[0].projectedFinish,null);
 assert.equal(v.rows[0].currentPlanStart,"2026-11-23");assert.equal(v.rows[0].currentPlanFinish,"2026-11-25");
 assert.equal(v.rows[1].currentPlanStart,"2026-11-25");assert.equal(v.rows[1].currentPlanFinish,"2026-12-01");
 assert.equal(v.rows[1].projectedStart,"2026-11-27");assert.equal(v.rows[1].projectedFinish,"2026-12-01");
 assert.equal(v.rows[1].actualStart,"2026-11-25");assert.equal(v.rows[1].actualFinish,null);
 assert.equal(v.rows[2].projectedStart,"2026-12-01");assert.equal(v.rows[2].estimateSource,"assumed_full_plan");
 assert.equal(serialize(s),raw);
 const response=calculatePlanningRequest({kind:"project-execution",requestId:42,snapshot:structuredClone(s),projectId:f.p,options});
 assert.equal(response.ok,true);assert.deepEqual(response.value,v);
});
test("Missing estimates, stated completion and impossible facts never imply a date",()=>{
 const f=fixture();
 let v=forecastProjectExecution(f.s,f.p,{asOf});assert.equal(v.available,false);assert.equal(v.totals.issues,3);
 let s=editItem(f.s,f.p,f.a,{state:"done"});
 v=forecastProjectExecution(s,f.p,{asOf,usePlanForUnstarted:true,remaining:[{workId:f.a,days:0}]});
 assert.equal(v.available,false);assert.ok(v.rows[0].issues.some(x=>x.includes("заявлено")));
 s=editItem(f.s,f.p,f.b,{actualFinishDate:"2026-11-26"});
 v=forecastProjectExecution(s,f.p,{asOf,usePlanForUnstarted:true});
 assert.equal(v.available,false);assert.ok(v.rows[1].issues.some(x=>x.includes("предшественником")));
 s=editItem(f.s,f.p,f.a,{actualFinishDate:"2026-11-28"});
 v=forecastProjectExecution(s,f.p,{asOf,usePlanForUnstarted:true});
 assert.equal(v.available,false);assert.ok(v.rows[0].issues.some(x=>x.includes("позже даты оценки")));
 assert.throws(()=>inspectExecutionInputs(s.projects[0],{asOf,remaining:[{workId:"absent",days:1}]}),/Неизвестная/);
});
test("Blocked readiness and external dependency dates are explicit conditions",()=>{
 const f=fixture(),p=createProject(f.s,{name:"External shipment",type:"engineering"});
 let s=editProject(p.state,p.id,{startDate:"2026-11-27"}),w=createItem(s,p.id,{title:"Shipment"});
 s=editItem(w.state,p.id,w.id,{estimateDays:3});s=addPortfolioLink(s,{from:p.id,to:f.p});
 s=editItem(s,f.p,f.a,{state:"blocked"});
 let v=forecastProjectExecution(s,f.p,{asOf,usePlanForUnstarted:true});
 assert.equal(v.available,false);assert.ok(v.rows[0].issues.some(x=>x.includes("возобновления")));
 v=forecastProjectExecution(s,f.p,{asOf,usePlanForUnstarted:true,remaining:[{workId:f.a,readyDate:"2026-12-01"}]});
 assert.equal(v.available,true);assert.equal(v.remainingStart,"2026-11-30");
 assert.equal(v.rows[0].currentPlanStart,"2026-11-30");assert.equal(v.rows[0].currentPlanFinish,"2026-12-02");
 assert.equal(v.rows[0].projectedStart,"2026-12-01");assert.ok(v.conditions.some(x=>x.includes("Межпроектная")));
 s=editProject(s,p.id,{status:"paused"});
 v=forecastProjectExecution(s,f.p,{asOf,usePlanForUnstarted:true,remaining:[{workId:f.a,readyDate:"2026-12-01"}]});
 assert.equal(v.available,false);assert.equal(v.finish,null);
});
test("All entered finishes are only historical dates, even if no actual starts were entered",()=>{
 const f=fixture();let s=f.s;
 for(const [id,date] of [[f.a,"2026-11-24"],[f.b,"2026-11-26"],[f.c,"2026-11-27"]])s=editItem(s,f.p,id,{actualFinishDate:date});
 const v=forecastProjectExecution(s,f.p,{asOf:"2026-11-30"});
 assert.equal(v.available,true);assert.equal(v.kind,"recorded_only");assert.equal(v.finish,"2026-11-27");
 assert.equal(v.remainingStart,null);assert.equal(v.totals.remaining,0);assert.ok(v.rows.every(r=>r.actualStart===null&&r.projectedFinish===null));
});
test("Zero remaining days are a calculated boundary, not a recorded finish; invalid duration is rejected",()=>{
 const f=fixture();
 const v=forecastProjectExecution(f.s,f.p,{asOf,remaining:[{workId:f.a,days:0},{workId:f.b,days:0},{workId:f.c,days:0}]});
 assert.equal(v.available,true);assert.equal(v.finish,asOf);assert.ok(v.rows.every(r=>r.actualFinish===null&&r.projectedFinish===asOf));
 const bad=forecastProjectExecution(f.s,f.p,{asOf,usePlanForUnstarted:true,remaining:[{workId:f.a,days:-1}]});
 assert.equal(bad.available,false);assert.equal(bad.finish,null);
});


test("The existing real Worker returns the exact residual projection without mutating the caller",async()=>{
 const f=fixture(),raw=serialize(f.s),options={asOf,usePlanForUnstarted:true};
 const expected=forecastProjectExecution(f.s,f.p,options);
 const worker=new Worker(new URL("./fixtures/atlas-planning-node-worker.mjs",import.meta.url));
 try{
  const reply=await new Promise((resolve,reject)=>{
   worker.once("error",reject);worker.once("message",resolve);
   worker.postMessage({kind:"project-execution",requestId:71,snapshot:f.s,projectId:f.p,options});
  });
  assert.equal(reply.requestId,71);assert.equal(reply.ok,true);
  assert.deepEqual(reply.value,expected);assert.equal(serialize(f.s),raw);
 }finally{await worker.terminate()}
});
test("A current plan constraint is not silently replaced by an inconsistent historical date",()=>{
 const f=fixture();let s=editItem(f.s,f.p,f.a,{notBeforeDate:"2026-11-26"});
 s=editItem(s,f.p,f.a,{actualStartDate:"2026-11-24"});
 const result=forecastProjectExecution(s,f.p,{asOf,usePlanForUnstarted:true,remaining:[{workId:f.a,days:1}]});
 assert.equal(result.available,false);assert.equal(result.finish,null);
 assert.ok(result.rows[0].issues.some(x=>x.includes("ограничения начала")));
});
