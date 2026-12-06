import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {empty,createProject,editProject,createItem,editItem,removeItem,serialize,deserialize,validate} from "../src/core.mjs";
import {addTarget,planChange,decideChange} from "../src/trace.mjs";
import {captureWeeklyCommitments,weeklyCommitmentView} from "../src/weekly-commitments.mjs";
import {captureWeeklyReview} from "../src/weekly-review.mjs";
import {weeklyResponseIndex,weeklyReviewCauseKey,responseCauseKey} from "../src/weekly-response.mjs";
import {projectSignals,responseState,validCauseKey} from "../src/response.mjs";
import {projectImpact} from "../src/impact.mjs";
import {editorSpec,applyEditor} from "../src/editor.mjs";
import {setPlanWork,applyPlanAmendment} from "../src/plan-amendment.mjs";
import {capturePlanBaseline,comparePlanBaseline} from "../src/plan-baseline.mjs";
const weekStart="2026-12-07",asOf="2026-12-12",recordedAt=asOf+"T12:00:00.000Z";
const details={cause:"supply",explanation:"Материалы не доставлены",action:"Согласовать поставку материалов"};
const input=values=>({get:key=>values[key]??""});
const view=s=>weeklyCommitmentView(s,{weekStart,asOf});
const project=s=>s.projects[0];
function fixture(){
 const p=createProject(empty(),{name:"Монтаж"});let s=editProject(p.state,p.id,{status:"active",startDate:weekStart});
 const target=addTarget(s,p.id,{title:"Монтаж завершён",desired:"Узел проверен"});s=target.state;
 const w=createItem(s,p.id,{title:"Монтаж узла",assignee:"Бригада А",targetIds:[target.id]});s=w.state;
 const q=createProject(s,{name:"Соседний проект"});s=q.state;
 const original=captureWeeklyCommitments(s,{sourceRevision:s.revision,weekStart,asOf:weekStart,recordedAt:weekStart+"T12:00:00.000Z",
  entries:[{projectId:p.id,workId:w.id,agreedFinish:"2026-12-11",expectedResult:"Готовый узел"}]});
 const c=original.records[0].record;
 const reviewed=captureWeeklyReview(original.state,{sourceRevision:original.state.revision,projectId:p.id,commitmentId:c.id,asOf,recordedAt,details});
 const key=weeklyReviewCauseKey(reviewed.review.id);
 return {s:reviewed.state,p:p.id,q:q.id,w:w.id,t:target.id,c,review:reviewed.review,key,action:"respond:"+encodeURIComponent(key)};
}
function propose(f){const spec=editorSpec(project(f.s),f.action);return applyEditor(f.s,f.p,f.action,input({title:spec.fields[0].value,description:spec.fields[1].value}));}
test("Weekly review enters the original cause and proposal route with explicit current Work targets",()=>{
 const f=fixture(),before=serialize(f.s),p=project(f.s);
 assert.equal(validCauseKey(p,f.key),true);
 const signal=projectSignals(p,projectImpact(p)).find(r=>r.key===f.key);
 assert.equal(signal.proposalTitle,details.action);assert.deepEqual(signal.targetIds,[f.t]);
 assert.equal(responseState(p,projectImpact(p)).rows.find(r=>r.key===f.key).needsProposal,true);
 assert.equal(view(f.s).correctiveSummary.needsProposal,1);
 const made=propose(f),c=project(made.state).changes[0];
 assert.equal(made.changeId,c.id);assert.equal(responseCauseKey(c),f.key);assert.equal(c.weeklyReviewId,f.review.id);assert.equal(c.causeKey,undefined);assert.equal(c.status,"proposed");
 assert.equal(c.title,details.action);assert.match(c.description,/Материалы не доставлены/);
 assert.equal(made.state.revision,f.s.revision+1);assert.equal(serialize(f.s),before);
 const stripped=structuredClone(made.state);delete stripped.projects[0].changes;delete stripped.projects[0].findings;
 // The original trace helper may initialize absent arrays; no other field changes.
 const expected=structuredClone(f.s);delete expected.projects[0].changes;delete expected.projects[0].findings;
 stripped.revision=expected.revision;assert.deepEqual(stripped,expected);
 const v=view(made.state);assert.equal(v.correctiveSummary.proposed,1);assert.equal(v.correctiveSummary.needsProposal,0);
 assert.equal(v.records[0].correctiveResponses[0].proposal.id,c.id);
 assert.deepEqual(deserialize(serialize(made.state)),made.state);
});
test("The ordinary approval and linked Work require explicit steps and never change the original obligation",()=>{
 const f=fixture(),made=propose(f),id=made.changeId;
 const create="work-change:"+id;
 assert.throws(()=>applyEditor(made.state,f.p,create,input({title:"Получить материалы",estimateDays:"1"})),/не утверждено/);
 let s=applyEditor(made.state,f.p,"change:"+id,input({status:"approved",rationale:"Проверили необходимость"})).state;
 assert.equal(view(s).correctiveSummary.approved,1);
 assert.equal(responseState(project(s),projectImpact(project(s))).rows.find(r=>r.key===f.key).approvedWithoutWork,true);
 s=applyEditor(s,f.p,create,input({title:"Получить материалы",assignee:"Снабжение",estimateDays:"2"})).state;
 const work=project(s).items.find(w=>w.changeId===id);
 assert.ok(work);assert.equal(work.state,"todo");assert.equal(work.assignee,"Снабжение");assert.equal(work.estimateDays,2);
 assert.deepEqual(work.targetIds,[f.t]);assert.deepEqual(project(s).items.find(w=>w.id===f.w),project(f.s).items[0]);
 assert.deepEqual(project(s).weeklyCommitments,project(f.s).weeklyCommitments);
 assert.deepEqual(project(s).weeklyCommitmentReviews,project(f.s).weeklyCommitmentReviews);
 assert.deepEqual(s.projects[1],f.s.projects[1]);assert.equal(view(s).correctiveSummary.linkedWorks,1);
 assert.equal(view(s).records[0].correctiveResponses[0].proposal.works[0].id,work.id);
 assert.equal(responseState(project(s),projectImpact(project(s))).rows.find(r=>r.key===f.key).approvedWithoutWork,false);
});
test("The same proposal can contain an ordinary separately approved and applied plan amendment",()=>{
 const f=fixture(),made=propose(f),id=made.changeId;
 let s=setPlanWork(made.state,f.p,id,{itemId:f.w,estimateDays:3}).state;
 assert.equal(project(s).items[0].estimateDays,1);
 assert.throws(()=>applyPlanAmendment(s,f.p,id));
 s=decideChange(s,f.p,id,{status:"approved",rationale:"Проверили изменение длительности"}).state;
 assert.equal(project(s).items[0].estimateDays,1);
 const applied=applyPlanAmendment(s,f.p,id).state;
 assert.equal(project(applied).items[0].estimateDays,3);
 assert.deepEqual(project(applied).weeklyCommitments,project(f.s).weeklyCommitments);
 assert.deepEqual(project(applied).weeklyCommitmentReviews,project(f.s).weeklyCommitmentReviews);
 const v=view(applied);assert.equal(v.records[0].correctiveResponses[0].proposal.planApplied,true);
});
test("A review cannot create duplicate or directly approved changes, including deferred and rejected histories",()=>{
 const f=fixture();
 assert.throws(()=>planChange(f.s,f.p,{title:"Обход",causeKey:f.key,status:"approved"}),/не допускает/);
 const made=propose(f),id=made.changeId;
 assert.throws(()=>planChange(made.state,f.p,{title:"Повтор",causeKey:f.key}),/уже связан/);
 const rejected=decideChange(made.state,f.p,id,{status:"rejected",rationale:"Не требуется"}).state;
 assert.throws(()=>planChange(rejected,f.p,{title:"Повтор",causeKey:f.key}),/уже связан/);
 assert.equal(view(rejected).correctiveSummary.rejected,1);
 assert.equal(view(rejected).correctiveSummary.needsProposal,0);
 assert.equal(projectSignals(project(rejected),projectImpact(project(rejected))).some(x=>x.key===f.key),false);
 const deferred=decideChange(made.state,f.p,id,{status:"deferred",rationale:"Позже"}).state;
 assert.equal(responseState(project(deferred),projectImpact(project(deferred))).rows.find(r=>r.key===f.key).needsProposal,false);
});
test("A later review may propose a new action without erasing older linked changes or inventing another for the old review",()=>{
 const f=fixture(),made=propose(f);
 const next=captureWeeklyReview(made.state,{sourceRevision:made.state.revision,projectId:f.p,commitmentId:f.c.id,asOf,recordedAt,
  details:{...details,cause:"technical",action:"Проверить чертёж"}});
 const rows=view(next.state).records[0].correctiveResponses;
 assert.equal(rows.length,2);assert.equal(rows[0].proposal.id,made.changeId);assert.equal(rows[0].canPropose,false);
 assert.equal(rows[1].canPropose,true);assert.equal(view(next.state).correctiveSummary.needsProposal,1);
 assert.equal(view(next.state).correctiveSummary.proposed,1);
 const other=captureWeeklyReview(f.s,{sourceRevision:f.s.revision,projectId:f.p,commitmentId:f.c.id,asOf,recordedAt,details});
 assert.throws(()=>planChange(other.state,f.p,{title:"Устаревшее действие",causeKey:f.key}),/заменён новым/);
 assert.equal(weeklyResponseIndex(project(other.state)).byReview.get(f.review.id).canPropose,false);
});
test("Review provenance remains valid after deleting the original Work; foreign and duplicate cause references are rejected",()=>{
 const f=fixture(),removed=removeItem(f.s,f.p,f.w);
 const signal=projectSignals(project(removed),projectImpact(project(removed))).find(r=>r.key===f.key);
 assert.deepEqual(signal.targetIds,[]);
 const made=planChange(removed,f.p,{title:details.action,causeKey:f.key});
 assert.equal(view(made.state).records[0].status,"missing");
 assert.equal(view(made.state).records[0].correctiveResponses[0].proposal.id,made.id);
 const invalid=structuredClone(made.state);invalid.projects[0].changes.push({...invalid.projects[0].changes[0],id:"duplicate"});
 assert.throws(()=>validate(invalid),/одно связанное изменение/);
 const forged=structuredClone(made.state);forged.projects[0].changes[0].weeklyReviewId="foreign";
 assert.throws(()=>validate(forged),/Invalid weekly review reference/);
 const rawKey=structuredClone(made.state);delete rawKey.projects[0].changes[0].weeklyReviewId;rawKey.projects[0].changes[0].causeKey=f.key;
 assert.throws(()=>validate(rawKey),/Invalid change record/);
 const double=structuredClone(made.state);double.projects[0].changes[0].causeKey="criteria-missing";
 assert.throws(()=>validate(double),/Invalid weekly review reference/);
 assert.throws(()=>planChange(made.state,f.q,{title:"Чужая причина",causeKey:f.key}),/Unknown response cause/);
});

