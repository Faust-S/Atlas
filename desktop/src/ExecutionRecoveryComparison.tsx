import React,{useLayoutEffect,useMemo,useRef,useState} from "react";
import {createPlanningJobController} from "./planning-worker-client.mjs";
import {ScenarioTimeline} from "./ScenarioTimeline";

const delta=(n:number|null)=>n===null?"Не определён":(n>0?"+":"")+n+" дн.";
const status:Record<string,string>={proposed:"Предложена",deferred:"Отложена",approved:"Утверждена",in_progress:"В работе"};
/** Compare ordinary existing changes in the current residual assessment. */
export function ExecutionRecoveryComparison({snapshot,project,reference,options,onOpenChange}:{
 snapshot:any;project:any;reference:any;options:any;onOpenChange:(id:string|null)=>void}){
 const [expanded,setExpanded]=useState(false),[first,setFirst]=useState(""),[second,setSecond]=useState("");
 const [result,setResult]=useState<any>(null),[running,setRunning]=useState(false),[error,setError]=useState("");
 const heading=useRef<HTMLParagraphElement|null>(null);
 const ref=useRef<ReturnType<typeof createPlanningJobController>|null>(null);
 if(!ref.current)ref.current=createPlanningJobController(()=>new Worker(new URL("./planning.worker.mjs",import.meta.url),{type:"module"}));
 const job=ref.current;
 const changes=useMemo(()=>(project.changes??[]).filter((c:any)=>Object.hasOwn(status,c.status)&&!c.planAppliedAt&&c.planAmendments?.length),[project.changes]);
 const chosen=changes.some((c:any)=>c.id===first)?first:changes[0]?.id??"";
 const alternative=second&&second!==chosen&&changes.some((c:any)=>c.id===second)?second:"";
 const invalidate=()=>{job.cancel();setResult(null);setRunning(false);setError("")};
 useLayoutEffect(()=>{setResult(null);setRunning(false);setError("");return ()=>job.cancel()},[snapshot,reference,options,job]);
 useLayoutEffect(()=>{if(result){heading.current?.scrollIntoView({block:"nearest",behavior:"auto"});heading.current?.focus({preventScroll:true})}},[result]);
 const run=()=>{
  if(!chosen||running)return;
  invalidate();setRunning(true);
  job.run({kind:"execution-recovery",snapshot,projectId:project.id,options,changeIds:alternative?[chosen,alternative]:[chosen]},{
   onResult:(value:any)=>{setResult(value);setRunning(false)},
   onError:(message:string)=>{setError(message);setRunning(false)}
  });
 };
 return <section className="atlas-execution-recovery" aria-label="Варианты восстановления исполнения">
  <button type="button" className="action-button" aria-expanded={expanded}
   onClick={()=>{if(expanded)invalidate();setExpanded(v=>!v)}}>{expanded?"Скрыть варианты восстановления исполнения":"Сравнить варианты восстановления исполнения"}</button>
  {expanded&&<>
   <p className="minor">Сравнение обычных заявок на той же дате оценки. Факт, введённый остаток и контрольные сроки сохраняются. Смена раздела закрывает временный прогноз.</p>
   <p><strong>{"Исходный финиш остатка: "+reference.finish}</strong>{" · "+reference.asOf}</p>
   {!changes.length?<p className="minor">Нет неприменённых заявок с корректировками плана. Подготовьте допустимое изменение в существующем разделе.</p>:<>
    <div className="atlas-network-controls">
     <label>Заявка A<select aria-label="Первая заявка восстановления исполнения" value={chosen} onChange={e=>{invalidate();setFirst(e.target.value);if(e.target.value===second)setSecond("")}}>
      {changes.map((c:any)=><option key={c.id} value={c.id}>{c.title+" · "+status[c.status]}</option>)}
     </select></label>
     <label>Заявка B<select aria-label="Вторая заявка восстановления исполнения" value={alternative} onChange={e=>{invalidate();setSecond(e.target.value)}}>
      <option value="">Не сравнивать вторую</option>{changes.filter((c:any)=>c.id!==chosen).map((c:any)=><option key={c.id} value={c.id}>{c.title+" · "+status[c.status]}</option>)}
     </select></label>
    </div>
    <div className="button-row">
     <button type="button" className="action-button primary" disabled={running||!chosen} onClick={run}>Рассчитать варианты исполнения</button>
     {running&&<button type="button" className="action-button" onClick={invalidate}>Отменить сравнение исполнения</button>}
    </div>
   </>}
   <button type="button" className="text-link" onClick={()=>onOpenChange(null)}>Перейти к изменениям плана</button>
   {running&&<p role="status" className="minor">Сравниваются исходный остаток и выбранные заявки. Расчёт можно отменить.</p>}
   {error&&<p role="alert" className="atlas-schedule-warning">{error}</p>}
   {result&&<>
    <p ref={heading} tabIndex={-1} role="status"><strong>Сравнение вариантов исполнения готово</strong></p>
    <p className="minor">{result.warning}</p>
    <div className="atlas-execution-options">
     {result.options.map((o:any)=><article className="atlas-amendment-row" key={o.id}>
      <strong>{o.title+" · "+(status[o.status]??"Недоступна")}</strong>
      {!o.valid?<p className="atlas-schedule-warning">{o.reason}</p>:<>
       <strong>{"Финиш при условии: "+o.afterFinish}</strong>
       <div className="metric-grid">
        <div><small>Выигрыш относительно остатка</small><strong>{delta(o.advanceDays)}</strong></div>
        <div><small>Остаточное превышение срока</small><strong>{delta(o.remainingSlip)}</strong></div>
       </div>
       <small>{"Обычный план с заявкой: "+(o.planFinish??"не определён")+". Это не прогноз исполнения."}</small>
       {o.retainedManual>0&&<small>{"Сохранены ручные оценки изменённых работ: "+o.retainedManual+". Для пересмотра остатка уточните исходные оценки."}</small>}
       {o.newWorks>0&&<small>{"Включено новых работ по полной плановой оценке: "+o.newWorks+"."}</small>}
       {o.impact&&(o.impact.available?<small>{"Проекты с изменившимися календарными сроками: "+(result.beforeImpact?.available?result.beforeImpact.affectedTotal+" → ":"")+o.impact.affectedTotal+"; новые превышения: "+o.impact.newDeadlineRisks+"."}</small>:<small>{o.impact.reason}</small>)}
       {o.resourceExecution&&(o.resourceExecution.available?<div className="atlas-execution-capacity-comparison">
        <strong>Ресурсы остатка</strong>
        <small>{"Работ с конфликтами остатка: "+o.resourceExecution.before.conflictedWork+" → "+o.resourceExecution.after.conflictedWork+"."}</small>
        <small>{"Дней перегрузки ресурсов остатка: "+o.resourceExecution.before.overloadDays+" → "+o.resourceExecution.after.overloadDays+"; вне доступности: "+o.resourceExecution.before.unavailableDays+" → "+o.resourceExecution.after.unavailableDays+"."}</small>
        <small>{"Новых конфликтующих работ: "+o.resourceExecution.changes.newlyConflicted+"; устранённых: "+o.resourceExecution.changes.cleared+"; новых дат конфликта: "+o.resourceExecution.changes.newDateWorks+"."}</small>
        <small>{"Работ без ресурса: "+o.resourceExecution.before.positiveUnlinked+" → "+o.resourceExecution.after.positiveUnlinked+"; обязательств других проектов без будущих дат: "+o.resourceExecution.beforeBackground.unknown+" → "+o.resourceExecution.afterBackground.unknown+"."}</small>
        {o.resourceExecution.afterCoverage==="INCOMPLETE"&&<small className="atlas-execution-issue">Сведения о ресурсах остатка неполны.</small>}
       </div>:<small className="atlas-execution-issue">{o.resourceExecution.reason}</small>)}
       <small>{"Конфликтующие работы в обычном плане: "+o.resourcePlan.conflictWorksBefore+" → "+o.resourcePlan.conflictWorksAfter+
        "; новых конфликтов: "+o.resourcePlan.newlyConflicted+"; ухудшившихся ресурсов: "+o.resourcePlan.worseResources+"."}</small>
       {o.resourcePlan.newlyUndated>0&&<small className="atlas-schedule-warning">{"В обычном плане теряют даты: "+o.resourcePlan.newlyUndated+" работ."}</small>}
       <ScenarioTimeline result={o} mode="execution"/>
      </>}
      {changes.some((c:any)=>c.id===o.id)&&<button type="button" className="text-link" aria-label={"Открыть заявку исполнения "+o.title} onClick={()=>onOpenChange(o.id)}>Открыть обычную заявку</button>}
     </article>)}
    </div>
   </>}
  </>}
 </section>;
}
