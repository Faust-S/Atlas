import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {empty,createProject,editProject,createItem,editItem,removeItem,serialize,deserialize,validate,connect} from "../src/core.mjs";
import {addPlanningResource} from "../src/resource-planning.mjs";
import {portfolioPlanningProjection} from "../src/portfolio-resources.mjs";
import {weekStartFor,weekBounds,weeklyWorkKey} from "../src/weekly-commitment-records.mjs";
import {weeklyCommitmentView,captureWeeklyCommitments} from "../src/weekly-commitments.mjs";
const weekStart="2026-12-07",asOf=weekStart,recordedAt=weekStart+"T10:00:00.000Z";
const options=(s,entries,patch={})=>({sourceRevision:s.revision,weekStart,asOf,recordedAt,entries,...patch});
const entry=(p,w,patch={})=>({projectId:p,workId:w,agreedFinish:"2026-12-11",expectedResult:"Испытанный узел передан",...patch});
const view=(s,patch={})=>weeklyCommitmentView(s,{weekStart,asOf,...patch});
function fixture(n=1){
 const a=createProject(empty(),{name:"Монтаж"});
 let s=editProject(a.state,a.id,{startDate:weekStart,status:"active"});
 const ids=[];
 for(let i=0;i<n;i++){const w=createItem(s,a.id,{title:"Работа "+i,assignee:"Бригада А"});s=w.state;ids.push(w.id)}
 const b=createProject(s,{name:"Снабжение"});s=editProject(b.state,b.id,{startDate:weekStart,status:"active"});
 const w=createItem(s,b.id,{title:"Материалы",assignee:"Бригада Б"});s=w.state;
 return {s,p:a.id,ids,q:b.id,w:w.id};
}
test("Monday week boundaries remain civil dates across months and years",()=>{
 assert.equal(weekStartFor("2026-12-13"),weekStart);
 assert.deepEqual(weekBounds("2026-12-28"),{weekStart:"2026-12-28",weekEnd:"2027-01-03"});
 assert.throws(()=>weekBounds("2026-12-08"),/понедельник/);
 assert.throws(()=>weekStartFor("2026-02-30"),/действительную/);
});
test("An explicit cross-project batch is atomic and changes only historical records and revision",()=>{
 const {s,p,ids,q,w}=fixture(),before=serialize(s),projection=portfolioPlanningProjection(s);
 const v=view(s,{projection});assert.equal(v.candidates.length,2);
 const got=captureWeeklyCommitments(s,options(s,[entry(p,ids[0]),entry(q,w)],{projection}));
 assert.equal(got.count,2);assert.equal(got.state.revision,s.revision+1);assert.equal(serialize(s),before);
 const stripped=structuredClone(got.state);stripped.revision=s.revision;
 for(const project of stripped.projects)delete project.weeklyCommitments;
 assert.deepEqual(stripped,s);
 assert.equal(got.state.projects[0].weeklyCommitments[0].sourceRevision,s.revision);
 assert.equal(got.state.projects[0].weeklyCommitments[0].assignee,"Бригада А");
 const reloaded=deserialize(serialize(got.state));assert.deepEqual(reloaded,got.state);
 const report=view(reloaded);assert.equal(report.records.length,2);assert.equal(report.candidates.length,0);
 assert.equal(report.totals.pending,2);assert.equal(report.byAssignee.length,2);
});
test("Reject stale, duplicate, unknown, empty, backdated and past-week submissions without mutation",()=>{
 const {s,p,ids}=fixture(),e=entry(p,ids[0]),before=serialize(s);
 for(const [rows,patch] of [[[e],{sourceRevision:s.revision-1}],[[e,e],{}],
  [[entry(p,"missing")],{}],[[entry(p,ids[0],{expectedResult:" "})],{}],
  [[entry(p,ids[0],{agreedFinish:"2026-12-06"})],{}],[[entry(p,ids[0],{agreedFinish:"2026-12-14"})],{}],
  [[e],{asOf:"2026-12-14",recordedAt:"2026-12-14T10:00:00.000Z"}],
  [[e],{asOf:"2026-12-12",recordedAt:"2026-12-12T10:00:00.000Z"}],[[e],{recordedAt:"2026-11-01T10:00:00.000Z"}],
  [[{...e,assignee:"подмена"}],{}],[[],{}]]){
  assert.throws(()=>captureWeeklyCommitments(s,options(s,rows,patch)));assert.equal(serialize(s),before);
 }
 const saved=captureWeeklyCommitments(s,options(s,[e])).state;
 assert.throws(()=>captureWeeklyCommitments(saved,options(saved,[e])),/повторяется/);
 assert.equal(view(saved,{asOf:"2026-12-14"}).canCapture,false);
});
test("Identical Work IDs in two projects are independent commitments",()=>{
 const {s,p,ids,q,w}=fixture(),copy=structuredClone(s);copy.projects[1].items[0].id=ids[0];validate(copy);
 const saved=captureWeeklyCommitments(copy,options(copy,[entry(p,ids[0]),entry(q,ids[0])])).state;
 const report=view(saved);assert.equal(report.records.length,2);
 assert.equal(new Set(report.records.map(r=>r.key)).size,2);
 assert.notEqual(weeklyWorkKey(p,ids[0]),weeklyWorkKey(q,ids[0]));
});
test("Week candidates preserve actual plan constraints and refuse an unassigned work",()=>{
 const {s,p,ids,q,w}=fixture(3);
 let next=editItem(s,p,ids[0],{assignee:""});
 next=editItem(next,p,ids[1],{notBeforeDate:"2026-12-20"});
 next=editItem(next,p,ids[2],{state:"blocked"});
 const v=view(next);
 assert.equal(v.candidates.find(r=>r.workId===ids[0]).canCommit,false);
 assert.ok(!v.candidates.some(r=>r.workId===ids[1]));
 assert.ok(v.candidates.find(r=>r.workId===ids[2]).reasons.some(r=>/заблокирован/.test(r)));
 assert.throws(()=>captureWeeklyCommitments(next,options(next,[entry(p,ids[0])])),/ответственного/);
 const got=captureWeeklyCommitments(next,options(next,[entry(p,ids[2])]));
 assert.equal(got.state.projects[0].items[2].state,"blocked");
 assert.equal(got.state.projects[0].weeklyCommitments[0].planningCategory,"attention");
});
test("Existing capacity conflicts appear on each affected candidate and are not silently resolved",()=>{
 const {s,p,ids}=fixture(2);const r=addPlanningResource(s,{label:"Кран",capacityPct:100});
 let next=editItem(r.state,p,ids[0],{resourceId:r.id,allocationPct:100,estimateDays:2});
 next=editItem(next,p,ids[1],{resourceId:r.id,allocationPct:100,estimateDays:2});
 const rows=view(next).candidates.filter(r=>r.projectId===p);
 assert.equal(rows.length,2);assert.ok(rows.every(r=>r.reasons.some(v=>/Перегрузка/.test(v))));
});
test("Current fact distinguishes on-time, late, overdue, unconfirmed and removed; assignments remain historical",()=>{
 const {s,p,ids}=fixture(6);
 let next=captureWeeklyCommitments(s,options(s,ids.map(w=>entry(p,w)))).state;
 const prior=structuredClone(next.projects[0].weeklyCommitments);
 next=editItem(next,p,ids[0],{state:"done",actualFinishDate:"2026-12-11",assignee:"Другая бригада"});
 next=editItem(next,p,ids[1],{state:"done",actualFinishDate:"2026-12-12"});
 next=editItem(next,p,ids[3],{state:"done"});
 next=removeItem(next,p,ids[4]);
 next=editItem(next,p,ids[5],{state:"done",actualFinishDate:"2026-12-15"});
 const report=view(next,{asOf:"2026-12-14"});
 assert.deepEqual(report.totals,{total:6,pending:0,recorded_on_time:1,recorded_late:1,overdue:1,review:2,missing:1});
 const first=report.records.find(r=>r.workId===ids[0]);assert.equal(first.assignee,"Бригада А");assert.equal(first.assigneeChanged,true);
 assert.equal(report.records.find(r=>r.workId===ids[1]).lateDays,1);
 assert.equal(report.records.find(r=>r.workId===ids[2]).lateDays,3);
 assert.deepEqual(next.projects[0].weeklyCommitments,prior);
 assert.equal(report.byAssignee[0].total,6);
});
test("Declared completion with conflicting predecessor facts does not count as on-time",()=>{
 const {s,p,ids}=fixture(2);let next=connect(s,p,ids[0],ids[1]);
 next=captureWeeklyCommitments(next,options(next,[entry(p,ids[1])])).state;
 next=editItem(next,p,ids[1],{state:"done",actualFinishDate:"2026-12-10"});
 assert.equal(view(next,{asOf:"2026-12-11"}).records[0].status,"review");
});
test("A new week's commitment does not rewrite previous deadlines and deleted Work history survives",()=>{
 const {s,p,ids}=fixture();let next=captureWeeklyCommitments(s,options(s,[entry(p,ids[0])])).state;
 const first=structuredClone(next.projects[0].weeklyCommitments[0]);
 next=captureWeeklyCommitments(next,options(next,[entry(p,ids[0],{agreedFinish:"2026-12-18"})],{weekStart:"2026-12-14",asOf:"2026-12-14",recordedAt:"2026-12-14T10:00:00.000Z"})).state;
 assert.equal(next.projects[0].weeklyCommitments.length,2);assert.deepEqual(next.projects[0].weeklyCommitments[0],first);
 next=removeItem(next,p,ids[0]);assert.equal(view(next,{asOf:"2026-12-21"}).records[0].status,"missing");
});
test("The existing snapshot validator rejects corrupt historical commitments",()=>{
 const {s,p,ids}=fixture(),saved=captureWeeklyCommitments(s,options(s,[entry(p,ids[0])])).state;
 for(const change of [r=>r.agreedFinish="2026-12-14",r=>r.sourceRevision=saved.revision,r=>r.assignee="",
  r=>r.expectedResult=" ",r=>r.extra=true,r=>r.recordedAt="bad",r=>r.planningCategory="recorded"]){
  const invalid=structuredClone(saved);change(invalid.projects[0].weeklyCommitments[0]);assert.throws(()=>validate(invalid));
 }
 const duplicate=structuredClone(saved);duplicate.projects[0].weeklyCommitments.push({...duplicate.projects[0].weeklyCommitments[0],id:"another"});
 assert.throws(()=>validate(duplicate),/Повторное/);
});

