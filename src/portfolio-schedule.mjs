// Cross-project date forecasts. These are planning projections, never observed completion.
// Reuses the existing CPM and the existing project dependency DAG; no new store.
import {validatePortfolioLinks} from "./portfolio.mjs";
import {scheduleProject} from "./planning.mjs";
import {changePlanningState} from "./response.mjs";

const DAY = 86400000;
const MIN_DAY = Date.parse("0000-01-01T00:00:00Z") / DAY;
const MAX_DAY = Date.parse("9999-12-31T00:00:00Z") / DAY;
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function day(date) {
 if (!date) return null;
 if(typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date))
  throw Error("Invalid schedule date");
 const value = Date.parse(date+"T00:00:00Z") / DAY;
 if (!Number.isSafeInteger(value) || value < MIN_DAY || value > MAX_DAY ||
     new Date(value*DAY).toISOString().slice(0,10)!==date)
  throw Error("Invalid schedule date");
 return value;
}
const dateOf = value => value != null && value >= MIN_DAY && value <= MAX_DAY ?
 new Date(value*DAY).toISOString().slice(0,10) : null;
const labelDate = value => value || "не определена";
const inactive = p => p.status==="paused"||p.status==="cancelled";
const inactiveLabel = p => p.status==="cancelled"?"отменён":"приостановлен";
export function projectedFinishLabel(row){
 if(!row)return "Не определён";
 if(row.status==="cancelled")return "Нет поставки (проект отменён)";
 if(row.status==="paused")return "Срок неизвестен (проект на паузе)";
 if(row.unavailableOrigins?.some(x=>x.status==="cancelled"))return "Блокировано отменённым предшественником";
 if(row.unavailableOrigins?.length)return "Предшественник приостановлен";
 return labelDate(row.projectedFinish);
}

// A dependency means successor may start only after the predecessor's CPM finish.
// The estimate uses the canonical calendar-aware CPM, not capacity or acceptance.
export function portfolioSchedule(snapshot,{scheduleMemo=null}={}) {
 return calculatePortfolioSchedule(snapshot,scheduleMemo,null);
}

