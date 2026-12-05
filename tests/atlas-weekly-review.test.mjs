import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {empty,createProject,editProject,createItem,editItem,removeItem,serialize,deserialize,validate} from "../src/core.mjs";
import {captureWeeklyCommitments,weeklyCommitmentView} from "../src/weekly-commitments.mjs";
import {captureWeeklyReview,previewWeeklyTransfer} from "../src/weekly-review.mjs";
import {addPlanningResource} from "../src/resource-planning.mjs";

const weekStart="2026-12-07",confirmedOn=weekStart,asOf="2026-12-12",recordedAt=asOf+"T12:00:00.000Z";
const details={cause:"supply",explanation:"Поставка не поступила к согласованному сроку",action:"Согласовать поставку и завершение монтажа"};
function fixture(n=1){
 const a=createProject(empty(),{name:"Монтаж"});let s=editProject(a.state,a.id,{status:"active",startDate:weekStart});
 const ids=[];
 for(let i=0;i<n;i++){const b=createItem(s,a.id,{title:"Монтаж "+i,assignee:"Бригада А"});s=b.state;ids.push(b.id)}
 const p=createProject(s,{name:"Другой проект"});s=p.state;
 const result=captureWeeklyCommitments(s,{sourceRevision:s.revision,weekStart,asOf:confirmedOn,recordedAt:confirmedOn+"T12:00:00.000Z",
  entries:ids.map(workId=>({projectId:a.id,workId,expectedResult:"Смонтированный и проверенный узел",agreedFinish:"2026-12-11"}))});
 return {s:result.state,p:a.id,q:p.id,ids,records:result.records.map(v=>v.record)};
}
const opts=(f,patch={})=>({projectId:f.p,commitmentId:f.records[0].id,sourceRevision:f.s.revision,asOf,recordedAt,details,...patch});
const report=(s,week=weekStart,date=asOf)=>weeklyCommitmentView(s,{weekStart:week,asOf:date});
test("Deviation review appends explicit cause/action and leaves original plan, work and obligation intact",()=>{
 const f=fixture(),before=serialize(f.s),saved=captureWeeklyReview(f.s,opts(f));
 assert.equal(saved.review.observedStatus,"overdue");assert.equal(saved.successor,null);
 assert.equal(saved.state.revision,f.s.revision+1);assert.equal(serialize(f.s),before);
 const stripped=structuredClone(saved.state);delete stripped.projects[0].weeklyCommitmentReviews;stripped.revision=f.s.revision;
 assert.deepEqual(stripped,f.s);assert.deepEqual(deserialize(serialize(saved.state)),saved.state);
 const v=report(saved.state);assert.equal(v.totals.overdue,1);assert.equal(v.reviewSummary.withCause,1);
 assert.deepEqual(v.reviewSummary.byCause,[{cause:"supply",count:1}]);assert.equal(v.records[0].latestReview.action,details.action);
});
test("Corrected reason is appended, not overwritten; repeated reviews count once",()=>{
 const f=fixture();let next=captureWeeklyReview(f.s,opts(f)).state;
 next=captureWeeklyReview(next,opts({...f,s:next},{details:{...details,cause:"technical"}})).state;
 const v=report(next);assert.equal(v.records[0].history.length,2);assert.equal(v.records[0].history[0].cause,"supply");
 assert.deepEqual(v.reviewSummary.byCause,[{cause:"technical",count:1}]);assert.equal(v.recurringCauses.reviewed,1);
 assert.equal(v.recurringCauses.byCause[0].count,1);
});
test("Unknown cause is recorded without being attributed to an unsupported category",()=>{
 const f=fixture(2);const next=captureWeeklyReview(f.s,opts(f,{details:{...details,cause:"unknown"}})).state;
 const summary=report(next).reviewSummary;
 assert.equal(summary.deviations,2);assert.equal(summary.unknown,1);assert.equal(summary.withoutReview,1);assert.equal(summary.withCause,0);
 assert.deepEqual(summary.byCause,[]);
});
test("Explicit transfer creates exactly one linked later obligation in the same atomic revision",()=>{
 const f=fixture(),before=serialize(f.s),transferFinish="2026-12-18";
 const preview=previewWeeklyTransfer(f.s,{projectId:f.p,commitmentId:f.records[0].id,asOf,agreedFinish:transferFinish});
 assert.equal(preview.weekStart,"2026-12-14");assert.equal(preview.entry.expectedResult,f.records[0].expectedResult);
 const saved=captureWeeklyReview(f.s,opts(f,{transferFinish}));
 assert.equal(saved.state.revision,f.s.revision+1);assert.equal(serialize(f.s),before);
 assert.equal(saved.successor.weekStart,preview.weekStart);assert.equal(saved.successor.agreedFinish,transferFinish);
 assert.equal(saved.review.followupCommitmentId,saved.successor.id);assert.deepEqual(saved.state.projects[0].weeklyCommitments[0],f.records[0]);
 assert.deepEqual(saved.state.projects[0].items,f.s.projects[0].items);assert.deepEqual(saved.state.projects[1],f.s.projects[1]);
 const original=report(saved.state);assert.equal(original.totals.overdue,1);assert.equal(original.reviewSummary.transferred,1);
 assert.equal(original.records[0].followup.id,saved.successor.id);
 const next=report(saved.state,"2026-12-14");assert.equal(next.records[0].carriedFrom.id,f.records[0].id);assert.equal(next.totals.pending,1);
 assert.equal(next.records[0].expectedResult,f.records[0].expectedResult);
 assert.throws(()=>captureWeeklyReview(saved.state,opts({...f,s:saved.state},{transferFinish:"2026-12-25"})),/Перенос недоступен/);
});
test("Transfer before original deadline records a pending risk and never removes old commitment",()=>{
 const f=fixture(),day="2026-12-09",saved=captureWeeklyReview(f.s,opts(f,{asOf:day,recordedAt:day+"T12:00:00.000Z",transferFinish:"2026-12-18"}));
 assert.equal(saved.review.observedStatus,"pending");assert.equal(report(saved.state,weekStart,day).reviewSummary.riskNotes,1);
 assert.equal(report(saved.state).totals.overdue,1);
});
test("Transfer reuses current planning constraints and current responsible person, not the historical assignment",()=>{
 const f=fixture(2);const r=addPlanningResource(f.s,{label:"Кран",capacityPct:100});
 let next=editItem(r.state,f.p,f.ids[0],{resourceId:r.id,assignee:"Бригада Б",estimateDays:10});
 next=editItem(next,f.p,f.ids[1],{resourceId:r.id,estimateDays:10});
 const preview=previewWeeklyTransfer(next,{projectId:f.p,commitmentId:f.records[0].id,asOf,agreedFinish:"2026-12-18"});
 assert.equal(preview.candidate.assignee,"Бригада Б");assert.ok(preview.candidate.reasons.some(v=>/Перегрузка/.test(v)));
 const saved=captureWeeklyReview(next,opts({...f,s:next},{transferFinish:"2026-12-18"}));
 assert.equal(saved.successor.assignee,"Бригада Б");assert.equal(saved.successor.resourceId,r.id);
 assert.equal(saved.state.projects[0].weeklyCommitments[0].assignee,"Бригада А");
});
test("Stale and invalid reviews or transfers fail atomically, including duplicate target week",()=>{
 const f=fixture(),before=serialize(f.s);
 for(const patch of [{sourceRevision:f.s.revision-1},{commitmentId:"missing"},
  {details:{...details,cause:"fabricated"}},{details:{...details,cause:["supply"]}},{details:{...details,explanation:" "}},
  {details:{...details,action:""}},{details:{...details,extra:true}},{transferFinish:"2026-12-13"},
  {transferFinish:"2026-12-01"},{recordedAt:"2026-11-01T12:00:00.000Z"}]){
  assert.throws(()=>captureWeeklyReview(f.s,opts(f,patch)));assert.equal(serialize(f.s),before);
 }
 const next=captureWeeklyCommitments(f.s,{sourceRevision:f.s.revision,weekStart:"2026-12-14",asOf,recordedAt,
  entries:[{projectId:f.p,workId:f.ids[0],agreedFinish:"2026-12-18",expectedResult:"Другая запись"}]}).state;
 assert.throws(()=>captureWeeklyReview(next,opts({...f,s:next},{transferFinish:"2026-12-18"})),/уже принята/);
});
test("Missing or finished work retains review history without allowing an impossible transfer",()=>{
 const f=fixture(),removed=removeItem(f.s,f.p,f.ids[0]);
 const saved=captureWeeklyReview(removed,opts({...f,s:removed}));assert.equal(saved.review.observedStatus,"missing");
 assert.throws(()=>captureWeeklyReview(removed,opts({...f,s:removed},{transferFinish:"2026-12-18"})),/Перенос недоступен/);
 const done=editItem(f.s,f.p,f.ids[0],{state:"done",actualFinishDate:"2026-12-12"});
 assert.equal(captureWeeklyReview(done,opts({...f,s:done})).review.observedStatus,"recorded_late");
 assert.throws(()=>captureWeeklyReview(done,opts({...f,s:done},{transferFinish:"2026-12-18"})),/Перенос недоступен/);
 const onTime=editItem(f.s,f.p,f.ids[0],{state:"done",actualFinishDate:"2026-12-11"});
 assert.throws(()=>captureWeeklyReview(onTime,opts({...f,s:onTime})),/разбор недоступен/);
});
test("Later corrected fact never rewrites the recorded observation or transfer",()=>{
 const f=fixture(),saved=captureWeeklyReview(f.s,opts(f,{transferFinish:"2026-12-18"}));
 const next=editItem(saved.state,f.p,f.ids[0],{state:"done",actualFinishDate:"2026-12-11"});
 const original=report(next);assert.equal(original.totals.recorded_on_time,1);assert.equal(original.reviewSummary.deviations,0);
 assert.equal(original.records[0].latestReview.observedStatus,"overdue");assert.equal(original.records[0].followup.id,saved.successor.id);
 assert.deepEqual(next.projects[0].weeklyCommitmentReviews,saved.state.projects[0].weeklyCommitmentReviews);
});
test("Four-week recurrence counts obligations, weeks and projects, not repeated notes",()=>{
 const f=fixture();const saved=captureWeeklyReview(f.s,opts(f,{transferFinish:"2026-12-18"}));
 const day="2026-12-19",next=captureWeeklyReview(saved.state,opts({...f,s:saved.state},{commitmentId:saved.successor.id,
  asOf:day,recordedAt:day+"T12:00:00.000Z"})).state;
 const trend=report(next,"2026-12-14",day).recurringCauses;
 assert.deepEqual(trend.byCause,[{cause:"supply",count:2,weeks:2,projects:1}]);
 assert.equal(report(next,"2026-12-14",asOf).recurringCauses.reviewed,1);
 assert.equal(report(next,"2027-01-11","2027-01-11").recurringCauses.reviewed,0);
});
test("Import validation rejects corrupted references, historical statuses and successor identities",()=>{
 const f=fixture(),saved=captureWeeklyReview(f.s,opts(f,{transferFinish:"2026-12-18"})).state;
 for(const corrupt of [r=>r.commitmentId="missing",r=>r.followupCommitmentId=r.commitmentId,r=>r.sourceRevision=0,
  r=>r.observedStatus="recorded_on_time",r=>r.observedStatus="pending",r=>r.observedFinish="2026-12-12",
  r=>r.cause="__proto__",r=>r.cause=["supply"],r=>r.action="",r=>r.extra=true]){
  const copy=structuredClone(saved);corrupt(copy.projects[0].weeklyCommitmentReviews[0]);assert.throws(()=>validate(copy));
 }
 const wrong=structuredClone(saved);wrong.projects[0].weeklyCommitments[1].expectedResult="Подменённый результат";
 assert.throws(()=>validate(wrong),/связь согласованного переноса/);
 const repeated=structuredClone(saved);repeated.projects[0].weeklyCommitmentReviews.push({...repeated.projects[0].weeklyCommitmentReviews[0],id:"another"});
 assert.throws(()=>validate(repeated));
});

