import test from 'node:test';
import assert from 'node:assert/strict';
import {empty,createProject,editProject,createItem,editItem,removeItem,createWorkCalendar,deserialize,serialize} from '../src/core.mjs';
import {captureExecutionAssessment,forecastProjectExecution} from '../src/execution-forecast.mjs';
import {reusableExecutionEstimates} from '../src/execution-assessments.mjs';
import {calculatePlanningRequest} from '../desktop/src/planning-worker-protocol.mjs';
import {prepareAddedSnapshot} from '../desktop/src/import-snapshot.mjs';
const asOf='2026-12-05',recordedAt='2026-12-05T12:00:00.000Z';
function fixture(){
 const p=createProject(empty(),{name:'Assembly'});let s=editProject(p.state,p.id,{startDate:'2026-12-01',dueDate:'2026-12-09'});
 const a=createItem(s,p.id,{title:'Assemble'}),b=createItem(a.state,p.id,{title:'Inspection'});
 s=editItem(b.state,p.id,a.id,{estimateDays:4,state:'in_progress',actualStartDate:'2026-12-03'});
 s=editItem(s,p.id,b.id,{estimateDays:2});
 return {s,p:p.id,a:a.id,b:b.id};
}
function record(f,s=f.s,options={asOf,remaining:[{workId:f.a,days:3}],usePlanForUnstarted:true}){
 const response=calculatePlanningRequest({kind:'project-execution',requestId:1,snapshot:s,projectId:f.p,options});
 assert.equal(response.ok,true);return captureExecutionAssessment(s,f.p,options,response.value,recordedAt);
}
test('Capture real Worker projection into the original project draft without changing facts or plan',()=>{
 const f=fixture(),before=serialize(f.s),{state,record:r}=record(f);
 assert.equal(r.sourceRevision,f.s.revision);assert.equal(state.revision,f.s.revision+1);
 assert.equal(r.asOf,asOf);assert.equal(r.recordedAt,recordedAt);assert.equal(r.summary.kind,'remaining');
 assert.equal(r.summary.finish,'2026-12-08');assert.equal(r.summary.deadlineSlipDays,0);assert.equal(r.summary.totals.assumed,1);
 assert.equal(r.inputs.remaining.length,1);assert.equal(r.inputs.remaining[0].days,3);
 assert.equal(r.inputs.remaining[0].basis.actualStart,'2026-12-03');assert.equal(r.inputs.remaining[0].basis.actualFinish,null);
 const copy=structuredClone(state);delete copy.projects[0].executionAssessments;copy.revision--;
 assert.equal(serialize(copy),before);assert.equal(serialize(f.s),before);
 assert.deepEqual(deserialize(serialize(state)),state);
});
test('Append a new dated assessment and preserve the older conditions through edits and deletions',()=>{
 const f=fixture(),first=record(f);let s=editItem(first.state,f.p,f.a,{estimateDays:5});
 const second=record(f,s,{asOf:'2026-12-06',remaining:[{workId:f.a,days:2}],usePlanForUnstarted:true});
 assert.deepEqual(second.state.projects[0].executionAssessments[0],first.record);
 assert.equal(second.state.projects[0].executionAssessments[1].summary.finish,'2026-12-08');
 s=removeItem(second.state,f.p,f.a);
 assert.deepEqual(s.projects[0].executionAssessments,second.state.projects[0].executionAssessments);
 assert.deepEqual(reusableExecutionEstimates(s.projects[0],first.record,'2026-12-07'),{remaining:[],skipped:1});
});
test('Reuse explicit estimates only, never assumed plan or completed, changed or obsolete readiness inputs',()=>{
 const f=fixture(),first=record(f,f.s,{asOf,remaining:[{workId:f.a,days:0},{workId:f.b,readyDate:'2026-12-06'}],usePlanForUnstarted:true});
 assert.deepEqual(reusableExecutionEstimates(first.state.projects[0],first.record,'2026-12-06'),{remaining:[{workId:f.a,days:0,readyDate:null},{workId:f.b,days:null,readyDate:'2026-12-06'}],skipped:0});
 assert.deepEqual(reusableExecutionEstimates(first.state.projects[0],first.record,'2026-12-07'),{remaining:[{workId:f.a,days:0,readyDate:null}],skipped:1});
 const changed=editItem(first.state,f.p,f.a,{state:'done',actualFinishDate:'2026-12-06'});
 assert.deepEqual(reusableExecutionEstimates(changed.projects[0],first.record,'2026-12-07'),{remaining:[],skipped:2});
 assert.throws(()=>reusableExecutionEstimates(first.state.projects[0],first.record,'2026-12-04'),/раньше/);
 const assumed=record(f,f.s,{asOf,remaining:[{workId:f.a,days:1}],usePlanForUnstarted:true});
 assert.equal(assumed.record.summary.totals.assumed,1);
 assert.equal(reusableExecutionEstimates(assumed.state.projects[0],assumed.record,asOf).remaining.length,1);
});
test('Calendar units, pinned calendar revision and plan changes invalidate reuse rather than reinterpret days',()=>{
 const f=fixture(),cal=createWorkCalendar(f.s,{name:'Weekdays',weekdays:[1,2,3,4,5],source:{kind:'entered_by_user',reference:null}});
 let s=editItem(cal.state,f.p,f.a,{durationUnit:'working_days',calendarBasis:{id:cal.id,version:1}});
 const r=record(f,s);assert.equal(r.record.inputs.remaining[0].basis.durationUnit,'working_days');
 s=editItem(r.state,f.p,f.a,{durationUnit:'elapsed_days'});
 assert.deepEqual(reusableExecutionEstimates(s.projects[0],r.record,asOf),{remaining:[],skipped:1});
});
test('Incomplete forecast keeps unknown dates and valid entered estimates, not an invented zero',()=>{
 const f=fixture(),r=record(f,f.s,{asOf,remaining:[{workId:f.a,days:1}]});
 assert.equal(r.record.summary.kind,'unavailable');assert.equal(r.record.summary.finish,null);assert.equal(r.record.summary.deadlineSlipDays,null);
 assert.equal(r.record.summary.totals.issues,1);assert.equal(r.record.inputs.remaining[0].days,1);
 const options={asOf,remaining:[{workId:f.a,days:-1}],usePlanForUnstarted:true};
 assert.throws(()=>captureExecutionAssessment(f.s,f.p,options,forecastProjectExecution(f.s,f.p,options),recordedAt),/Некорректная сохранённая/);
});
test('Reject stale source revision, different inputs and accepted-result claims',()=>{
 const f=fixture(),options={asOf,remaining:[{workId:f.a,days:3}],usePlanForUnstarted:true};
 const r=forecastProjectExecution(f.s,f.p,options),changed=editItem(f.s,f.p,f.a,{estimateDays:6});
 assert.throws(()=>captureExecutionAssessment(changed,f.p,options,r,recordedAt),/редакция/);
 assert.throws(()=>captureExecutionAssessment(f.s,f.p,{...options,remaining:[{workId:f.a,days:5}]},r,recordedAt),/Условия/);
 assert.throws(()=>captureExecutionAssessment(f.s,f.p,options,{...r,readiness:{...r.readiness,acceptanceConfirmed:true}},recordedAt),/редакция/);
});
test('Validation rejects forged dates, duplicate IDs, impossible metrics and unexpected fields; legacy and add-only import survive',()=>{
 const f=fixture(),{state}=record(f);
 for(const mutate of [r=>r.asOf='2026-02-30',r=>r.sourceRevision=state.revision,r=>r.summary.deadlineSlipDays=100,r=>r.inputs.remaining.push(r.inputs.remaining[0]),r=>r.accepted=true]){
  const copy=structuredClone(state);mutate(copy.projects[0].executionAssessments[0]);assert.throws(()=>deserialize(JSON.stringify(copy)),/оценк/);
 }
 const copy=structuredClone(state);copy.projects[0].executionAssessments.push(copy.projects[0].executionAssessments[0]);assert.throws(()=>deserialize(JSON.stringify(copy)),/оценк/);
 assert.deepEqual(deserialize(serialize(f.s)),f.s);
 const other=createProject(empty(),{name:'Other'}).state,merged=prepareAddedSnapshot(other,state).snapshot;
 assert.deepEqual(merged.projects.find(p=>p.id===f.p).executionAssessments,state.projects[0].executionAssessments);
});
