// A conditional, read-only estimate of remaining project work. The one
// canonical CPM is reused on the remaining DAG; no Task execution, actual
// acceptance, persisted scenario, or automatic change to the source plan.
import {validate,isUnstartedWork,reviewExecutionFacts} from "./core.mjs";
import {scheduleProject,createScheduleProjectionMemo} from "./planning.mjs";
import {portfolioSchedule,previewPortfolioExecutionSchedule,summarizePortfolioExecutionImpact} from "./portfolio-schedule.mjs";
import {executionResourceAssessment} from "./portfolio-resources.mjs";
import {executionEstimateBasis,MAX_EXECUTION_ASSESSMENTS} from "./execution-assessments.mjs";

const DAY=86400000;
function validDate(v){
 return typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
  Number.isFinite(Date.parse(v+"T00:00:00Z"))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
}
const day=v=>Date.parse(v+"T00:00:00Z")/DAY;
const maxDate=(...dates)=>dates.reduce((latest,date)=>validDate(date)&&(!latest||date>latest)?date:latest,null);
const difference=(a,b)=>a&&b?day(a)-day(b):null;
const validDays=n=>Number.isSafeInteger(n)&&n>=0&&n<=36500;

// Shared factual input checks for the current execution review and daily
// overview. Keep date/edge findings separate from missing residual estimates.
export function recordedExecutionIssues(project,asOf){
 const dateValid=validDate(asOf);
 const rows=project.items.map(w=>{
  const issues=[],actualStart=w.actualStartDate||null,actualFinish=w.actualFinishDate||null;
  if(actualStart&&!validDate(actualStart)||actualFinish&&!validDate(actualFinish)||
     actualStart&&actualFinish&&actualStart>actualFinish)issues.push("Некорректные фактические даты.");
  if(dateValid&&(actualStart&&actualStart>asOf||actualFinish&&actualFinish>asOf))
   issues.push("Фактическая дата позже даты оценки.");
  if(w.notBeforeDate&&(actualStart??actualFinish)&&(actualStart??actualFinish)<w.notBeforeDate)
   issues.push("Фактическая дата раньше действующего ограничения начала.");
  return {id:w.id,title:w.title,actualStart,actualFinish,issues,relations:[]};
 });
 const index=new Map(rows.map(r=>[r.id,r]));
 // Preserve the recorded facts even when today's plan has incompatible
 // dependencies. No made-up historical start or implied predecessor finish.
 const conflictCounts=new Map();
 for(const edge of project.dependencies){
  const before=index.get(edge.from),after=index.get(edge.to);
  if(!before||!after)throw Error("Связь с отсутствующей работой");
  const recordedBoundary=after.actualStart??after.actualFinish;
  if(recordedBoundary&&(!before.actualFinish||before.actualFinish>recordedBoundary)){
   const count=conflictCounts.get(after.id)??0;conflictCounts.set(after.id,count+1);
   if(count<3)after.relations.push("Введённая дата не согласуется с предшественником: "+before.title+".");
  }
 }
 for(const row of rows){const count=conflictCounts.get(row.id)??0;if(count>3)row.relations.push("Других несогласованных предшественников: "+(count-3)+".")}
 return index;
}

/**
 * @param {any} project
 * @param {{asOf?:string,remaining?:{workId:string,days?:number|null,readyDate?:string|null}[],usePlanForUnstarted?:boolean}} [options]
 */
