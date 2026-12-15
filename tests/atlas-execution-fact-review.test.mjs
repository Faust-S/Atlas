import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {empty,createProject,editProject,createItem,editItem,connect,reviewExecutionFacts,serialize,deserialize} from '../src/core.mjs';
import {captureExecutionReview,captureExecutionAssessment,forecastProjectExecution} from '../src/execution-forecast.mjs';
import {capturePlanBaseline} from '../src/plan-baseline.mjs';
import {calculatePlanningRequest} from '../desktop/src/planning-worker-protocol.mjs';
import {desktopLoadPortfolio} from './fixtures/desktop-portfolio-120.mjs';
const asOf='2026-12-05',recordedAt='2026-12-05T12:00:00.000Z';
function fixture(){
 const p=createProject(empty(),{name:'Installation'});let s=editProject(p.state,p.id,{startDate:'2026-12-01',dueDate:'2026-12-10'});
 const a=createItem(s,p.id,{title:'Supply'}),b=createItem(a.state,p.id,{title:'Install'}),c=createItem(b.state,p.id,{title:'Inspect'});
 s=editItem(c.state,p.id,a.id,{estimateDays:2});s=editItem(s,p.id,b.id,{estimateDays:4});s=connect(s,p.id,a.id,b.id);s=connect(s,p.id,b.id,c.id);
 s=capturePlanBaseline(s,p.id,{name:'Control',recordedAt}).state;
 const other=createProject(s,{name:'Unrelated'});return {s:other.state,p:p.id,a:a.id,b:b.id,c:c.id};
}
const fact=(workId,state='todo',actualStartDate=null,actualFinishDate=null)=>({workId,state,actualStartDate,actualFinishDate});
const factsFor=f=>[fact(f.a,'done','2026-12-01','2026-12-03'),fact(f.b,'in_progress','2026-12-03')];
const optionsFor=f=>({asOf,remaining:[{workId:f.b,days:2}],usePlanForUnstarted:true});
test('Preview multiple explicit facts at once without changing source, plan or result acceptance',()=>{
 const f=fixture(),before=serialize(f.s),facts=factsFor(f),preview=reviewExecutionFacts(f.s,f.p,asOf,facts);
 assert.equal(preview.revision,f.s.revision+1);assert.equal(serialize(f.s),before);
 let expected=structuredClone(f.s);expected.revision++;for(const row of facts){const w=expected.projects[0].items.find(x=>x.id===row.workId);w.state=row.state;if(row.actualStartDate)w.actualStartDate=row.actualStartDate;if(row.actualFinishDate)w.actualFinishDate=row.actualFinishDate;}
 assert.deepEqual(preview,expected);assert.equal(reviewExecutionFacts(f.s,f.p,asOf,[]),f.s);assert.equal(reviewExecutionFacts(f.s,f.p,asOf,[fact(f.a)]),f.s);
});
test('Worker projection on staged facts is explicitly recorded into the same original project with before/after history',()=>{
 const f=fixture(),facts=factsFor(f),options=optionsFor(f),preview=reviewExecutionFacts(f.s,f.p,asOf,facts);
 const w=calculatePlanningRequest({requestId:1,kind:'project-execution',snapshot:preview,projectId:f.p,options});assert.equal(w.ok,true);assert.equal(w.value.available,true);assert.equal(w.value.finish,'2026-12-08');
 const saved=captureExecutionReview(f.s,f.p,options,w.value,facts,recordedAt);
 assert.equal(saved.state.revision,f.s.revision+2);assert.equal(saved.record.sourceRevision,preview.revision);assert.equal(saved.record.factReview.sourceRevision,f.s.revision);
 assert.equal(saved.record.factReview.changes.length,2);assert.deepEqual(saved.record.factReview.changes[0].before,{state:'todo',actualStartDate:null,actualFinishDate:null});
 assert.deepEqual(saved.record.factReview.changes[0].after,{state:'done',actualStartDate:'2026-12-01',actualFinishDate:'2026-12-03'});
 assert.equal(saved.record.inputs.remaining[0].basis.actualStart,'2026-12-03');assert.equal(w.value.readiness.acceptanceConfirmed,false);
 const copy=structuredClone(saved.state);delete copy.projects[0].executionAssessments;copy.revision--;assert.deepEqual(copy,preview);
 assert.deepEqual(deserialize(serialize(saved.state)),saved.state);
 const correction=editItem(saved.state,f.p,f.a,{actualFinishDate:'2026-12-04'});assert.deepEqual(correction.projects[0].executionAssessments[0],saved.record);
});
test('Explicit corrections and absent dates remain distinct from plan dates and acceptance',()=>{
 const f=fixture(),s=reviewExecutionFacts(f.s,f.p,asOf,[fact(f.a,'done')]);
 assert.equal(s.projects[0].items[0].state,'done');assert.equal(s.projects[0].items[0].actualFinishDate,undefined);
 const options={asOf,usePlanForUnstarted:true,remaining:[{workId:f.a,days:0}]},result=forecastProjectExecution(s,f.p,options);
 assert.equal(result.available,false);assert.ok(result.rows[0].issues.some(x=>x.includes('заявлено')));
 const saved=captureExecutionReview(f.s,f.p,options,result,[fact(f.a,'done')],recordedAt);
 assert.equal(saved.record.summary.kind,'unavailable');assert.equal(saved.record.factReview.changes[0].after.actualFinishDate,null);
 const restored=reviewExecutionFacts(saved.state,f.p,asOf,[fact(f.a,'todo')]);assert.equal(restored.projects[0].items[0].state,'todo');
});
test('Reject invalid rows atomically, including unknown work, duplicate identity, future and reversed dates, and forbidden fields',()=>{
 const f=fixture(),original=serialize(f.s),valid=factsFor(f)[0];
 for(const edits of [[valid,fact('missing')],[valid,valid],[fact(f.a,'not-a-state')],[fact(f.a,'done','2026-12-06')],[fact(f.a,'done','2026-12-04','2026-12-02')],[{...valid,estimateDays:1}],[{...valid,actualStartDate:''}],[{...valid,actualStartDate:'2026-02-30'}]]){
  assert.throws(()=>reviewExecutionFacts(f.s,f.p,asOf,edits));assert.equal(serialize(f.s),original);
 }
 assert.throws(()=>reviewExecutionFacts(f.s,f.p,'2026-02-30',[valid]));
});
test('Refuse stale or altered fact previews; an ordinary forecast record has no fabricated fact review',()=>{
 const f=fixture(),facts=factsFor(f),options=optionsFor(f),preview=reviewExecutionFacts(f.s,f.p,asOf,facts),r=forecastProjectExecution(preview,f.p,options);
 assert.throws(()=>captureExecutionReview(f.s,f.p,options,r,[facts[0],fact(f.b,'blocked','2026-12-03')],recordedAt),/Условия/);
 assert.throws(()=>captureExecutionReview(editProject(f.s,f.p,{name:'Changed'}),f.p,options,r,facts,recordedAt),/редакция/);
 const oldOptions={asOf,usePlanForUnstarted:true},v=forecastProjectExecution(f.s,f.p,oldOptions),old=captureExecutionAssessment(f.s,f.p,oldOptions,v,recordedAt),next=captureExecutionReview(f.s,f.p,oldOptions,v,[],recordedAt);
 assert.equal(Object.hasOwn(old.record,'factReview'),false);assert.equal(Object.hasOwn(next.record,'factReview'),false);assert.equal(next.state.revision,f.s.revision+1);
});
test('Persisted review validation rejects false revision, duplicate, unchanged or impossible historical fact rows',()=>{
 const f=fixture(),facts=factsFor(f),options=optionsFor(f),preview=reviewExecutionFacts(f.s,f.p,asOf,facts),r=forecastProjectExecution(preview,f.p,options),saved=captureExecutionReview(f.s,f.p,options,r,facts,recordedAt);
 for(const mutate of [r=>r.factReview.sourceRevision++,r=>r.factReview.changes.push(r.factReview.changes[0]),r=>r.factReview.changes[0].after=r.factReview.changes[0].before,r=>r.factReview.changes[0].after.actualFinishDate='2026-12-06',r=>r.factReview.changes[0].after.accepted=true]){
  const copy=structuredClone(saved.state);mutate(copy.projects[0].executionAssessments[0]);assert.throws(()=>deserialize(JSON.stringify(copy)),/факт/);
 }
});
test('Batch facts on a full 120-project source preserve every other project, links and resources',()=>{
 const s=desktopLoadPortfolio(),p=s.projects[118],w=p.items[0],r=reviewExecutionFacts(s,p.id,asOf,[fact(w.id,'in_progress',asOf)]);
 assert.equal(r.revision,s.revision+1);assert.deepEqual(r.projects.filter(x=>x.id!==p.id),s.projects.filter(x=>x.id!==p.id));assert.deepEqual(r.portfolioLinks,s.portfolioLinks);assert.deepEqual(r.resources,s.resources);
});
test('Daily editor stages the Worker projection, guards navigation/save and keeps native confirmation explicit',()=>{
 const ui=readFileSync(new URL('../desktop/src/ExecutionForecast.tsx',import.meta.url),'utf8'),main=readFileSync(new URL('../desktop/src/main.tsx',import.meta.url),'utf8'),native=readFileSync(new URL('../desktop/tests/installed-atlas-unified-network.py',import.meta.url),'utf8');
 assert.match(ui,/reviewExecutionFacts\(snapshot,project.id,asOf,factEdits\)/);assert.match(ui,/snapshot:factPreview.snapshot,projectId:project.id,options/);assert.match(ui,/onRecordAssessment\(snapshot,options,result,factEdits\)/);assert.match(ui,/!hasFacts&&result.available&&result.kind==="remaining"&&<ExecutionRecoveryComparison/);
 assert.match(main,/if\(executionFactsPendingRef.current&&!allowExecutionFacts\)/);assert.match(main,/const save=async\([^)]*\):Promise<boolean>=>\{\s*if\(executionFactsPendingRef.current\)/);assert.match(main,/formOpen:!!editor\|\|executionFactsPending/);assert.match(main,/captureExecutionReview\(source,project.id,options,value,facts\)/);
 assert.match(native,/ATLAS_EXECUTION_FACT_REVIEW_NATIVE_ATOMIC_SAVE_PASS/);assert.match(native,/ATLAS_EXECUTION_FACT_REVIEW_NATIVE_HISTORY_PASS/);
});