test("Weekly action UI opens only the original proposal editor and exact Change and Work routes",()=>{
 const source=path=>readFileSync(new URL(path,import.meta.url),"utf8");
 const ui=source("../desktop/src/AtlasWeeklyCommitments.tsx"),review=source("../desktop/src/AtlasWeeklyReview.tsx"),main=source("../desktop/src/main.tsx");
 assert.match(ui,/onPropose=\{onPropose\} onOpenChange=\{onOpenChange\} onWork=\{onWork\}/);
 assert.match(review,/onPropose\(row.projectId,response.causeKey\)/);
 assert.match(review,/onOpenChange\(row.projectId,change.id\)/);
 assert.match(review,/onWork\(row.projectId,w.id\)/);
 assert.match(main,/onPropose:\(pid,key\)=>openEditorFor\(pid,"respond:"\+encodeURIComponent\(key\)\)/);
 assert.match(main,/onOpenChange:\(pid,id\)=>openProjectTab\(pid,"changes",id\)/);
 assert.match(main,/editor.action.startsWith\("respond:weekly-review%3A"\)&&result.changeId&&formProject/);
 assert.doesNotMatch(review,/nativeInvoke|localStorage|planChange\(|createItem\(/);
});

test("Initial responsible assignment belongs to the reference plan; a later assignment is a genuine third deviation",()=>{
 const a=createProject(empty(),{name:"План / факт"});let s=editProject(a.state,a.id,{startDate:"2026-11-03"});
 const ids=[];
 for(let i=0;i<3;i++){const w=createItem(s,a.id,{title:"Работа "+i,assignee:i===2?"Бригада Б":""});s=w.state;ids.push(w.id)}
 s=capturePlanBaseline(s,a.id,{name:"Контрольный план",recordedAt:"2026-11-30T12:00:00.000Z"}).state;
 s=editItem(s,a.id,ids[0],{actualStartDate:"2026-11-08"});
 s=editItem(s,a.id,ids[1],{actualFinishDate:"2026-11-12"});
 assert.deepEqual(comparePlanBaseline(s,a.id).rows.filter(r=>r.changed).map(r=>r.id),ids.slice(0,2));
 const changed=editItem(s,a.id,ids[2],{assignee:"Бригада В"});
 const result=comparePlanBaseline(changed,a.id);
 assert.equal(result.totals.changed,3);
 assert.ok(result.rows.find(r=>r.id===ids[2]).reasons.includes("Изменён ответственный"));
});
test("Installed qualification witnesses the ordinary proposal, separate approval and exact linked Work navigation",()=>{
 const route=readFileSync(new URL("../desktop/tests/installed-atlas-unified-network.py",import.meta.url),"utf8");
 const fixture=readFileSync(new URL("./fixtures/atlas-unified-network.mjs",import.meta.url),"utf8");
 assert.match(route,/ATLAS_WEEKLY_RESPONSE_NATIVE_PROPOSAL_SAVE_PASS/);
 assert.match(route,/ATLAS_WEEKLY_RESPONSE_NATIVE_APPROVAL_WORK_PASS/);
 assert.match(route,/ATLAS_WEEKLY_RESPONSE_NATIVE_COLD_ROUTES_PASS/);
 assert.match(route,/correction\['weeklyReviewId'\]==review\['id'\]/);
 assert.match(route,/'causeKey' not in correction/);
 assert.match(route,/acted\['weeklyCommitments'\]==before_correction\['weeklyCommitments'\]/);
 assert.match(route,/action_work\['changeId'\]==correction\['id'\]/);
 assert.ok(fixture.indexOf('assignee:"Проверочная бригада Б"')<fixture.indexOf('snapshot=capturePlanBaseline'));
 assert.match(fixture,/ATLAS_UNIFIED_NETWORK_BASELINE_WITNESS_PASS/);
});

test("Exact Work-table editor witness follows the original Work form contract, not the inspector action label",()=>{
 const f=fixture();
 const spec=editorSpec(project(f.s),"work:"+f.w,f.s);
 assert.equal(spec.title,"Работа: Монтаж узла");
 assert.equal(spec.fields.find(x=>x.name==="title").label,"Название работы");
 assert.equal(spec.fields.find(x=>x.name==="title").value,"Монтаж узла");
 const route=readFileSync(new URL("../desktop/tests/installed-atlas-unified-network.py",import.meta.url),"utf8");
 assert.match(route,/d\.window_title_contains\('Форма: Работа: '\+title,25\)/);
 assert.match(route,/field=v\.editor_field\('Название работы',types=\('Edit',\)\)/);
 assert.match(route,/assert field\.get_value\(\)==title/);
 assert.match(route,/assert_work_editor\('Dense Work 0329'\)/);
 assert.match(route,/assert_work_editor\('Receive missing supply'\)/);
});

test("Cold weekly Change navigation proves the exact existing approved proposal by its real linked-Work action without saving",()=>{
 const f=fixture(),made=propose(f);
 const approved=decideChange(made.state,f.p,made.changeId,{status:"approved",rationale:"Проверено"}).state;
 const spec=editorSpec(project(approved),"work-change:"+made.changeId,approved);
 assert.equal(spec.title,"Работа по утверждённому изменению");
 assert.equal(spec.fields.find(x=>x.name==="title").value,details.action);
 const route=readFileSync(new URL("../desktop/tests/installed-atlas-unified-network.py",import.meta.url),"utf8");
 assert.match(route,/d\.window_title_contains\('Project 118 — Изменения',25\)/);
 assert.match(route,/click\('＋ Ещё связанная работа',scope=correction_scope\)/);
 assert.match(route,/editor_field\('Конкретная работа',types=\('Edit',\)\)\.get_value\(\)==correction_title/);
 assert.match(route,/native\.click_named_after_scroll\('Отмена','Button'\)/);
 assert.match(route,/ATLAS_WEEKLY_RESPONSE_NATIVE_COLD_CHANGE_PASS/);
});