test("Review form uses explicit confirmation, existing weekly guard and exact successor routes",()=>{
 const source=path=>readFileSync(new URL(path,import.meta.url),"utf8");
 const ui=source("../desktop/src/AtlasWeeklyCommitments.tsx"),form=source("../desktop/src/AtlasWeeklyReview.tsx"),main=source("../desktop/src/main.tsx");
 assert.match(ui,/setReviewDraft\(\{source:data,asOf,row\}\);onPending\(true\)/);
 assert.match(ui,/batchPending\|\|reviewDraft!==null/);
 assert.match(ui,/onCaptureReview\(reviewDraft.source,request\)/);
 assert.match(ui,/focusKey\|\|row.key===focusKey/);
 assert.match(form,/previewWeeklyTransfer\(data,\{projectId:row.projectId,commitmentId:row.id/);
 assert.match(form,/transfer&&!preview.value/);
 assert.match(form,/onJump\(row.followup.weekStart,row.key\)/);
 assert.match(main,/captureWeeklyReview\(source,\{\.\.\.request,projection:planningProjection\}\)/);
 assert.match(main,/latestSnapshot.current!==source\|\|request.asOf!==localWorkdayDate\(\)/);
 assert.doesNotMatch(form,/nativeInvoke|localStorage|scheduleProject\(/);
});

test("Native qualification requires the ordinary Save, exact linked rows and cold-restored history",()=>{
 const route=readFileSync(new URL("../desktop/tests/installed-atlas-unified-network.py",import.meta.url),"utf8");
 assert.match(route,/ATLAS_WEEKLY_REVIEW_TRANSFER_NATIVE_ATOMIC_SAVE_PASS/);
 assert.match(route,/ATLAS_WEEKLY_REVIEW_NATIVE_LINKS_PASS/);
 assert.match(route,/ATLAS_WEEKLY_REVIEW_NATIVE_COLD_RESTORE_PASS/);
 assert.match(route,/reviewed_head\['revision'\]==weekly_head\['revision'\]\+1/);
 assert.match(route,/project\['weeklyCommitments'\]\[0\]==previous\['weeklyCommitments'\]\[0\]/);
 assert.match(route,/review\['followupCommitmentId'\]==successor\['id'\]/);
 assert.match(route,/assert d.head\(\)==reviewed_head/);
});

test("Four-week reason grouping scales to 120 project blocks and 1200 distinct commitments without mutation",()=>{
 const f=fixture(10);let next=f.s;
 for(const record of f.records)next=captureWeeklyReview(next,opts({...f,s:next},{commitmentId:record.id})).state;
 const model=next.projects[0],snapshot={...structuredClone(next),projects:Array.from({length:120},(_,i)=>({
  ...structuredClone(model),id:"project-"+i,name:"Проект "+i}))};
 validate(snapshot);
 const before=serialize(snapshot),start=Date.now(),v=report(snapshot);
 assert.equal(v.totals.total,1200);assert.equal(v.totals.overdue,1200);
 assert.equal(v.reviewSummary.withCause,1200);
 assert.deepEqual(v.recurringCauses.byCause,[{cause:"supply",count:1200,weeks:1,projects:120}]);
 assert.equal(serialize(snapshot),before);
 console.log("ATLAS_WEEKLY_REVIEW_SCALE_PASS projects=120 commitments=1200 elapsed_ms="+(Date.now()-start));
});
