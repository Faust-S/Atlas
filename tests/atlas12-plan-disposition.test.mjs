import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {empty,createProject,editProject,createItem,serialize,deserialize} from '../src/core.mjs';
import {planChange,decideChange,addTarget,compareProject} from '../src/trace.mjs';
import {setPlanWork,applyPlanAmendment} from '../src/plan-amendment.mjs';
import {portfolioSchedule} from '../src/portfolio-schedule.mjs';
import {responseState,portfolioResponses,changePlanningState,renderProjectResponses} from '../src/response.mjs';
import {projectImpact} from '../src/impact.mjs';
import {buildPortfolioCommand,renderPortfolioCommandRows} from '../src/portfolio-command.mjs';
import {realityOverview} from '../src/reality-overview.mjs';

function fixture(){
 const p=createProject(empty(),{name:'Planning',type:'engineering'});
 let s=editProject(p.state,p.id,{startDate:'2026-11-23',dueDate:'2026-12-10'});
 const target=addTarget(s,p.id,{title:'Expected result',desired:'Reviewed output'});s=target.state;
 const w=createItem(s,p.id,{title:'Existing Work',targetIds:[target.id]});
 s=w.state;
 const q=planChange(s,p.id,{title:'Adjust existing Work',targetIds:[target.id],causeKey:'target-review:'+target.id});
 s=setPlanWork(q.state,p.id,q.id,{itemId:w.id,estimateDays:3}).state;
 return {s,pid:p.id,tid:target.id,wid:w.id,cid:q.id};
}
const approve=(s,pid,cid)=>decideChange(s,pid,cid,{status:'approved',rationale:'Reviewed planning change'}).state;
const project=(s)=>s.projects[0];
test('Approved concrete plan is pending application, not missing a new Work, and disappears from pending on apply',()=>{
 const f=fixture(),original=serialize(f.s);
 let s=approve(f.s,f.pid,f.cid);
 const pending=portfolioSchedule(s);
 assert.deepEqual(pending.byId.get(f.pid).pendingPlanChanges,[f.cid]);
 assert.deepEqual(pending.byId.get(f.pid).unplannedChanges,[]);
 assert.equal(pending.totals.pendingPlans,1);
 assert.equal(pending.byId.get(f.pid).needsReview,true);
 const response=responseState(project(s),projectImpact(project(s)));
 assert.equal(response.pendingPlans,1);assert.equal(response.approvedWithoutWork,0);
 assert.match(renderProjectResponses(project(s),projectImpact(project(s))),/Рассмотреть утверждённый план/);
 const command=buildPortfolioCommand(s),row=command.rows.find(r=>r.id===f.pid);
 const action=row.signals.find(r=>r.panel==='changes');
 assert.equal(action.ref,f.cid);assert.match(action.label,/ожидает применения/);
 assert.equal(command.totals.pendingPlans,1);
 assert.match(renderPortfolioCommandRows(command),/inspect:.*:changes:/);
 s=deserialize(serialize(applyPlanAmendment(s,f.pid,f.cid).state));
 const applied=portfolioSchedule(s),r=applied.byId.get(f.pid);
 assert.deepEqual(r.pendingPlanChanges,[]);assert.deepEqual(r.unplannedChanges,[]);
 assert.deepEqual(r.appliedPlanChanges,[f.cid]);assert.equal(r.needsReview,false);
 assert.equal(applied.totals.appliedPlans,1);
 assert.equal(project(s).items.length,1);
 assert.equal(project(s).items[0].changeId,project(f.s).items[0].changeId);
 assert.ok(!project(s).items[0].changeId);
 const done=responseState(project(s),projectImpact(project(s)));
 assert.equal(done.pendingPlans,0);assert.equal(done.appliedPlans,1);assert.equal(done.approvedWithoutWork,0);
 assert.equal(buildPortfolioCommand(s).totals.pendingPlans,0);
 assert.ok(buildPortfolioCommand(s).rows[0].signals.every(x=>!x.label.includes('без связанных работ')));
 assert.equal(serialize(f.s),original);
});
test('Root cause has separate precise actions for a generic change and a concrete pending plan',()=>{
 const f=fixture();
 const s=approve(f.s,f.pid,f.cid);
 const q=planChange(s,f.pid,{title:'Another approved action',targetIds:[f.tid],causeKey:'target-review:'+f.tid});
 const both=approve(q.state,f.pid,q.id),p=project(both);
 const cause=responseState(p,projectImpact(p)).rows.find(r=>r.key==='target-review:'+f.tid);
 assert.deepEqual(cause.pendingPlanIds,[f.cid]);assert.deepEqual(cause.workMissingIds,[q.id]);
 assert.equal(cause.approvedWithoutWork,true);
 const reality=realityOverview(p,compareProject(p),projectImpact(p)).rows.find(r=>r.id===f.tid);
 assert.equal(reality.cause.activeChange.id,q.id);
 assert.equal(reality.cause.pendingPlanChangeId,f.cid);
 assert.equal(reality.cause.workMissingChangeId,q.id);
 const scheduled=portfolioSchedule(both).byId.get(f.pid);
 assert.deepEqual(scheduled.pendingPlanChanges,[f.cid]);assert.deepEqual(scheduled.unplannedChanges,[q.id]);
 const stats=portfolioResponses(both,projectImpact);assert.equal(stats.pendingPlans,1);assert.equal(stats.approvedWithoutWork,1);
});
test('Unbound approved plan appears in the portfolio queue without requiring a fabricated cause',()=>{
 const f=fixture();
 const q=planChange(f.s,f.pid,{title:'Independent plan correction'});
 let s=setPlanWork(q.state,f.pid,q.id,{itemId:f.wid,estimateDays:5}).state;
 s=approve(s,f.pid,q.id);
 const model=buildPortfolioCommand(s),signal=model.rows[0].signals.find(r=>r.panel==='changes');
 assert.equal(model.totals.pendingPlans,1);assert.equal(signal.ref,q.id);
 assert.equal(responseState(project(s),projectImpact(project(s))).pendingPlans,0);
 assert.equal(portfolioSchedule(s).totals.pendingPlans,1);
});
test('Legacy linked Work and applied plan states stay distinct, even if a Work happens to be linked',()=>{
 const linked=new Set(['c']);
 assert.equal(changePlanningState({id:'c',status:'approved'},linked),'work_linked');
 assert.equal(changePlanningState({id:'d',status:'approved'},linked),'work_missing');
 assert.equal(changePlanningState({id:'c',status:'approved',planAmendments:[{}]},linked),'plan_pending');
 assert.equal(changePlanningState({id:'c',status:'implemented',planAppliedAt:'2026-11-24T00:00:00Z'},linked),'plan_applied');
 assert.equal(changePlanningState({id:'c',status:'proposed',planAmendments:[{}]},linked),'inactive');
});
test('Direct queue navigation and independent native qualifications preserve a strict final acceptance gate',()=>{
 const main=readFileSync(new URL('../desktop/src/main.tsx',import.meta.url),'utf8');
 const app=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
 const wf=readFileSync(new URL('../.github/workflows/atlas-0-11-v6-windows.yml',import.meta.url),'utf8');
 assert.match(main,/openProjectTab\(projectId,target,validChange\?signal.ref!\:null\)/);
 assert.match(main,/r\.cause\.pendingPlanChangeId/);
 assert.match(app,/changes:"#atlas-plan-amendments"/);
 assert.match(wf,/Atlas-0.13-unqualified-candidate-/);
 assert.match(wf,/id: resource_qualification\s+continue-on-error: true/);
 assert.match(wf,/id: compound_qualification\s+continue-on-error: true/);
 assert.match(wf,/steps\.resource_qualification\.outcome/);
 assert.match(wf,/steps\.compound_qualification\.outcome/);
 assert.match(wf,/id: recovery_qualification\s+continue-on-error: true/);
 assert.match(wf,/steps\.recovery_qualification\.outcome/);
 const gate=wf.indexOf('Require all independent native qualifications');
 const accepted=wf.search(/Preserve accepted (?:development|stable candidate) installer and SHA-256/);
 assert.ok(gate>=0&&accepted>gate);
});

