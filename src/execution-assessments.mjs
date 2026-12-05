// Historical project-owned observations. No plan, actuals or acceptance changes.
const text=v=>typeof v==="string"&&v.length>0;
const count=v=>Number.isSafeInteger(v)&&v>=0;
const days=v=>count(v)&&v<=36500;
const date=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
 Number.isFinite(Date.parse(v+"T00:00:00Z"))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
const nullableDate=v=>v===null||date(v);
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&
 Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const states=["todo","in_progress","blocked","done"];
const resources=["NO_REMAINING","NOT_ASSESSED","UNAVAILABLE","CONFLICTS","INCOMPLETE","NO_KNOWN_CONFLICTS"];
const downstream=["NO_DEPENDENTS","NOT_ASSESSED","UNAVAILABLE","REVIEW","ASSESSED"];
export const MAX_EXECUTION_ASSESSMENTS=1000;
export const MAX_EXECUTION_ESTIMATE_ROWS=100000;
export function executionEstimateBasis(work){
 return {state:work.state,plannedDays:work.estimateDays??1,durationUnit:work.durationUnit??"elapsed_days",
  calendarBasis:work.calendarBasis?{id:work.calendarBasis.id,version:work.calendarBasis.version}:null,
  actualStart:work.actualStartDate||null,actualFinish:work.actualFinishDate||null,
  notBefore:work.notBeforeDate||null,resourceId:work.resourceId??null,allocationPct:work.allocationPct??100};
}
function validBasis(b){
 return exact(b,["state","plannedDays","durationUnit","calendarBasis","actualStart","actualFinish","notBefore","resourceId","allocationPct"])&&
  states.includes(b.state)&&days(b.plannedDays)&&["elapsed_days","working_days"].includes(b.durationUnit)&&
  (b.durationUnit==="elapsed_days"?b.calendarBasis===null:exact(b.calendarBasis,["id","version"])&&text(b.calendarBasis.id)&&count(b.calendarBasis.version)&&b.calendarBasis.version>0)&&
  nullableDate(b.actualStart)&&b.actualFinish===null&&nullableDate(b.notBefore)&&
  (b.resourceId===null||text(b.resourceId))&&Number.isInteger(b.allocationPct)&&b.allocationPct>=1&&b.allocationPct<=100;
}
function validSummary(s){
 if(!exact(s,["kind","finish","currentPlanFinish","deadline","remainingStart","finishShiftDays","deadlineSlipDays","totals","resources","downstream"])||
  !["unavailable","recorded_only","remaining"].includes(s.kind)||![s.finish,s.currentPlanFinish,s.deadline,s.remainingStart].every(nullableDate)||
  !(s.finishShiftDays===null||Number.isSafeInteger(s.finishShiftDays))||!(s.deadlineSlipDays===null||count(s.deadlineSlipDays))||
  !resources.includes(s.resources)||!downstream.includes(s.downstream))return false;
 const t=s.totals;
 if(!exact(t,["works","recordedFinish","remaining","issues","assumed"])||!Object.values(t).every(count)||
  t.works>5000||t.recordedFinish+t.remaining!==t.works||t.issues>t.works||t.assumed>t.remaining)return false;
 if(s.kind==="unavailable")return s.finish===null&&s.remainingStart===null&&s.finishShiftDays===null&&s.deadlineSlipDays===null;
 if(!date(s.finish)||t.issues!==0||s.kind==="remaining"&&(!date(s.remainingStart)||s.finish<s.remainingStart||t.remaining===0)||
  s.kind==="recorded_only"&&(s.remainingStart!==null||t.remaining!==0||t.works===0))return false;
 const diff=(a,b)=>(Date.parse(a+"T00:00:00Z")-Date.parse(b+"T00:00:00Z"))/86400000;
 return s.finishShiftDays===(s.currentPlanFinish?diff(s.finish,s.currentPlanFinish):null)&&
  s.deadlineSlipDays===(s.deadline?Math.max(0,diff(s.finish,s.deadline)):null);
}
function validFactValue(v){
 return exact(v,["state","actualStartDate","actualFinishDate"])&&states.includes(v.state)&&
  nullableDate(v.actualStartDate)&&nullableDate(v.actualFinishDate)&&
  !(v.actualStartDate&&v.actualFinishDate&&v.actualStartDate>v.actualFinishDate);
}
function validateFactReview(record){
 const f=record.factReview;
 if(!exact(f,["sourceRevision","changes"])||!count(f.sourceRevision)||f.sourceRevision+1!==record.sourceRevision||
  !Array.isArray(f.changes)||!f.changes.length||f.changes.length>record.summary.totals.works)throw Error("Некорректная история внесения факта");
 const ids=new Set();
 for(const row of f.changes){
  if(!exact(row,["workId","title","before","after"])||!text(row.workId)||!text(row.title)||ids.has(row.workId)||
   !validFactValue(row.before)||!validFactValue(row.after)||
   row.after.actualStartDate&&row.after.actualStartDate>record.asOf||row.after.actualFinishDate&&row.after.actualFinishDate>record.asOf||
   Object.keys(row.before).every(k=>row.before[k]===row.after[k]))throw Error("Некорректное изменение факта в истории оценки");
  ids.add(row.workId);
 }
 return f.changes.length;
}
export function validateExecutionAssessments(project,revision){
 const records=project.executionAssessments;
 if(records===undefined)return 0;
 if(!Array.isArray(records)||records.length>MAX_EXECUTION_ASSESSMENTS)throw Error("Недопустимая история оценок исполнения");
 const ids=new Set();let rows=0;
 for(const r of records){
  if(!exact(r,["id","recordedAt","asOf","sourceRevision","inputs","summary",...(r&&Object.hasOwn(r,"factReview")?["factReview"]:[])])||!text(r.id)||ids.has(r.id)||
   typeof r.recordedAt!=="string"||!Number.isFinite(Date.parse(r.recordedAt))||new Date(r.recordedAt).toISOString()!==r.recordedAt||
   !date(r.asOf)||!count(r.sourceRevision)||r.sourceRevision>=revision||!validSummary(r.summary))throw Error("Некорректная запись оценки исполнения");
  ids.add(r.id);
  const i=r.inputs;
  if(!exact(i,["remaining","usePlanForUnstarted","includeResources","includePortfolioImpact"])||
   ![i.usePlanForUnstarted,i.includeResources,i.includePortfolioImpact].every(v=>typeof v==="boolean")||
   !Array.isArray(i.remaining)||i.remaining.length>r.summary.totals.remaining)throw Error("Некорректные условия сохранённой оценки");
  const works=new Set();
  for(const w of i.remaining){
   if(!exact(w,["workId","title","days","readyDate","basis"])||!text(w.workId)||works.has(w.workId)||!text(w.title)||
    !(w.days===null||days(w.days))||!nullableDate(w.readyDate)||w.days===null&&w.readyDate===null||!validBasis(w.basis))
    throw Error("Некорректная сохранённая оценка работы");
   works.add(w.workId);
  }
  rows+=i.remaining.length+(Object.hasOwn(r,"factReview")?validateFactReview(r):0);
  if(rows>MAX_EXECUTION_ESTIMATE_ROWS)throw Error("Превышен объём истории оценок проекта");
 }
 return rows;
}
// Only explicitly entered estimates may be carried into a NEW calculation.
// Completed, deleted or changed Work and obsolete readiness dates are skipped.
export function reusableExecutionEstimates(project,record,asOf){
 if(!date(asOf)||asOf<record.asOf)throw Error("Дата новой оценки не должна быть раньше сохранённой");
 const index=new Map(project.items.map(w=>[w.id,w])),remaining=[];let skipped=0;
 for(const row of record.inputs.remaining){
  const work=index.get(row.workId),basis=work?executionEstimateBasis(work):null;
  if(!work||basis.actualFinish||basis.actualStart&&basis.actualStart>asOf||work.state==="done"||
   !Object.keys(row.basis).every(k=>JSON.stringify(basis[k])===JSON.stringify(row.basis[k]))||row.readyDate&&row.readyDate<asOf){skipped++;continue}
  remaining.push({workId:row.workId,days:row.days,readyDate:row.readyDate});
 }
 return {remaining,skipped};
}