export function inspectExecutionInputs(project,{asOf="",remaining=[],usePlanForUnstarted=false}={}){
 if(!project||!Array.isArray(project.items)||!Array.isArray(project.dependencies))throw Error("Проект не найден");
 if(typeof usePlanForUnstarted!=="boolean"||!Array.isArray(remaining)||remaining.length>project.items.length)
  throw Error("Некорректные условия прогноза");
 const dateValid=validDate(asOf),byId=new Map(project.items.map(w=>[w.id,w])),overrides=new Map();
 const globalIssues=[];
 if(!dateValid)globalIssues.push("Укажите действительную дату оценки.");
 if(!project.items.length)globalIssues.push("В проекте нет работ.");
 for(const entry of remaining){
  if(!entry||typeof entry.workId!=="string"||!byId.has(entry.workId)||overrides.has(entry.workId))
   throw Error("Неизвестная или повторная работа в оценке остатка");
  if(Object.keys(entry).some(k=>!["workId","days","readyDate"].includes(k)))throw Error("Некорректные поля оценки остатка");
  overrides.set(entry.workId,entry);
 }
 const recorded=recordedExecutionIssues(project,asOf);
 const rows=project.items.map(w=>{
  const issues=[...recorded.get(w.id).issues],actualStart=w.actualStartDate||null,actualFinish=w.actualFinishDate||null,manual=overrides.get(w.id);
  const completed=actualFinish!==null;
  let remainingDays=null,estimateSource=null,readyDate=manual?.readyDate??null;
  if(completed){
   if(manual)issues.push("Для работы с введённым финишем удалите оценку остатка.");
  }else{
   if(manual?.days!=null){
    if(validDays(manual.days)){remainingDays=manual.days;estimateSource="entered_remaining"}
    else issues.push("Остаток должен быть целым числом от 0 до 36500.");
   }else if(usePlanForUnstarted&&isUnstartedWork(w)){
    remainingDays=w.estimateDays??1;estimateSource="assumed_full_plan";
   }else issues.push("Укажите оставшуюся длительность.");
   if(w.state==="done")issues.push("Выполнение заявлено без фактического финиша. Уточните дату или состояние работы.");
   if(readyDate!==null&&!validDate(readyDate))issues.push("Некорректная дата доступности.");
   if(w.state==="blocked"&&(!validDate(readyDate)||dateValid&&readyDate<asOf))
    issues.push("Для заблокированной работы укажите дату возможного возобновления не ранее даты оценки.");
  }
  return {id:w.id,title:w.title,state:w.state,actualStart,actualFinish,completed,remainingDays,estimateSource,readyDate,
   durationUnit:w.durationUnit??"elapsed_days",calendarBasis:w.calendarBasis??null,plannedDays:w.estimateDays??1,dueDate:w.dueDate??null,issues};
 });
 for(const row of rows)row.issues.push(...recorded.get(row.id).relations);
 return {asOf,dateValid,globalIssues,rows,totals:{works:rows.length,
  recordedFinish:rows.filter(r=>r.completed).length,remaining:rows.filter(r=>!r.completed).length,
  issues:rows.filter(r=>r.issues.length>0).length,assumed:rows.filter(r=>r.estimateSource==="assumed_full_plan").length}};
}
/**
 * The snapshot is validated once. Only unfinished Work and their original
 * interdependencies enter the residual CPM. Recorded finishes are preserved
 * as facts, never treated as evidence of accepted deliverables.
 * @param {any} snapshot @param {string} projectId
 * @param {NonNullable<Parameters<typeof inspectExecutionInputs>[1]>&{includePortfolioImpact?:boolean,includeResources?:boolean}} [options]
 */
