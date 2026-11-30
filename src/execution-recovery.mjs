// Read-only comparison of existing ordinary proposals on one execution
// assessment. No automatic amendment, alternate planner or saved scenario.
import {isUnstartedWork} from "./core.mjs";
import {previewPlanAmendmentScenarios} from "./plan-amendment.mjs";
import {forecastProjectExecution} from "./execution-forecast.mjs";
import {portfolioSchedule,previewPortfolioExecutionImpact} from "./portfolio-schedule.mjs";
import {createScheduleProjectionMemo} from "./planning.mjs";
import {comparePlanningResourceScopes} from "./portfolio-resources.mjs";

const day=v=>Date.parse(v+"T00:00:00Z")/86400000;
const delta=(before,after)=>before&&after?day(after)-day(before):null;

/**
 * Compare one or two existing, unapplied proposals against the same
 * explicit residual estimates and assessment date. Only unstarted Work
 * may be revised here. Original control dates are not negotiable.
 * @param {any} snapshot @param {string} projectId
 * @param {NonNullable<Parameters<typeof forecastProjectExecution>[2]>} options
 * @param {string[]} changeIds
 * @param {{includeCombined?:boolean}} [comparison]
 */
export function compareExecutionRecovery(snapshot,projectId,options,changeIds,{includeCombined=false}={}){
 if(!Array.isArray(changeIds)||changeIds.length<1||changeIds.length>2||
    changeIds.some(id=>typeof id!=="string"||!id)||new Set(changeIds).size!==changeIds.length)
  throw Error("Выберите одну или две разные заявки");
 if(typeof includeCombined!=="boolean"||includeCombined&&changeIds.length!==2)
  throw Error("Для совместного варианта выберите две заявки");
 const reference=forecastProjectExecution(snapshot,projectId,options);
 if(!reference.available||reference.kind!=="remaining")
  throw Error("Сначала получите действительный прогноз оставшихся работ");
 const project=snapshot.projects.find(p=>p.id===projectId);
 const works=new Map(project.items.map(w=>[w.id,w]));
 const manual=new Map((options.remaining??[]).map(w=>[w.workId,w]));
 const referenceRows=new Map(reference.rows.map(w=>[w.id,w]));
 const result={kind:"ATLAS_EXECUTION_RECOVERY",projectId,revision:snapshot.revision,
  asOf:reference.asOf,deadline:reference.deadline,beforeFinish:reference.finish,
  beforeSlip:reference.deadlineSlipDays,beforeImpact:reference.portfolioImpact,
  warning:"Это сравнение условного остатка, не утверждение заявки. Введённые оценки остатка сохраняются; предлагаемая полная длительность используется только при разрешённой плановой оценке. Ресурсы обычного плана и остатка оцениваются отдельно; фактическая доступность не подтверждается.",
  options:[]};
 // A selected proposal uses the same current checks, validated candidate,
 // resource comparison and application blocker as its ordinary plan view.
 // Do not evaluate an alternative that can only 'recover' by changing
 // project/work control dates or by revising already started Work.
 const rejected=new Map();
 for(const id of changeIds){
  const c=(project.changes??[]).find(c=>c.id===id);
  if(!c)continue;
  for(const a of c.planAmendments??[]){
   if(a.kind==="dates"){rejected.set(id,"Сравнение остатка не переносит плановое начало или контрольный срок проекта.");break;}
   if(a.kind==="work"&&(!isUnstartedWork(works.get(a.itemId))||
      a.before.dueDate!==a.after.dueDate)){
    rejected.set(id,"Заявка затрагивает начатую работу или меняет её контрольный срок. Уточните её отдельно.");break;
   }
  }
 }
 const allowed=changeIds.filter(id=>!rejected.has(id));
 const scenarios=allowed.length?previewPlanAmendmentScenarios(snapshot,projectId,allowed,{includeCombined:includeCombined&&allowed.length===2}):{options:[]};
 const byId=new Map(scenarios.options.map(s=>[s.id,s]));
 const memo=options.includePortfolioImpact?createScheduleProjectionMemo():null;
 const portfolio=memo?portfolioSchedule(snapshot,{scheduleMemo:memo}):null;
 const evaluate=(identity,scenario,actions)=>{
  if(!scenario?.valid)return {...identity,valid:false,reason:scenario?.reason??"Заявка недоступна"};
  const {preview,candidate}=scenario;
  if(preview.applicationBlocker)return {...identity,valid:false,reason:preview.applicationBlocker};
  try{
  const value=forecastProjectExecution(candidate,projectId,{...options,includePortfolioImpact:false});
  if(!value.available||value.kind!=="remaining"){
   const issues=value.rows.filter(r=>r.issues.length).slice(0,4).map(r=>r.title+": "+r.issues.join(" "));
   return {...identity,valid:false,reason:[...value.globalIssues,...issues].join(" ")||"Остаток по заявке не определён"};
  }
  const after=portfolio?previewPortfolioExecutionImpact(snapshot,portfolio,{projectId,finish:value.finish,asOf:value.asOf,kind:value.kind},{scheduleMemo:memo}):null;
  const retainedManual=actions.filter(a=>a.kind==="work"&&
   a.before.estimateDays!==a.after.estimateDays&&manual.get(a.itemId)?.days!=null).length;
  const newWorks=actions.filter(a=>a.kind==="new_work").length;
  const own=preview.rows.find(r=>r.id===projectId);
  const workDeadlines={before:reference.readiness.workDeadlines,after:value.readiness.workDeadlines,
   newlyLate:0,worsened:0,resolved:0,newlyUnknown:0,addedLate:0};
  for(const row of value.rows){
   if(row.completed)continue;
   const prior=referenceRows.get(row.id);
   if(!prior){if(row.deadlineSlipDays>0)workDeadlines.addedLate++;continue;}
   const a=prior.deadlineSlipDays,b=row.deadlineSlipDays;
   if(a!==null&&b===null)workDeadlines.newlyUnknown++;
   if(a===0&&b>0)workDeadlines.newlyLate++;
   if(a>0&&b>a)workDeadlines.worsened++;
   if(a>0&&b===0)workDeadlines.resolved++;
  }
  const oldCapacity=reference.resourceAssessment,newCapacity=value.resourceAssessment;
  let resourceExecution=null;
  if(options.includeResources){
   if(!oldCapacity?.available||!newCapacity?.available)resourceExecution={available:false,
    reason:oldCapacity?.reason??newCapacity?.reason??"Нет согласованного расчёта ресурсов остатка"};
   else{
    const changes=comparePlanningResourceScopes(oldCapacity.view,newCapacity.view,[projectId]);
    resourceExecution={available:true,before:oldCapacity.totals,after:newCapacity.totals,
     beforeCoverage:oldCapacity.coverage,afterCoverage:newCapacity.coverage,
     beforeBackground:oldCapacity.background,afterBackground:newCapacity.background,
     changes:changes.workChanges.totals};
   }
  }
  return {...identity,valid:true,afterFinish:value.finish,advanceDays:delta(value.finish,reference.finish),
   remainingSlip:value.deadlineSlipDays,planFinish:own?.afterFinish??null,
   retainedManual,newWorks,impact:after,resourceExecution,workDeadlines,
   resourcePlan:{conflictWorksBefore:preview.resourceScope.before.totals.conflictedWork,
    conflictWorksAfter:preview.resourceScope.after.totals.conflictedWork,
    worseResources:preview.resourceRows.filter(r=>r.worsened).length,
    newlyConflicted:preview.resourceScope.workChanges.totals.newlyConflicted,
    newlyUndated:preview.workSummary.newlyUndated},
   workRows:value.rows.filter(r=>!r.completed).flatMap(row=>{
    const previous=referenceRows.get(row.id);
    if(previous&&previous.projectedStart===row.projectedStart&&previous.projectedFinish===row.projectedFinish&&previous.critical===row.critical)return [];
    return [{projectId,projectName:project.name,workId:row.id,title:row.title,
     before:previous?{start:previous.projectedStart,finish:previous.projectedFinish,critical:previous.critical}:null,
     after:{start:row.projectedStart,finish:row.projectedFinish,critical:row.critical}}];
   })};
  }catch(error){
   return {...identity,valid:false,reason:error instanceof Error?error.message:"Расчёт варианта недоступен"};
  }
 };
 result.options=changeIds.map(id=>{
  const change=(project.changes??[]).find(c=>c.id===id),identity={id,title:change?.title??"Заявка не найдена",status:change?.status??null};
  if(rejected.has(id))return {...identity,valid:false,reason:rejected.get(id)};
  return evaluate(identity,byId.get(id),change?.planAmendments??[]);
 });
 if(includeCombined){
  const identity={id:"combined",combined:true,changeIds:[...changeIds],title:"Совместный вариант A + B",status:null};
  const denied=changeIds.find(id=>rejected.has(id));
  result.combined=denied?{...identity,valid:false,reason:rejected.get(denied)}:
   evaluate(identity,scenarios.combined,scenarios.combined?.actions??[]);
 }
 return result;
}