test('Native v6 project tabs use the actual workspace top and selected plan appears before amendment table',()=>{
 const main=readFileSync(new URL('../desktop/src/main.tsx',import.meta.url),'utf8');
 const css=readFileSync(new URL('../desktop/src/style.css',import.meta.url),'utf8');
 const driver=readFileSync(new URL('../desktop/tests/installed-atlas12-resource-alternatives.py',import.meta.url),'utf8');
 assert.match(css,/\.atlas-v6-shell \.atlas-compact-tabs\{display:none;top:0\}/);
 assert.match(css,/\.workspace:has\(\.atlas-compact-tabs\)\{scroll-padding-top:64px\}/);
 const jump=main.slice(main.indexOf('const card=changeCardRef.current;'),main.indexOf('const portfolioSearchIndex='));
 assert.match(jump,/scrollIntoView\(\{block:"start",behavior:"auto"\}\)/);
 const card=main.slice(main.indexOf('role="group" aria-label={"Изменение: "+c.title'));
 const forecast=card.indexOf('forecastId===c.id&&!!c.planAmendments?.length&&!c.planAppliedAt&&<AmendmentForecast');
 const table=card.indexOf('!!c.planAmendments?.length&&<div className="table-scroll"><table>');
 assert.ok(forecast>=0&&table>forecast);
 const native=readFileSync(new URL('../desktop/tests/installed-atlas11-v6-design.py',import.meta.url),'utf8');
 const impact=readFileSync(new URL('../desktop/tests/installed-atlas11-portfolio-impact.py',import.meta.url),'utf8');
 assert.match(native,/\.from_point\(x,y\)\.element_info/);
 assert.match(driver,/physical_button_point=native\.physical_button_point/);
 assert.match(native,/def click_named_after_scroll\(name,role="Button"\)/);
 assert.match(native,/len\(named\)==1 and len\(physical\)==1/);
 assert.match(native,/if current==previous:/);
 assert.match(impact,/native\.click_named_after_scroll\(/);
 assert.match(driver,/find_resource_control\(name,'Button',require_hit=True,scope=scope\)/);
 assert.match(driver,/point=physical_button_point\(control\)/);
 assert.match(driver,/mouse\.click\(coords=point\)/);
});


test('Restored combined proposal uses its own accessible count and named actions, with separate approval and apply',()=>{
 const main=readFileSync(new URL('../desktop/src/main.tsx',import.meta.url),'utf8');
 const driver=readFileSync(new URL('../desktop/tests/installed-atlas12-resource-alternatives.py',import.meta.url),'utf8');
 const native=readFileSync(new URL('../desktop/tests/installed-atlas-unified-network.py',import.meta.url),'utf8');
 assert.ok(main.includes('{"Корректировок: "+c.planAmendments.length+" · "+(c.planAppliedAt?"Применено "+c.planAppliedAt:"Пока не применено")}'));
 assert.ok(driver.includes("root.descendants(control_type='Group')"));
 assert.ok(driver.includes("if len(groups)>1:raise AssertionError('Ambiguous native action group: '+scope)"));
 assert.ok(driver.includes("if not groups:return []"));
 assert.ok(driver.includes("root=groups[0]"));
 const afterRestart=native.slice(native.indexOf("print('ATLAS_UNIFIED_NATIVE_COMBINED_DRAFT_SAVE_PASS'"));
 const steps=["assert d.head()==drafted and base.stored_project(drafted,'load-project-118')==p",
  "find('Корректировок: 2 · Пока не применено',contains=True,scope=scope)",
  "click('Сценарий до / после',scope=scope)",
  "find('Последствия относительно текущего плана',contains=True,scope=scope)",
  "click('Решение',scope=scope)","d.window_title_contains('Форма: Решение: '+title,25)",
  "v.await_no_form()","click('Применить утверждённый план',scope=scope)","native.click_named('Сохранить','Button')",
  "assert applied['changes'][-1]['status']=='approved'",
  "assert d.head()==committed and base.stored_project(committed,'load-project-118')==applied"];
 let cursor=-1;
 for(const step of steps){const next=afterRestart.indexOf(step,cursor+1);assert.ok(next>cursor,step);cursor=next;}
});