export function forecastProjectExecution(snapshot,projectId,options={}){
 validate(snapshot);
 if(options.includePortfolioImpact!==undefined&&typeof options.includePortfolioImpact!=="boolean")
  throw Error("Некорректное условие анализа портфеля");
 if(options.includeResources!==undefined&&typeof options.includeResources!=="boolean")
  throw Error("Некорректное условие анализа ресурсов");
 const project=snapshot.projects.find(p=>p.id===projectId);
 if(!project)throw Error("Проект не найден");
 const input=inspectExecutionInputs(project,options);
 const memo=createScheduleProjectionMemo(),portfolio=portfolioSchedule(snapshot,{scheduleMemo:memo}),current=portfolio.byId.get(projectId);
 const conditions=[];
 const hasDependents=(snapshot.portfolioLinks??[]).some(link=>link.from===projectId);
 const finalize=value=>summarizeExecutionReadiness(value,current,hasDependents);
 if(current.incoming.length)conditions.push("Межпроектная готовность взята из действующего календарного плана, а не подтверждённых поставок предшественников.");
 if(input.totals.assumed)conditions.push("Для работ без введённого начала использована полная плановая длительность по вашему условию.");
 conditions.push("Остаток рассчитывается не ранее даты оценки и действующего расчётного начала проекта; ограничения плана не отменяются.");
 conditions.push("Ресурсная доступность и приёмка результата отдельно не подтверждаются.");
 const result={...input,projectId,projectName:project.name,sourceRevision:snapshot.revision,
  currentPlanFinish:current.projectedFinish,deadline:current.deadline,conditions,
  available:false,kind:"unavailable",remainingStart:null,finish:null,finishShiftDays:null,deadlineSlipDays:null,portfolioImpact:null,resourceAssessment:null,
  rows:input.rows.map(r=>({...r,currentPlanStart:null,currentPlanFinish:null,currentPlanCritical:null,projectedStart:null,projectedFinish:null,critical:null}))};
 if(input.globalIssues.length||input.totals.issues)return finalize(result);
 const withImpact=(value,resourceInput=null)=>{
  if(!options.includePortfolioImpact&&!(options.includeResources&&resourceInput))return finalize(value);
  const scenario=previewPortfolioExecutionSchedule(snapshot,portfolio,{projectId,finish:value.finish,asOf:value.asOf,kind:value.kind},{scheduleMemo:memo});
  let resourceAssessment=null;
  if(options.includeResources&&resourceInput){
   if(!scenario.available)resourceAssessment={available:false,reason:scenario.reason};
   else try{resourceAssessment=executionResourceAssessment(snapshot,{projectId,asOf:value.asOf,
    ...resourceInput,schedule:scenario.after,scheduleMemo:memo});}
   catch(error){resourceAssessment={available:false,reason:error instanceof Error?error.message:String(error)};}
  }
  return finalize({...value,portfolioImpact:options.includePortfolioImpact?summarizePortfolioExecutionImpact(snapshot,portfolio,scenario,projectId):null,resourceAssessment});
 };
 // Read the same dependency-adjusted Work plan from the calculation memo.
 // These are planned boundaries, never inferred actual dates.
 if(current.projectedStart){
  const currentPlan=scheduleProject(project,{calendarLibrary:snapshot.calendarLibrary??[],startDate:current.projectedStart,memo});
  const currentRows=new Map(currentPlan.rows.map(row=>[row.id,row]));
  result.rows=result.rows.map(row=>{
   const planRow=currentRows.get(row.id);
   return planRow?{...row,currentPlanStart:planRow.startDate,currentPlanFinish:planRow.finishDate,currentPlanCritical:planRow.critical}:row;
  });
 }
 const recordedFinish=input.rows.reduce((latest,r)=>maxDate(latest,r.actualFinish),null);
 if(input.totals.remaining===0){
  return withImpact({...result,available:true,kind:"recorded_only",finish:recordedFinish,
   finishShiftDays:difference(recordedFinish,current.projectedFinish),deadlineSlipDays:current.deadline?Math.max(0,difference(recordedFinish,current.deadline)):null});
 }
 if(project.status==="paused"||project.status==="cancelled"||project.status==="completed"){
  result.globalIssues.push("Состояние проекта не допускает прогноз продолжения. Сначала уточните состояние.");return finalize(result);
 }
 if(!current.projectedStart||current.unavailableOrigins.length||current.missingParents.length){
  result.globalIssues.push("Нет действующей даты готовности проекта. Уточните начало и межпроектные зависимости.");return finalize(result);
 }
 const remainingStart=maxDate(input.asOf,current.projectedStart);
 const byId=new Map(result.rows.map(r=>[r.id,r])),items=[];
 for(const w of project.items){
  const row=byId.get(w.id);
  if(row.completed)continue;
  const notBeforeDate=maxDate(w.notBeforeDate,row.readyDate);
  items.push({...w,estimateDays:row.remainingDays,notBeforeDate});
 }
 const ids=new Set(items.map(w=>w.id));
 // Finished predecessor dates are <= asOf by validation, so the common
 // residual start already respects every known completed boundary.
 const dependencies=project.dependencies.filter(d=>ids.has(d.from)&&ids.has(d.to));
 let plan;
 try{plan=scheduleProject({...project,items,dependencies},{calendarLibrary:snapshot.calendarLibrary??[],startDate:remainingStart,includeResourceOccupancy:options.includeResources===true});}
 catch(error){result.globalIssues.push("Расчёт остатка недоступен: "+(error instanceof Error?error.message:String(error)));return finalize(result);}
 if(!plan.estimatedFinish||plan.rows.some(r=>!r.startDate||!r.finishDate)){
  result.globalIssues.push("Остаток выходит за поддерживаемый календарный горизонт.");return finalize(result);
 }
 const rowsById=new Map(plan.rows.map(r=>[r.id,r]));
 const finish=maxDate(recordedFinish,plan.estimatedFinish);
 return withImpact({...result,available:true,kind:"remaining",remainingStart,finish,
  finishShiftDays:difference(finish,current.projectedFinish),deadlineSlipDays:current.deadline?Math.max(0,difference(finish,current.deadline)):null,
  rows:result.rows.map(row=>{
   const projected=rowsById.get(row.id);
   return projected?{...row,projectedStart:projected.startDate,projectedFinish:projected.finishDate,critical:projected.critical}:row;
  })},{remainingStart,items,plan});
}