// The private comparison path may substitute one conditional delivery
// boundary from a residual forecast. The ordinary plan API cannot do so.
function calculatePortfolioSchedule(snapshot,scheduleMemo,scenario){
 const order=validatePortfolioLinks(snapshot), projects=new Map(snapshot.projects.map(p=>[p.id,p]));
 const inputs=new Map(order.map(id=>[id,[]]));
 for(const link of snapshot.portfolioLinks||[])inputs.get(link.to).push(link.from);
 const byId=new Map();
 for(const id of order){
  const p=projects.get(id),incoming=inputs.get(id);
  if(scenario){
   const previous=scenario.before.byId.get(id);
   if(id===scenario.id){
    // Only the hypothetical delivery boundary changes. This private row
    // is never a replacement project plan or evidence of delivery.
    byId.set(id,{...previous,projectedFinishDay:scenario.finishDay,
     projectedFinish:dateOf(scenario.finishDay),
     deadlineSlipDays:previous.deadline?Math.max(0,scenario.finishDay-day(previous.deadline)):null});
    continue;
   }
   // Reuse untouched projections. The same canonical loop recalculates
   // just the affected successor paths at the changed calendar start.
   if(incoming.every(from=>byId.get(from)===scenario.before.byId.get(from))){
    byId.set(id,previous);continue;
   }
  }
  const plannedStartDay=day(p.startDate),dueDay=day(p.dueDate);
  const plannedPlan=scheduleProject(p,{calendarLibrary:snapshot.calendarLibrary??[],memo:scheduleMemo});
  const hasEstimate=p.items.length>0;
  const parents=incoming.map(from=>byId.get(from));
  const missingParents=parents.filter(row=>row.projectedFinishDay===null);
  // A paused/cancelled predecessor cannot promise a delivery date. Preserve
  // its historical baseline but propagate the root cause through the DAG.
  const origins=new Map();
  if(inactive(p))origins.set(id,{id,name:p.name,status:p.status});
  for(const parent of parents)for(const cause of parent.unavailableOrigins||[])
   origins.set(cause.id,cause);
  const unavailableOrigins=[...origins.values()];
  const unknownParents=missingParents.filter(row=>!row.unavailableOrigins?.length);
  const upstreamReadyDay=incoming.length && !missingParents.length ? Math.max(...parents.map(r=>r.projectedFinishDay)) : null;
  let projectedStartDay=null;
  if(!inactive(p)&&missingParents.length===0) {
   if(incoming.length) projectedStartDay=plannedStartDay===null?upstreamReadyDay:Math.max(plannedStartDay,upstreamReadyDay);
   else projectedStartDay=plannedStartDay;
  }
  // Re-evaluate at the dependency-adjusted START: a Mon-Fri work can have
  // different elapsed days when another project shifts its start to Friday.
  // Never add the original duration to an unrelated projected calendar date.
  const projectedPlan=projectedStartDay!==null&&hasEstimate?
   scheduleProject(p,{calendarLibrary:snapshot.calendarLibrary??[],
    startDate:dateOf(projectedStartDay),memo:scheduleMemo}):null;
  const projectedFinishDay=projectedPlan?.estimatedFinish?
   day(projectedPlan.estimatedFinish):null;
  const plannedFinishDay=plannedStartDay!==null&&hasEstimate&&plannedPlan.estimatedFinish?
   day(plannedPlan.estimatedFinish):null;
  const shiftDays=plannedStartDay!==null && projectedStartDay!==null ? projectedStartDay-plannedStartDay : null;
  const deadlineSlipDays=dueDay!==null && projectedFinishDay!==null ? Math.max(0,projectedFinishDay-dueDay) : null;
  const limitingParents=upstreamReadyDay!==null?parents.filter(row=>row.projectedFinishDay===upstreamReadyDay).map(row=>row.id):[];
  const approvedChanges=(p.changes||[]).filter(c=>["approved","in_progress","implemented"].includes(c.status));
  const approvedIds=new Set(approvedChanges.map(c=>c.id));
  const changedWork=p.items.filter(item=>item.changeId&&approvedIds.has(item.changeId));
  const linkedChangeIds=new Set(p.items.map(item=>item.changeId).filter(Boolean));
  const states=new Map(approvedChanges.map(c=>[c.id,changePlanningState(c,linkedChangeIds)]));
  const unplannedChanges=approvedChanges.filter(c=>states.get(c.id)==="work_missing");
  const pendingPlanChanges=approvedChanges.filter(c=>states.get(c.id)==="plan_pending");
  const appliedPlanChanges=approvedChanges.filter(c=>states.get(c.id)==="plan_applied");
  const notes=[];
  if(!hasEstimate)notes.push("Работы с оценками длительности отсутствуют");
  if(inactive(p))notes.push(p.status==="cancelled"?
   "Проект отменён: расчётная поставка недоступна, требуется решение человека":
   "Проект приостановлен: дата поставки неизвестна до возобновления");
  if(unavailableOrigins.length&&!inactive(p))
   notes.push("Поставка заблокирована состоянием предшественников: "+
    unavailableOrigins.map(x=>x.name+" ("+inactiveLabel(x)+")").join(", "));
  if(unknownParents.length)notes.push("Нет расчётной даты завершения предшественников: "+unknownParents.map(x=>x.name).join(", "));
  if(!incoming.length&&plannedStartDay===null)notes.push("Дата начала не задана");
  if(incoming.length&&plannedStartDay===null&&projectedStartDay!==null)notes.push("Начало вычислено только по срокам предшественников");
  if(shiftDays>0)notes.push("Начало потребует пересмотра: +"+shiftDays+" дн. относительно указанного плана");
  if(deadlineSlipDays>0)notes.push("Расчётное превышение дедлайна: "+deadlineSlipDays+" дн.");
  if(dueDay===null)notes.push("Контрольная дата не установлена");
  if(unplannedChanges.length)notes.push("Утверждённые изменения без связанной работы: "+unplannedChanges.length);
  if(pendingPlanChanges.length)notes.push("Утверждённые корректировки ожидают применения: "+pendingPlanChanges.length);
  if(appliedPlanChanges.length)notes.push("Корректировки плана применены: "+appliedPlanChanges.length);
  if(p.status==="completed")notes.push("Завершение проекта заявлено, независимая приёмка не установлена");
  byId.set(id,{
   id,name:p.name,status:p.status,declaredStart:p.startDate||null,deadline:p.dueDate||null,
   durationDays:projectedPlan?.durationDays??plannedPlan.durationDays,hasEstimate,
   plannedFinish:dateOf(plannedFinishDay),
   projectedStart:dateOf(projectedStartDay),projectedFinish:dateOf(projectedFinishDay),
   projectedFinishDay,upstreamReady:dateOf(upstreamReadyDay),missingParents:missingParents.map(x=>x.id),
   unavailableOrigins,
   shiftDays,deadlineSlipDays,limitingParents,incoming:[...incoming],
   changedWork:changedWork.map(w=>({id:w.id,title:w.title,estimateDays:w.estimateDays??1,changeId:w.changeId})),
   approvedChanges:approvedChanges.map(c=>({id:c.id,title:c.title,status:c.status})),
   unplannedChanges:unplannedChanges.map(c=>c.id),
   pendingPlanChanges:pendingPlanChanges.map(c=>c.id),
   appliedPlanChanges:appliedPlanChanges.map(c=>c.id),notes,
   needsReview:inactive(p)||shiftDays>0||deadlineSlipDays>0||missingParents.length>0||unplannedChanges.length>0||pendingPlanChanges.length>0||!hasEstimate||(!incoming.length&&plannedStartDay===null),
   // Explicit dates/requirements can be absent; never invent complete delivery.
   confidence:projectedFinishDay===null?"undated":"calendar_estimate_only"
  });
 }
 const rows=snapshot.projects.map(p=>byId.get(p.id));
 return {rows,byId,
  totals:{projects:rows.length,dated:rows.filter(r=>r.projectedFinish!==null).length,
   needsReview:rows.filter(r=>r.needsReview).length,
   deadlineRisks:rows.filter(r=>r.deadlineSlipDays>0).length,
   unknown:rows.filter(r=>r.projectedFinish===null).length,
   pendingPlans:rows.reduce((n,r)=>n+r.pendingPlanChanges.length,0),
   appliedPlans:rows.reduce((n,r)=>n+r.appliedPlanChanges.length,0)},
  warning:"Расчётные календарные даты не являются прогнозом фактического выполнения или подтверждённой приёмкой"};
}
export function renderPortfolioSchedule(snapshot, escape=escapeHtml){
 const result=portfolioSchedule(snapshot);
 const rows=result.rows.map(r=>{
  const notes=r.notes.length?r.notes.join("; "):"Расчёт без обнаруженных календарных конфликтов";
  return '<tr><td><button class="atlas-plain-button" data-action="open:'+escape(r.id)+'">'+escape(r.name)+'</button></td>'+
   '<td>'+escape(labelDate(r.declaredStart))+'</td><td>'+r.durationDays+'</td><td>'+escape(labelDate(r.plannedFinish))+'</td>'+
   '<td>'+escape(labelDate(r.projectedStart))+'</td><td>'+escape(projectedFinishLabel(r))+'</td>'+
   '<td>'+escape(labelDate(r.deadline))+'</td>'+
   '<td>'+(r.deadlineSlipDays===null?"—":r.deadlineSlipDays>0?"+"+r.deadlineSlipDays+" дн.":"В пределах плана")+'</td>'+
   '<td><small>'+escape(notes)+'</small></td></tr>';
 }).join("");
 return '<section class="card"><h2>Сроки и последствия изменений плана</h2>'+
  '<p class="muted">Исходная дата → CPM по работам → расчётный срок с учётом зависимостей между проектами. Утверждённые изменения учитываются через связанные плановые работы; автоматического переноса сроков нет.</p>'+
  '<div class="atlas-kpis"><div><small>Расчётные сроки</small><strong>'+result.totals.dated+'</strong></div><div><small>Нужен пересмотр плана</small><strong>'+result.totals.needsReview+'</strong></div><div><small>Риск нарушения срока</small><strong>'+result.totals.deadlineRisks+'</strong></div><div><small>Недостаточно дат</small><strong>'+result.totals.unknown+'</strong></div></div>'+
  '<div class="atlas-table-scroll"><table class="atlas-table"><thead><tr><th>Проект</th><th>Начало по плану</th><th>CPM, дни</th><th>Финиш локально</th><th>Начало с зависимостями</th><th>Финиш расчётный</th><th>Контрольная дата</th><th>Отклонение</th><th>Основание</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+
  '<p class="muted">CPM: рабочие и календарные длительности по выбранным календарям, без ресурсного выравнивания. Оценки не подтверждают фактическое исполнение.</p></section>';
}
export function renderProjectSchedule(snapshot,projectId,escape=escapeHtml){
 const result=portfolioSchedule(snapshot),r=result.byId.get(projectId);
 if(!r)return "";
 const predecessor=r.limitingParents.map(id=>result.byId.get(id)?.name||id);
 const linked=r.changedWork.map(w=>'<li>'+escape(w.title)+' · '+w.estimateDays+' дн. (по утверждённому изменению)</li>').join("");
 const notes=r.notes.map(note=>'<li>'+escape(note)+'</li>').join("");
 return '<section class="card"><div class="row"><h2>Пересмотр сроков проекта</h2><button data-action="dates">Изменить плановые даты</button></div>'+
  '<p>Начало по плану: <strong>'+escape(labelDate(r.declaredStart))+'</strong> · Завершение CPM: <strong>'+escape(labelDate(r.plannedFinish))+'</strong> · С учётом зависимостей: <strong>'+escape(projectedFinishLabel(r))+'</strong> · Контрольная дата: <strong>'+escape(labelDate(r.deadline))+'</strong></p>'+
  (predecessor.length?'<p class="muted">Срок ограничивают предшественники: '+escape(predecessor.join(", "))+'</p>':"")+
  (linked?'<p><strong>Работы по утверждённым изменениям</strong></p><ul>'+linked+'</ul>':"")+
  (notes?'<ul>'+notes+'</ul>':'<p class="muted">Календарных конфликтов не выявлено, но готовность не подтверждена.</p>')+
  '<p class="muted">Расчёт носит рекомендательный характер. Даты изменяются только по явному решению пользователя.</p></section>';
}