test("Weekly commitments use the existing home, Work, execution review, and guarded ordinary Save path",()=>{
 const source=path=>readFileSync(new URL(path,import.meta.url),"utf8");
 const week=source("../desktop/src/AtlasWeeklyCommitments.tsx"),workday=source("../desktop/src/AtlasWorkday.tsx"),
  home=source("../desktop/src/AtlasDashboard.tsx"),main=source("../desktop/src/main.tsx");
 assert.match(workday,/<AtlasWeeklyCommitments/);assert.match(home,/weekly=\{weekly\}/);
 assert.match(week,/onCapture\(prepared.current.source/);assert.match(week,/onWork\(row.projectId,row.workId\)/);assert.match(week,/onReview\(row.projectId,row.workId\)/);
 assert.match(main,/latestSnapshot.current!==source\|\|request.asOf!==localWorkdayDate\(\)/);
 assert.match(main,/captureWeeklyCommitments\(source,\{\.\.\.request,projection:planningProjection\}\)/);
 assert.match(main,/weeklyPendingRef.current&&!allowWeekly/);assert.match(main,/dirtyRef.current=dirty\|\|executionFactsPending\|\|weeklyPending/);
 const save=main.slice(main.indexOf(' const save=async()'),main.indexOf(' const saveAndClose=async()'));
 assert.match(save,/if\(executionFactsPendingRef.current\)/);
 assert.match(save,/if\(weeklyPendingRef.current\)/);
 assert.ok(save.indexOf('if(weeklyPendingRef.current)')<save.indexOf('await commitWithReadback'));
 assert.match(main,/statusLabel=\{editor\?"Форма не применена":weeklyPending\?"Подготовка обязательств"/);
 assert.match(home,/checked=\{layout.includes\(w.id\)\} disabled=\{weeklyPending\}/);
 assert.doesNotMatch(week,/localStorage|nativeInvoke|scheduleProject\(/);
});

test("Native qualification requires a real cross-project batch and exact cold restored head",()=>{
 const route=readFileSync(new URL("../desktop/tests/installed-atlas-unified-network.py",import.meta.url),"utf8");
 assert.match(route,/ATLAS_WEEKLY_COMMITMENTS_NATIVE_ATOMIC_SAVE_PASS/);
 assert.match(route,/ATLAS_WEEKLY_COMMITMENTS_NATIVE_COLD_RESTORE_PASS/);
 assert.match(route,/weekly_head\['revision'\]==assessed_head\['revision'\]\+1/);
 assert.match(route,/if k!='weeklyCommitments'/);
 assert.match(route,/assert d.head\(\)==weekly_head/);
 assert.match(route,/Сначала зафиксируйте или отмените подготовку недельных обязательств/);
});
