import test from "node:test";
import assert from "node:assert/strict";
import {responseState,projectSignals,changePlanningState,portfolioResponses} from "../src/response.mjs";
import {responseCauseKey,isWeeklyReviewCause} from "../src/weekly-response.mjs";

// The previous projection is the independent equivalence oracle. It remains
// only in tests; the product uses indexed access to the same source records.
function previous(project,impact){
 const signals=projectSignals(project,impact),known=new Map(signals.map(s=>[s.key,s]));
 const changes=project.changes||[],work=project.items||[],decisions=project.decisions||[];
 const linkedChangeIds=new Set(work.map(item=>item.changeId).filter(Boolean));
 const states=new Map(changes.map(c=>[c.id,changePlanningState(c,linkedChangeIds)]));
 const rows=signals.map(signal=>{
  const related=changes.filter(change=>responseCauseKey(change)===signal.key);
  const active=related.filter(c=>["proposed","approved","in_progress"].includes(c.status));
  const linkedWork=work.filter(item=>related.some(change=>change.id===item.changeId));
  const linkedDecisions=decisions.filter(decision=>related.some(change=>change.id===decision.changeId));
  const workMissingIds=active.filter(c=>states.get(c.id)==="work_missing").map(c=>c.id);
  const pendingPlanIds=active.filter(c=>states.get(c.id)==="plan_pending").map(c=>c.id);
  const appliedPlanIds=related.filter(c=>states.get(c.id)==="plan_applied").map(c=>c.id);
  return {...signal,changes:related,activeChanges:active,work:linkedWork,decisions:linkedDecisions,
   needsProposal:isWeeklyReviewCause(signal.key)?related.length===0:active.length===0,workMissingIds,pendingPlanIds,appliedPlanIds,
   approvedWithoutWork:workMissingIds.length>0};
 });
 return {rows,signals:signals.length,unplanned:rows.filter(row=>row.needsProposal).length,
  proposed:rows.reduce((sum,row)=>sum+row.activeChanges.filter(c=>c.status==="proposed").length,0),
  approvedWithoutWork:rows.filter(row=>row.approvedWithoutWork).length,
  pendingPlans:rows.reduce((n,row)=>n+row.pendingPlanIds.length,0),
  appliedPlans:rows.reduce((n,row)=>n+row.appliedPlanIds.length,0),
  resolved:changes.filter(change=>change.causeKey&&!known.has(change.causeKey)).length};
}
// Generated projection-level load, not a claim of validated persisted data.
// Ordinary weekly domain operations are separately exercised by their tests.
function fixture(n,id="manufacturing-project"){
 const p={id,name:"Монтаж производственной линии",status:"active",sources:[],targets:[],items:[],changes:[],decisions:[],weeklyCommitments:[],weeklyCommitmentReviews:[]};
 for(let i=0;i<n;i++){
  const wid="work-"+i,cid="commit-"+i,rid="review-"+i;
  p.items.push({id:wid,title:"Монтаж узла "+i,state:i%10===0?"blocked":"in_progress",targetIds:[],assignee:"Бригада "+(i%10)});
  p.weeklyCommitments.push({id:cid,workId:wid,workTitle:"Монтаж узла "+i,expectedResult:"Испытанный узел",agreedFinish:"2026-12-04"});
  p.weeklyCommitmentReviews.push({id:rid,commitmentId:cid,assessedOn:"2026-12-06",cause:"supply",explanation:"Задержка партии",action:"Уточнить поставку",followupCommitmentId:null});
  if(i%4!==0){
   const c={id:"change-"+i,title:"Уточнить поставку "+i,weeklyReviewId:rid,status:["proposed","approved","in_progress","deferred","implemented","rejected"][i%6]};
   if(i%7===0)c.planAmendments=[{kind:"work",itemId:wid,estimateDays:3}];
   if(i%11===0)c.planAppliedAt="2026-12-06T12:00:00.000Z";
   p.changes.push(c);p.decisions.push({id:"decision-"+i,changeId:c.id,text:"Решение руководителя"});
   if(i%3!==0)p.items.push({id:"corrective-"+i,title:"Получить материалы "+i,state:"todo",changeId:c.id,targetIds:[]});
  }
 }
 for(let i=0;i<3;i++)p.changes.push({id:"legacy-"+i,causeKey:"criteria-missing",status:"approved",title:"Уточнить требования "+i});
 // An earlier cause is no longer active and the unbound change is unrelated.
 p.changes.push({id:"historical",causeKey:"project-stopped",status:"implemented",title:"Возобновление проекта"},
  {id:"unbound",status:"approved",title:"Независимое изменение"});
 for(const i of [2,0,1,2,0]){
  p.items.push({id:"extra-"+p.items.length,title:"Работа по требованиям",state:"todo",changeId:"legacy-"+i});
  p.decisions.push({id:"extra-decision-"+p.decisions.length,changeId:"legacy-"+i,text:"Согласование"});
 }
 p.items.push({id:"unbound-work",title:"Независимая работа",state:"todo",changeId:"unbound"});
 return p;
}
test("Indexed responses retain the complete previous projection and original order, including multiple Changes per cause",()=>{
 for(const size of [0,12,1200]){
  const project=fixture(size),before=JSON.stringify(project),impact={rows:[]};
  const indexed=responseState(project,impact),oracle=previous(project,impact);
  assert.deepEqual(indexed,oracle);
  assert.equal(JSON.stringify(project),before);
  const legacy=indexed.rows.find(r=>r.key==="criteria-missing");
  assert.deepEqual(legacy.changes.map(c=>c.id),["legacy-0","legacy-1","legacy-2"]);
  assert.deepEqual(legacy.work.map(w=>w.changeId),["legacy-2","legacy-0","legacy-1","legacy-2","legacy-0"]);
  assert.deepEqual(legacy.decisions.map(d=>d.changeId),legacy.work.map(w=>w.changeId));
  assert.equal(indexed.resolved,1);
 }
});
test("Portfolio response indices are independent for different projects with local Change identifiers",()=>{
 const a=fixture(12,"first"),b=fixture(30,"second");
 b.changes.find(c=>c.id==="legacy-0").title="Другое решение";
 const report=portfolioResponses({projects:[a,b]},()=>({rows:[]}));
 for(const [index,p] of [a,b].entries()){
  assert.deepEqual(report.rows[index],{projectId:p.id,name:p.name,...previous(p,{rows:[]})});
 }
 assert.equal(report.signals,report.rows.reduce((n,r)=>n+r.signals,0));
 assert.equal(report.proposed,report.rows.reduce((n,r)=>n+r.proposed,0));
});