/**
 * Inspect downstream calendar consequences between two authoritative
 * portfolioSchedule() projections. Never replan, edit Work, or infer delivery.
 *
 * The source project is reported separately; only reachable downstream
 * projects can appear in rows. Multiple paths through a diamond are counted
 * once. Unknown forecasts are not converted to zero-day delays.
 */
export function portfolioScheduleChangeSummary(before,after,sourceProjectId){
 if(!before||!after||!Array.isArray(before.rows)||!Array.isArray(after.rows)||
    !(before.byId instanceof Map)||!(after.byId instanceof Map)||
    !sourceProjectId||!before.byId.has(sourceProjectId)||
    !after.byId.has(sourceProjectId))
  throw Error("Invalid portfolio correction comparison");

 const outgoing=new Map(after.rows.map(row=>[row.id,[]]));
 for(const row of after.rows){
  if(!Array.isArray(row.incoming))throw Error("Invalid portfolio schedule links");
  for(const predecessor of row.incoming){
   if(!outgoing.has(predecessor))throw Error("Missing predecessor in portfolio schedule");
   outgoing.get(predecessor).push(row.id);
  }
 }
 const downstream=new Set(),queue=[sourceProjectId];
 for(let index=0;index<queue.length;index++){
  for(const successor of outgoing.get(queue[index])||[]){
   if(successor===sourceProjectId||downstream.has(successor))continue;
   downstream.add(successor);
   queue.push(successor);
  }
 }
 const offset=(oldDate,newDate)=>{
  if(!oldDate||!newDate)return null;
  return day(newDate)-day(oldDate);
 };
 const availability=row=>
  (row.unavailableOrigins||[]).map(origin=>origin.id+":"+origin.status).sort().join("|");
 const previousSource=before.byId.get(sourceProjectId);
 const nextSource=after.byId.get(sourceProjectId);
 const source={
  id:sourceProjectId,name:nextSource.name,
  previousStart:previousSource.projectedStart??null,
  projectedStart:nextSource.projectedStart??null,
  previousFinish:previousSource.projectedFinish??null,
  projectedFinish:nextSource.projectedFinish??null,
  finishShiftDays:offset(previousSource.projectedFinish,nextSource.projectedFinish)
 };
 const rows=[];
 let shiftedTotal=0,laterTotal=0,earlierTotal=0,undatedTotal=0,restoredTotal=0;
 let newDeadlineRisks=0,resolvedDeadlineRisks=0;
 for(const row of after.rows){
  if(!downstream.has(row.id))continue;
  const old=before.byId.get(row.id);
  if(!old)throw Error("Missing previous project forecast");
  const previousStart=old.projectedStart??null,projectedStart=row.projectedStart??null;
  const previousFinish=old.projectedFinish??null,projectedFinish=row.projectedFinish??null;
  const previousDeadlineSlip=old.deadlineSlipDays??null;
  const deadlineSlipDays=row.deadlineSlipDays??null;
  const changed=previousStart!==projectedStart||previousFinish!==projectedFinish||
   previousDeadlineSlip!==deadlineSlipDays||availability(old)!==availability(row);
  if(!changed)continue;
  const startShiftDays=offset(previousStart,projectedStart);
  const finishShiftDays=offset(previousFinish,projectedFinish);
  if(finishShiftDays!==null&&finishShiftDays!==0){
   shiftedTotal++;
   if(finishShiftDays>0)laterTotal++;else earlierTotal++;
  }
  if(previousFinish&&!projectedFinish)undatedTotal++;
  if(!previousFinish&&projectedFinish)restoredTotal++;
  if(!(previousDeadlineSlip>0)&&deadlineSlipDays>0)newDeadlineRisks++;
  // Losing a forecast is not a resolved violation.
  if(previousDeadlineSlip>0&&deadlineSlipDays===0)resolvedDeadlineRisks++;
  rows.push({
   id:row.id,name:row.name,
   previousStart,projectedStart,startShiftDays,
   previousFinish,projectedFinish,finishShiftDays,
   previousDeadlineSlip,deadlineSlipDays,
   unavailableOrigins:[...(row.unavailableOrigins||[])],
   status:row.status,
   newlyUndated:Boolean(previousFinish&&!projectedFinish),
   newlyDated:Boolean(!previousFinish&&projectedFinish)
  });
 }
 return {
  source,linkedTotal:downstream.size,affectedTotal:rows.length,
  shiftedTotal,laterTotal,earlierTotal,undatedTotal,restoredTotal,
  newDeadlineRisks,resolvedDeadlineRisks,rows
 };
}

