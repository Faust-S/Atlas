import React,{useLayoutEffect,useMemo,useRef,useState} from "react";
import {createPlanningJobController} from "./planning-worker-client.mjs";
import {ScenarioTimeline} from "./ScenarioTimeline";
import type {RecoveryReview} from "../../src/atlas-planning-review.mjs";

const delta=(n:number|null)=>n===null?"Не определён":(n>0?"+":"")+n+" дн.";
const status:Record<string,string>={proposed:"Предложена",deferred:"Отложена",approved:"Утверждена",in_progress:"В работе"};
/** Compare ordinary existing changes in the current residual assessment. */
export function ExecutionRecoveryComparison({snapshot,project,reference,options,onOpenChange,onCreateCombined,initialReview}:{initialReview?:RecoveryReview;
 snapshot:any;project:any;reference:any;options:any;onOpenChange:(id:string|null)=>void;
 onCreateCombined:(source:any,ids:string[],details:{title:string;rationale:string},options?:unknown)=>boolean}){
 const [expanded,setExpanded]=useState(Boolean(initialReview)),[first,setFirst]=useState(initialReview?.input.changeIds[0]??""),[second,setSecond]=useState(initialReview?.input.changeIds[1]??"");
 const [includeCombined,setIncludeCombined]=useState(initialReview?.input.includeCombined??false),[draftOpen,setDraftOpen]=useState(false);
 const [title,setTitle]=useState("Совместное восстановление исполнения"),[rationale,setRationale]=useState("");
 const [result,setResult]=useState<any>(null),[running,setRunning]=useState(false),[error,setError]=useState("");
 const heading=useRef<HTMLParagraphElement|null>(null);
 const ref=useRef<ReturnType<typeof createPlanningJobController>|null>(null);
 if(!ref.current)ref.current=createPlanningJobController(()=>new Worker(new URL("./planning.worker.mjs",import.meta.url),{type:"module"}));
 const job=ref.current;
 const changes=useMemo(()=>(project.changes??[]).filter((c:any)=>Object.hasOwn(status,c.status)&&!c.planAppliedAt&&c.planAmendments?.length),[project.changes]);
 const chosen=changes.some((c:any)=>c.id===first)?first:changes[0]?.id??"";
 const alternative=second&&second!==chosen&&changes.some((c:any)=>c.id===second)?second:"";
 const invalidate=()=>{job.cancel();setResult(null);setRunning(false);setError("");setDraftOpen(false);setRationale("")};
 useLayoutEffect(()=>{setResult(null);setRunning(false);setError("");setDraftOpen(false);setRationale("");return ()=>job.cancel()},[snapshot,reference,options,job]);
 useLayoutEffect(()=>{if(result){heading.current?.scrollIntoView({block:"nearest",behavior:"auto"});heading.current?.focus({preventScroll:true})}},[result]);
 const run=()=>{
  if(!chosen||running)return;
  invalidate();setRunning(true);
  job.run({kind:"execution-recovery",snapshot,projectId:project.id,options,changeIds:alternative?[chosen,alternative]:[chosen],includeCombined:!!alternative&&includeCombined},{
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
     <label>Заявка A<select aria-label="Первая заявка восстановления исполнения" value={chosen} onChange={e=>{invalidate();setFirst(e.target.value);if(e.target.value===second){setSecond("");setIncludeCombined(false)}}}>
      {changes.map((c:any)=><option key={c.id} value={c.id}>{c.title+" · "+status[c.status]}</option>)}
     </select></label>
     <label>Заявка B<select aria-label="Вторая заявка восстановления исполнения" value={alternative} onChange={e=>{invalidate();setSecond(e.target.value);if(!e.target.value)setIncludeCombined(false)}}>
      <option value="">Не сравнивать вторую</option>{changes.filter((c:any)=>c.id!==chosen).map((c:any)=><option key={c.id} value={c.id}>{c.title+" · "+status[c.status]}</option>)}
     </select></label>
    </div>
    {alternative&&<label className="atlas-check"><input type="checkbox" aria-label="Рассчитать совместный вариант A + B" checked={includeCombined} onChange={e=>{invalidate();setIncludeCombined(e.target.checked)}}/> Рассчитать также совместный вариант A + B</label>}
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
    {result.combined&&<ExecutionComparisonMatrix reference={reference} result={result}/>}
    <div className="atlas-execution-options">
     {[...result.options,...(result.combined?[result.combined]:[])].map((o:any)=><article className="atlas-amendment-row" key={o.combined?"joint":("single:"+o.id)}>
      <strong>{o.combined?o.title:o.title+" · "+(status[o.status]??"Недоступна")}</strong>
      {!o.valid?<p className="atlas-schedule-warning">{o.reason}</p>:<>
       <strong>{"Финиш при условии: "+o.afterFinish}</strong>
       <div className="metric-grid">
        <div><small>Выигрыш относительно остатка</small><strong>{delta(o.advanceDays)}</strong></div>
        <div><small>Остаточное превышение срока</small><strong>{delta(o.remainingSlip)}</strong></div>
       </div>
       <small>{"Обычный план с заявкой: "+(o.planFinish??"не определён")+". Это не прогноз исполнения."}</small>
       {o.workDeadlines&&<small className={o.workDeadlines.newlyLate||o.workDeadlines.worsened||o.workDeadlines.newlyUnknown||o.workDeadlines.addedLate?"atlas-execution-issue":"minor"}>{"Работ позже срока по прогнозу: "+o.workDeadlines.before.lateProjected+" → "+o.workDeadlines.after.lateProjected+"; новых превышений: "+o.workDeadlines.newlyLate+"; новых работ позже срока: "+o.workDeadlines.addedLate+"; ухудшений: "+o.workDeadlines.worsened+"; потеря сопоставимой даты: "+o.workDeadlines.newlyUnknown+"."}</small>}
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
      {!o.combined&&changes.some((c:any)=>c.id===o.id)&&<button type="button" className="text-link" aria-label={"Открыть заявку исполнения "+o.title} onClick={()=>onOpenChange(o.id)}>Открыть обычную заявку</button>}
      {o.combined&&o.valid&&<>
       <p className="minor">Совместный вариант не применяет две заявки автоматически. Создаётся новая обычная заявка с совместимыми корректировками; исходные заявки и их статусы остаются прежними.</p>
       <button type="button" className="action-button" aria-expanded={draftOpen} onClick={()=>setDraftOpen(v=>!v)}>{draftOpen?"Закрыть подготовку составной заявки":"Подготовить составную заявку"}</button>
       {draftOpen&&<div className="atlas-execution-combined-draft">
        <label>Название<input aria-label="Название составной заявки" maxLength={500} value={title} onChange={e=>setTitle(e.target.value)}/></label>
        <label>Обоснование<textarea aria-label="Обоснование составной заявки" maxLength={2000} rows={3} value={rationale} onChange={e=>setRationale(e.target.value)}/></label>
        <p className="minor">Проверьте совместные действия и отдельно утвердите новую заявку в разделе изменений. Сохранение черновика и применение плана остаются отдельными действиями.</p>
        <button type="button" className="action-button primary" disabled={!title.trim()||rationale.trim().length<8||running}
         onClick={()=>{if(onCreateCombined(snapshot,o.changeIds,{title,rationale},options)){setDraftOpen(false);setRationale("")}}}>Создать составную заявку в черновике</button>
       </div>}
      </>}
     </article>)}
    </div>
   </>}
  </>}
 </section>;
}

/** Four comparable outcomes, no recommendation by a fabricated score. */
function ExecutionComparisonMatrix({reference,result}:{reference:any;result:any}){
 const base=reference.resourceAssessment;
 const withResources=base!==null&&base!==undefined;
 const variants=[{id:"reference",label:"Исходный",title:"Исходный остаток",valid:true,finish:result.beforeFinish,slip:result.beforeSlip,
  capacity:base?.available?base.totals:null,coverage:base?.coverage},...result.options.map((o:any,i:number)=>({
   id:"single:"+o.id,label:i===0?"A":"B",title:o.title,valid:o.valid,finish:o.afterFinish,slip:o.remainingSlip,
   capacity:o.resourceExecution?.available?o.resourceExecution.after:null,coverage:o.resourceExecution?.afterCoverage
  })),{id:"joint",label:"A + B",title:result.combined.title,valid:result.combined.valid,
   finish:result.combined.afterFinish,slip:result.combined.remainingSlip,
   capacity:result.combined.resourceExecution?.available?result.combined.resourceExecution.after:null,
   coverage:result.combined.resourceExecution?.afterCoverage}];
 const known=variants.filter(v=>v.valid&&v.finish);
 const origin=known.reduce((a,v)=>!a||v.finish<a?v.finish:a,"");
 const end=known.reduce((a,v)=>v.finish>a?v.finish:a,"");
 const days=(x:string)=>Date.parse(x+"T00:00:00Z")/86400000;
 const span=origin&&end?Math.max(1,days(end)-days(origin)):1;
 return <section className="atlas-execution-matrix" aria-label="Сопоставление исходного и совместного вариантов исполнения">
  <h3>Сопоставление вариантов исполнения</h3>
  <p className="minor">Одна дата оценки и одни контрольные сроки. Быстрый вариант не обязательно устраняет ресурсные ограничения.</p>
  {origin&&<div className="atlas-execution-matrix-axis"><small>{origin}</small><small>{end}</small></div>}
  <div className="atlas-execution-matrix-rows">
   {variants.map(v=><div className={"atlas-execution-matrix-row"+(v.id==="joint"?" joint":"")} key={v.id}>
    <div className="atlas-execution-matrix-name"><strong>{v.label}</strong><small>{v.title}</small></div>
    {v.valid?<div className="atlas-execution-matrix-outcome">
     <div className="atlas-execution-finish"><strong>{"Расчётный финиш "+v.label+": "+v.finish}</strong><span className={v.slip>0?"atlas-execution-issue":"minor"}>{v.slip===null?"Срок не задан":v.slip>0?"Отставание "+v.slip+" дн.":"Без превышения срока"}</span></div>
     {v.finish&&origin&&<div className="atlas-execution-finish-track" role="img" aria-label={"Расчётный финиш "+v.label+": "+v.finish}><span className="atlas-execution-finish-marker" style={{left:((days(v.finish)-days(origin))/span*100)+"%"}}/></div>}
     {withResources&&<small className={v.capacity?.conflictedWork>0?"atlas-execution-issue":"minor"}>{v.capacity?"Конфликтующих работ: "+v.capacity.conflictedWork+"; без ресурса: "+v.capacity.positiveUnlinked+(v.coverage==="INCOMPLETE"?"; сведения неполны":""):"Ресурсы не рассчитаны"}</small>}
    </div>:<span className="atlas-execution-issue">Вариант недоступен</span>}
   </div>)}
  </div>
 </section>;
}
