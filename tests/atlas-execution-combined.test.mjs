import test from "node:test";
import assert from "node:assert/strict";
import {Worker} from "node:worker_threads";
import {empty,createProject,editProject,createItem,editItem,connect,serialize,validate} from "../src/core.mjs";
import {addPlanningResource} from "../src/resource-planning.mjs";
import {addPortfolioLink} from "../src/portfolio.mjs";
import {planChange,decideChange} from "../src/trace.mjs";
import {setPlanWork,setPlanDependency,setPlanDates,addPlanWork,createCombinedExecutionAmendment,applyPlanAmendment,previewPlanAmendment} from "../src/plan-amendment.mjs";
import {compareExecutionRecovery} from "../src/execution-recovery.mjs";
import {forecastProjectExecution} from "../src/execution-forecast.mjs";

const asOf="2026-11-30",opts={asOf,usePlanForUnstarted:true,includeResources:true,includePortfolioImpact:true};
const rationale="Проверено совместное изменение последовательности и назначения.";
function fixture(){
 const p=createProject(empty(),{name:"Assembly"}),q=createProject(p.state,{name:"Delivery"});
 let s=editProject(q.state,p.id,{startDate:"2026-11-23",dueDate:"2026-12-02"});
 s=editProject(s,q.id,{startDate:"2026-11-23",dueDate:"2026-12-04"});
 const res=addPlanningResource(s,{label:"Primary"}),spare=addPlanningResource(res.state,{label:"Spare"});
 const a=createItem(spare.state,p.id,{title:"Assembly"}),b=createItem(a.state,p.id,{title:"Check"});
 const c=createItem(b.state,p.id,{title:"Independent work"}),d=createItem(c.state,q.id,{title:"Delivery"});
 s=editItem(d.state,p.id,a.id,{estimateDays:1,resourceId:res.id});
 s=editItem(s,p.id,b.id,{estimateDays:2,resourceId:res.id});
 s=editItem(s,p.id,c.id,{estimateDays:1,resourceId:res.id,notBeforeDate:"2026-11-26"});
 s=editItem(s,q.id,d.id,{estimateDays:1,resourceId:spare.id});
 s=connect(s,p.id,a.id,b.id);s=addPortfolioLink(s,{from:p.id,to:q.id});
 const shorter=planChange(s,p.id,{title:"Shorten check"});
 s=setPlanWork(shorter.state,p.id,shorter.id,{itemId:b.id,estimateDays:1}).state;
 const other=planChange(s,p.id,{title:"Move independent booking"});
 s=setPlanWork(other.state,p.id,other.id,{itemId:c.id,estimateDays:1,resourceId:spare.id}).state;
 return {s,p:p.id,q:q.id,a:a.id,b:b.id,c:c.id,res:res.id,spare:spare.id,shorter:shorter.id,other:other.id};
}
test("Combined recovery shortens the residual and removes its resource conflict on the same assessment",()=>{
 const f=fixture(),raw=serialize(f.s),ids=[f.shorter,f.other];
 const v=compareExecutionRecovery(f.s,f.p,opts,ids,{includeCombined:true});
 assert.equal(v.beforeFinish,"2026-12-03");assert.equal(v.beforeSlip,1);
 assert.equal(v.options[0].afterFinish,"2026-12-02");assert.equal(v.options[0].resourceExecution.after.conflictedWork,2);
 assert.equal(v.options[1].afterFinish,"2026-12-03");assert.equal(v.options[1].resourceExecution.after.conflictedWork,0);
 const c=v.combined;assert.equal(c.valid,true,c.reason);assert.equal(c.afterFinish,"2026-12-02");
 assert.equal(c.advanceDays,1);assert.equal(c.remainingSlip,0);assert.equal(c.resourceExecution.after.conflictedWork,0);
 assert.equal(c.resourceExecution.afterCoverage,"NO_KNOWN_CONFLICTS");
 assert.equal(c.impact.available,true);assert.equal(c.impact.source.projectedFinish,"2026-12-02");
 assert.equal(Object.hasOwn(c,"candidate"),false);assert.equal(Object.hasOwn(c,"actions"),false);
 assert.equal(serialize(f.s),raw);
 const old=compareExecutionRecovery(f.s,f.p,opts,ids);
 assert.equal(Object.hasOwn(old,"combined"),false);
 assert.deepEqual(old.options,v.options);
});
test("Only an explicit new ordinary draft combines the checked actions; approval and application remain separate",()=>{
 const f=fixture(),raw=serialize(f.s),ids=[f.shorter,f.other];
 const firstApproved=decideChange(f.s,f.p,f.shorter,{status:"approved",rationale:"Проверено уменьшение длительности."}).state;
 const created=createCombinedExecutionAmendment(firstApproved,f.p,ids,{title:"Combined recovery",rationale});
 const before=firstApproved.projects.find(p=>p.id===f.p),p=created.state.projects.find(p=>p.id===f.p);
 const draft=p.changes.find(c=>c.id===created.changeId);
 assert.equal(draft.status,"proposed");assert.equal(draft.planAppliedAt,undefined);
 assert.equal(draft.planAmendments.length,2);assert.ok(draft.description.includes(f.shorter));assert.ok(draft.description.includes(f.other));
 assert.deepEqual(p.items,before.items);assert.deepEqual(p.dependencies,before.dependencies);
 assert.deepEqual(p.changes.slice(0,-1),before.changes);
 assert.throws(()=>applyPlanAmendment(created.state,f.p,draft.id),/утверждение/);
 const original=compareExecutionRecovery(firstApproved,f.p,opts,ids,{includeCombined:true}).combined;
 const draftResult=compareExecutionRecovery(created.state,f.p,opts,[draft.id]).options[0];
 for(const k of ["afterFinish","advanceDays","remainingSlip","planFinish","resourceExecution","resourcePlan","workRows","impact"])
  assert.deepEqual(draftResult[k],original[k],k);
 const approved=decideChange(created.state,f.p,draft.id,{status:"approved",rationale}).state;
 const applied=applyPlanAmendment(approved,f.p,draft.id).state;validate(applied);
 const updated=applied.projects.find(p=>p.id===f.p);
 assert.equal(updated.items.find(w=>w.id===f.b).estimateDays,1);assert.equal(updated.items.find(w=>w.id===f.c).resourceId,f.spare);
 assert.ok(updated.changes.find(c=>c.id===draft.id).planAppliedAt);
 assert.equal(updated.changes.find(c=>c.id===f.shorter).planAppliedAt,undefined);
 assert.equal(updated.changes.find(c=>c.id===f.other).status,"proposed");
 assert.throws(()=>createCombinedExecutionAmendment(applied,f.p,ids,{title:"Duplicate",rationale}),/изменилась/);
 assert.equal(serialize(f.s),raw);
});
test("Independent edits of the same Work merge without last-writer overwrite; explicit residual remains authoritative",()=>{
 const f=fixture(),a=planChange(f.s,f.p,{title:"Resource on the same Work"});
 const s=setPlanWork(a.state,f.p,a.id,{itemId:f.b,estimateDays:2,resourceId:f.spare}).state;
 const ids=[f.shorter,a.id],o={...opts,remaining:[{workId:f.b,days:2}]};
 const result=compareExecutionRecovery(s,f.p,o,ids,{includeCombined:true});
 assert.equal(result.combined.valid,true,result.combined.reason);
 assert.equal(result.combined.afterFinish,result.beforeFinish);assert.equal(result.combined.retainedManual,1);
 const draft=createCombinedExecutionAmendment(s,f.p,ids,{title:"Same work",rationale});
 const actions=draft.state.projects[0].changes.at(-1).planAmendments;
 assert.equal(actions.length,1);assert.equal(actions[0].before.estimateDays,2);assert.equal(actions[0].before.resourceId,f.res);
 assert.equal(actions[0].after.estimateDays,1);assert.equal(actions[0].after.resourceId,f.spare);
 const reversed=compareExecutionRecovery(s,f.p,o,[a.id,f.shorter],{includeCombined:true}).combined;
 assert.equal(reversed.afterFinish,result.combined.afterFinish);assert.deepEqual(reversed.resourceExecution,result.combined.resourceExecution);
});
test("Contradictory edits, stale pins, prohibited dates and new Work do not create a combined draft",()=>{
 const f=fixture(),longer=planChange(f.s,f.p,{title:"Longer check"});
 let s=setPlanWork(longer.state,f.p,longer.id,{itemId:f.b,estimateDays:3}).state;
 const ids=[f.shorter,longer.id],raw=serialize(s);
 const v=compareExecutionRecovery(s,f.p,opts,ids,{includeCombined:true});
 assert.ok(v.options.every(x=>x.valid));assert.equal(v.combined.valid,false);assert.match(v.combined.reason,/противоречат/);
 assert.throws(()=>createCombinedExecutionAmendment(s,f.p,ids,{title:"Invalid",rationale}),/противоречат/);
 assert.equal(serialize(s),raw);
 const dates=planChange(s,f.p,{title:"Move control"});s=setPlanDates(dates.state,f.p,dates.id,{startDate:"2026-11-23",dueDate:"2026-12-05"}).state;
 assert.equal(compareExecutionRecovery(s,f.p,opts,[f.shorter,dates.id],{includeCombined:true}).combined.valid,false);
 const extra=planChange(s,f.p,{title:"New work"});s=addPlanWork(extra.state,f.p,extra.id,{title:"Other action",estimateDays:1}).state;
 assert.equal(compareExecutionRecovery(s,f.p,opts,[f.shorter,extra.id],{includeCombined:true}).combined.valid,false);
 const stale=editItem(s,f.p,f.b,{estimateDays:4});
 assert.equal(compareExecutionRecovery(stale,f.p,opts,[f.shorter,f.other],{includeCombined:true}).combined.valid,false);
 assert.throws(()=>compareExecutionRecovery(s,f.p,opts,[f.shorter],{includeCombined:true}));
 assert.throws(()=>createCombinedExecutionAmendment(s,f.p,[f.shorter,f.other],{title:"Invalid",rationale:"No"}));
});
test("Two individually valid dependency additions cannot create a cycle in a combined variant",()=>{
 const p=createProject(empty(),{name:"Ordering"});
 let s=editProject(p.state,p.id,{startDate:asOf});
 const a=createItem(s,p.id,{title:"A"}),b=createItem(a.state,p.id,{title:"B"});
 const x=planChange(b.state,p.id,{title:"A before B"});s=setPlanDependency(x.state,p.id,x.id,{from:a.id,to:b.id,present:true}).state;
 const y=planChange(s,p.id,{title:"B before A"});s=setPlanDependency(y.state,p.id,y.id,{from:b.id,to:a.id,present:true}).state;
 const ids=[x.id,y.id],raw=serialize(s),v=compareExecutionRecovery(s,p.id,opts,ids,{includeCombined:true});
 assert.ok(v.options.every(x=>x.valid));assert.equal(v.combined.valid,false);
 assert.throws(()=>createCombinedExecutionAmendment(s,p.id,ids,{title:"Cycle",rationale}));
 assert.equal(serialize(s),raw);
});
test("A guarded resource shift cannot be mixed with a normal correction or stripped from its source",()=>{
 const f=fixture(),move=planChange(f.s,f.p,{title:"Guarded shift"});
 const s=setPlanWork(move.state,f.p,move.id,{itemId:f.c,estimateDays:1,notBeforeDate:"2026-11-27",
  levelingGuard:{resourceId:f.res,sourceStart:"2026-11-26",maxDelay:1,preserveDeadlines:true}}).state;
 const raw=serialize(s);
 const mixed=compareExecutionRecovery(s,f.p,opts,[f.shorter,move.id],{includeCombined:true});
 assert.equal(mixed.combined.valid,false);assert.match(mixed.combined.reason,/отдельного состава/);
 assert.throws(()=>createCombinedExecutionAmendment(s,f.p,[f.shorter,move.id],{title:"Guarded mix",rationale}),/отдельного состава/);
 const sameWork=compareExecutionRecovery(s,f.p,opts,[f.other,move.id],{includeCombined:true});
 assert.equal(sameWork.combined.valid,false);assert.match(sameWork.combined.reason,/ресурсного переноса/);
 assert.equal(serialize(s),raw);
});
test("Actual isolated Worker returns the complete combined alternative without mutating the caller",async()=>{
 const f=fixture(),raw=serialize(f.s),ids=[f.shorter,f.other],expected=compareExecutionRecovery(f.s,f.p,opts,ids,{includeCombined:true});
 const worker=new Worker(new URL("./fixtures/atlas-planning-node-worker.mjs",import.meta.url));
 try{
  const reply=await new Promise((resolve,reject)=>{
   worker.once("error",reject);worker.once("message",resolve);
   worker.postMessage({kind:"execution-recovery",requestId:82,snapshot:f.s,projectId:f.p,options:opts,changeIds:ids,includeCombined:true});
  });
  assert.equal(reply.requestId,82);assert.equal(reply.ok,true);assert.deepEqual(reply.value,expected);
  assert.equal(serialize(f.s),raw);
 }finally{await worker.terminate()}
});