// Summarize the existing projections, never a new estimate or proof of
// operational authorization. A missing assessment is not a positive result.
function summarizeExecutionReadiness(value,current,hasDependents){
 const workDeadlines={withDeadline:0,assessed:0,lateRecorded:0,lateProjected:0,unknown:0,withoutDeadline:0};
 const rows=value.rows.map(row=>{
  const due=validDate(row.dueDate)?row.dueDate:null;
  const boundary=row.issues.length?null:row.completed?row.actualFinish:value.available?row.projectedFinish:null;
  const deadlineSlipDays=due&&validDate(boundary)?Math.max(0,difference(boundary,due)):null;
  if(due){
   workDeadlines.withDeadline++;
   if(deadlineSlipDays===null)workDeadlines.unknown++;
   else{
    workDeadlines.assessed++;
    if(deadlineSlipDays>0)workDeadlines[row.completed?"lateRecorded":"lateProjected"]++;
   }
  }else workDeadlines.withoutDeadline++;
  return {...row,deadlineSlipDays};
 });
 const capacity=value.resourceAssessment,impact=value.portfolioImpact;
 const resources=value.kind==="recorded_only"?"NO_REMAINING":!capacity?"NOT_ASSESSED":
  !capacity.available?"UNAVAILABLE":capacity.coverage;
 const dependencies={direct:current.incoming.length,plannedReady:current.upstreamReady,
  unresolved:current.missingParents.length,unavailableOrigins:current.unavailableOrigins.length};
 const changes={pending:current.pendingPlanChanges.length,missingWork:current.unplannedChanges.length};
 const downstream=!hasDependents?"NO_DEPENDENTS":!impact?"NOT_ASSESSED":!impact.available?"UNAVAILABLE":
  impact.undatedTotal||impact.newDeadlineRisks||impact.executionReviewTotal||impact.rows.some(row=>row.deadlineSlipDays>0)?"REVIEW":"ASSESSED";
 const calendar=!value.available?"UNAVAILABLE":value.deadlineSlipDays===null?"NO_DEADLINE":
  value.deadlineSlipDays>0?"LATE":"WITHIN_DEADLINE";
 const review=calendar!=="WITHIN_DEADLINE"||workDeadlines.lateRecorded>0||workDeadlines.lateProjected>0||
  workDeadlines.unknown>0||dependencies.direct>0||changes.pending>0||changes.missingWork>0||
  !["NO_REMAINING","NO_KNOWN_CONFLICTS"].includes(resources)||!["NO_DEPENDENTS","ASSESSED"].includes(downstream);
 return {...value,rows,readiness:{kind:"CONDITIONAL_EXECUTION_REVIEW",calendar,workDeadlines,
  resources,dependencies,changes,downstream,review,acceptanceConfirmed:false}};
}

/** Record the original Worker calculation as an observation in the current
 * project draft. The caller checks exact snapshot identity before this call.
 * No new CPM, factual date, acceptance or external write is introduced. */
