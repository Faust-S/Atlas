import test from "node:test";
import assert from "node:assert/strict";
import {empty,createProject,editProject,createItem,editItem,createWorkCalendar,serialize} from "../src/core.mjs";
import {addPortfolioLink} from "../src/portfolio.mjs";
import {portfolioSchedule} from "../src/portfolio-schedule.mjs";
import {forecastProjectExecution} from "../src/execution-forecast.mjs";

function fixture(){
 let s=empty(),ids={},works={};
 for(const name of ["A","B","C","D","Unrelated"]){
  const p=createProject(s,{name,type:"engineering"});ids[name]=p.id;
  s=editProject(p.state,p.id,{startDate:"2026-11-23",dueDate:name==="B"?"2026-11-30":"2026-12-10"});
  const w=createItem(s,p.id,{title:"Work "+name});works[name]=w.id;
  s=editItem(w.state,p.id,w.id,{estimateDays:name==="A"||name==="B"?2:1});
 }
 const cal=createWorkCalendar(s,{name:"Weekdays",weekdays:[1,2,3,4,5],excludedDates:[],additionalWorkingDates:[],source:{kind:"entered_by_user",reference:null}});
 s=editItem(cal.state,ids.B,works.B,{durationUnit:"working_days",calendarBasis:{id:cal.id,version:1}});
 for(const [a,b] of [["A","B"],["A","C"],["B","D"],["C","D"]])s=addPortfolioLink(s,{from:ids[a],to:ids[b]});
 return {s,ids,works};
}
test("Residual delay propagates through exact calendar and a convergent dependency once; ordinary plan is unchanged",()=>{
 const f=fixture();
 let s=editItem(f.s,f.ids.A,f.works.A,{state:"in_progress",actualStartDate:"2026-11-23"});
 s=editItem(s,f.ids.B,f.works.B,{state:"in_progress",actualStartDate:"2026-11-26"});
 const raw=serialize(s),before=portfolioSchedule(s),options={asOf:"2026-11-27",remaining:[{workId:f.works.A,days:2}]};
 const direct=forecastProjectExecution(s,f.ids.A,options);
 assert.equal(direct.finish,"2026-11-29");assert.equal(direct.portfolioImpact,null);
 const value=forecastProjectExecution(s,f.ids.A,{...options,includePortfolioImpact:true});
 const impact=value.portfolioImpact;
 assert.equal(value.available,true);assert.equal(impact.available,true);assert.equal(impact.kind,"conditional_plan_impact");
 assert.equal(impact.source.previousFinish,"2026-11-25");assert.equal(impact.source.projectedFinish,"2026-11-29");
 assert.equal(impact.linkedTotal,3);assert.equal(impact.affectedTotal,3);assert.equal(impact.newDeadlineRisks,1);
 const byId=new Map(impact.rows.map(row=>[row.id,row]));
 assert.equal(byId.get(f.ids.B).previousFinish,"2026-11-27");assert.equal(byId.get(f.ids.B).projectedStart,"2026-11-29");
 assert.equal(byId.get(f.ids.B).deadline,"2026-11-30");
 assert.equal(byId.get(f.ids.B).previousDeadlineSlip,0);assert.equal(byId.get(f.ids.B).deadlineSlipDays,2);
 assert.equal(byId.get(f.ids.B).projectedFinish,"2026-12-02");assert.equal(byId.get(f.ids.B).needsExecutionReview,true);
 assert.equal(byId.get(f.ids.B).recordedFacts,1);assert.equal(impact.executionReviewTotal,1);
 assert.equal(byId.get(f.ids.C).projectedFinish,"2026-11-30");assert.equal(byId.get(f.ids.D).projectedFinish,"2026-12-03");
 assert.equal(byId.has(f.ids.Unrelated),false);assert.equal(serialize(s),raw);
 assert.deepEqual(portfolioSchedule(s).rows,before.rows);
});
test("Another predecessor can absorb the source delay without fake downstream shifts",()=>{
 const f=fixture();
 let s=editProject(f.s,f.ids.Unrelated,{startDate:"2026-12-03"});
 s=addPortfolioLink(s,{from:f.ids.Unrelated,to:f.ids.B});
 s=addPortfolioLink(s,{from:f.ids.Unrelated,to:f.ids.C});
 const v=forecastProjectExecution(s,f.ids.A,{asOf:"2026-11-27",usePlanForUnstarted:true,includePortfolioImpact:true});
 assert.equal(v.finish,"2026-11-29");assert.equal(v.portfolioImpact.available,true);
 assert.equal(v.portfolioImpact.linkedTotal,3);assert.equal(v.portfolioImpact.affectedTotal,0);
 assert.deepEqual(v.portfolioImpact.rows,[]);
});
test("A paused downstream branch remains unavailable and is not declared recovered by a residual date",()=>{
 const f=fixture(),s=editProject(f.s,f.ids.B,{status:"paused"});
 const v=forecastProjectExecution(s,f.ids.A,{asOf:"2026-11-27",usePlanForUnstarted:true,includePortfolioImpact:true});
 assert.equal(v.available,true);assert.equal(v.portfolioImpact.available,true);
 assert.equal(v.portfolioImpact.linkedTotal,3);assert.deepEqual(v.portfolioImpact.rows.map(r=>r.id),[f.ids.C]);
 assert.equal(v.portfolioImpact.restoredTotal,0);assert.equal(v.portfolioImpact.resolvedDeadlineRisks,0);
});
test("Recorded-only completion remains conditional; incompatible historical boundary is not propagated",()=>{
 const f=fixture();
 let s=editItem(f.s,f.ids.A,f.works.A,{actualFinishDate:"2026-11-24"});
 let v=forecastProjectExecution(s,f.ids.A,{asOf:"2026-11-27",includePortfolioImpact:true});
 assert.equal(v.kind,"recorded_only");assert.equal(v.portfolioImpact.available,true);
 assert.equal(v.portfolioImpact.source.finishShiftDays,-1);
 s=editItem(f.s,f.ids.A,f.works.A,{actualFinishDate:"2026-11-22"});
 v=forecastProjectExecution(s,f.ids.A,{asOf:"2026-11-27",includePortfolioImpact:true});
 assert.equal(v.available,true);assert.equal(v.kind,"recorded_only");assert.equal(v.portfolioImpact.available,false);
 s=editProject(f.s,f.ids.A,{status:"paused"});
 v=forecastProjectExecution(s,f.ids.A,{asOf:"2026-11-27",usePlanForUnstarted:true,includePortfolioImpact:true});
 assert.equal(v.available,false);assert.equal(v.portfolioImpact,null);
});
test("An invalid forecast or invalid explicit comparison choice cannot provide portfolio consequences",()=>{
 const f=fixture(),v=forecastProjectExecution(f.s,f.ids.A,{asOf:"2026-11-27",includePortfolioImpact:true});
 assert.equal(v.available,false);assert.equal(v.portfolioImpact,null);
 assert.throws(()=>forecastProjectExecution(f.s,f.ids.A,{asOf:"2026-11-27",includePortfolioImpact:"yes"}));
});

test("Conditional impact distinguishes new and pre-existing deadline pressure from an unset deadline",()=>{
 const f=fixture();
 let s=editProject(f.s,f.ids.C,{dueDate:"2026-11-25"});
 s=editProject(s,f.ids.D,{dueDate:null});
 const result=forecastProjectExecution(s,f.ids.A,{asOf:"2026-11-27",usePlanForUnstarted:true,includePortfolioImpact:true}).portfolioImpact;
 const rows=new Map(result.rows.map(row=>[row.name,row]));
 assert.equal(result.newDeadlineRisks,1);
 assert.deepEqual([rows.get("B").deadline,rows.get("B").previousDeadlineSlip,rows.get("B").deadlineSlipDays],["2026-11-30",0,2]);
 assert.deepEqual([rows.get("C").deadline,rows.get("C").previousDeadlineSlip,rows.get("C").deadlineSlipDays],["2026-11-25",1,5]);
 assert.deepEqual([rows.get("D").deadline,rows.get("D").previousDeadlineSlip,rows.get("D").deadlineSlipDays],[null,null,null]);
});