/** Conditional downstream PLAN impact of an available residual execution
 * calculation on this same immutable snapshot. Called from that calculation,
 * with its existing baseline and memo; never updates saved dates or facts.
 * @param {any} snapshot
 * @param {ReturnType<typeof portfolioSchedule>} before
 * @param {{projectId:string,finish:string,asOf:string,kind:string}} boundary
 * @param {{scheduleMemo?:any}} [options]
 */
export function previewPortfolioExecutionSchedule(snapshot,before,{projectId,finish,asOf,kind},{scheduleMemo=null}={}){
 const unavailable=reason=>({available:false,reason,after:null});
 const source=before.byId.get(projectId),finishDay=day(finish),asOfDay=day(asOf);
 if(!source||!source.projectedStart||!source.projectedFinish||source.unavailableOrigins.length||
    source.missingParents.length||finishDay===null||asOfDay===null||
    !["remaining","recorded_only"].includes(kind)||finishDay<day(source.projectedStart)||
    (kind==="remaining"?finishDay<asOfDay:finishDay>asOfDay))
  return unavailable("Нет согласованной исходной границы для расчёта зависимых проектов.");
 // A hypothetical result only supplies this boundary. Other project
 // deliveries continue to use the exact existing dependency-adjusted plan.
 let after;
 try{
  after=source.projectedFinishDay===finishDay?before:
   calculatePortfolioSchedule(snapshot,scheduleMemo,{before,id:projectId,finishDay});
 }catch(error){
  return unavailable("Календарные последствия не рассчитаны: "+(error instanceof Error?error.message:String(error)));
 }
 return {available:true,after,reason:null};
}
/** Summarize a conditional schedule without exposing its internal rows/map. */
export function summarizePortfolioExecutionImpact(snapshot,before,scenario,projectId){
 if(!scenario.available)return {available:false,kind:"conditional_plan_impact",reason:scenario.reason};
 const comparison=portfolioScheduleChangeSummary(before,scenario.after,projectId);
 const projects=new Map(snapshot.projects.map(p=>[p.id,p]));
 const rows=comparison.rows.map(row=>{
  const project=projects.get(row.id);
  const recordedFacts=project.items.filter(w=>w.actualStartDate||w.actualFinishDate).length;
  const stateSignals=project.items.filter(w=>w.state!=="todo").length;
  return {...row,deadline:before.byId.get(row.id).deadline??null,recordedFacts,stateSignals,needsExecutionReview:recordedFacts>0||stateSignals>0||project.status==="completed"};
 });
 return {...comparison,rows,available:true,kind:"conditional_plan_impact",
  executionReviewTotal:rows.filter(row=>row.needsExecutionReview).length,
  warning:"Это условное изменение календарного плана зависимых проектов, а не прогноз их фактического исполнения. Даты поставок, факты, остатки и ресурсная доступность зависимых проектов не подтверждаются."};
}

/** @param {any} snapshot @param {ReturnType<typeof portfolioSchedule>} before
 * @param {{projectId:string,finish:string,asOf:string,kind:string}} boundary
 * @param {{scheduleMemo?:any}} [options] */
export function previewPortfolioExecutionImpact(snapshot,before,boundary,{scheduleMemo=null}={}){
 const scenario=previewPortfolioExecutionSchedule(snapshot,before,boundary,{scheduleMemo});
 return summarizePortfolioExecutionImpact(snapshot,before,scenario,boundary.projectId);
}