export function captureExecutionAssessment(snapshot,projectId,options,result,recordedAt=new Date().toISOString()){
 validate(snapshot);
 const project=snapshot.projects.find(p=>p.id===projectId);
 if(!project||result?.projectId!==projectId||result.sourceRevision!==snapshot.revision||result.asOf!==options.asOf||
  result.readiness?.kind!=="CONDITIONAL_EXECUTION_REVIEW"||result.readiness.acceptanceConfirmed!==false)
  throw Error("Исходная редакция прогноза изменилась. Пересчитайте оценку.");
 const inspection=inspectExecutionInputs(project,options);
 const keys=["id","title","state","actualStart","actualFinish","completed","remainingDays","estimateSource","readyDate","durationUnit","calendarBasis","plannedDays","dueDate","issues"];
 if(!inspection.dateValid||!Array.isArray(result.rows)||result.rows.length!==inspection.rows.length||
  JSON.stringify(result.totals)!==JSON.stringify(inspection.totals)||
  inspection.rows.some((r,i)=>keys.some(k=>JSON.stringify(r[k])!==JSON.stringify(result.rows[i]?.[k])))||
  result.available!==(result.kind!=="unavailable")||(!options.includeResources&&result.resourceAssessment)||(!options.includePortfolioImpact&&result.portfolioImpact))
  throw Error("Условия прогноза изменились. Пересчитайте оценку.");
 if((project.executionAssessments??[]).length>=MAX_EXECUTION_ASSESSMENTS)
  throw Error("Достигнут предел истории оценок проекта. Сохраните архив перед дальнейшей работой.");
 const byId=new Map(project.items.map(w=>[w.id,w]));
 const remaining=(options.remaining??[]).map(entry=>{
  const w=byId.get(entry.workId);
  return {workId:w.id,title:w.title,days:entry.days??null,readyDate:entry.readyDate??null,basis:executionEstimateBasis(w)};
 });
 const record={id:crypto.randomUUID(),recordedAt,asOf:options.asOf,sourceRevision:snapshot.revision,
  inputs:{remaining,usePlanForUnstarted:options.usePlanForUnstarted===true,includeResources:options.includeResources===true,includePortfolioImpact:options.includePortfolioImpact===true},
  summary:{kind:result.kind,finish:result.finish??null,currentPlanFinish:result.currentPlanFinish??null,deadline:result.deadline??null,
   remainingStart:result.remainingStart??null,finishShiftDays:result.finishShiftDays??null,deadlineSlipDays:result.deadlineSlipDays??null,
   totals:{...result.totals},resources:result.readiness.resources,downstream:result.readiness.downstream}};
 const state=structuredClone(snapshot),target=state.projects.find(p=>p.id===projectId);
 (target.executionAssessments??=[]).push(record);state.revision++;
 validate(state);
 return {state,record};
}

/** Recreate the fact preview from the unchanged source before recording the
 * calculated observation. Both revisions enter the one ordinary draft; on
 * any error the caller keeps the original snapshot. No automatic Save. */
export function captureExecutionReview(snapshot,projectId,options,result,facts=[],recordedAt=new Date().toISOString()){
 const reviewed=reviewExecutionFacts(snapshot,projectId,options.asOf,facts);
 const captured=captureExecutionAssessment(reviewed,projectId,options,result,recordedAt);
 if(reviewed!==snapshot){
  const prior=new Map(snapshot.projects.find(p=>p.id===projectId).items.map(w=>[w.id,w]));
  const after=new Map(reviewed.projects.find(p=>p.id===projectId).items.map(w=>[w.id,w]));
  const value=w=>({state:w.state,actualStartDate:w.actualStartDate||null,actualFinishDate:w.actualFinishDate||null});
  const changes=facts.map(row=>({workId:row.workId,title:after.get(row.workId).title,
   before:value(prior.get(row.workId)),after:value(after.get(row.workId))}))
   .filter(row=>Object.keys(row.before).some(k=>row.before[k]!==row.after[k]));
  captured.record.factReview={sourceRevision:snapshot.revision,changes};
  validate(captured.state);
 }
 return captured;
}
