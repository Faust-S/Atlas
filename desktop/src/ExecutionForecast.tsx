import React,{useLayoutEffect,useMemo,useRef,useState} from "react";
import {inspectExecutionInputs} from "../../src/execution-forecast.mjs";
import {createPlanningJobController} from "./planning-worker-client.mjs";
import {executionTimeline} from "./scenario-timeline.mjs";
import {Lane} from "./PlanFactTimeline";
import {ExecutionPortfolioImpact} from "./ExecutionPortfolioImpact";
import {ExecutionRecoveryComparison} from "./ExecutionRecoveryComparison";
import {ExecutionResourceCoverage,executionResourceIssue,executionResourceLabel} from "./ExecutionResourceCoverage";
import type {RecoveryReview} from "../../src/atlas-planning-review.mjs";


type Estimate={days:string;readyDate:string};
type Filter="issues"|"remaining"|"all"|"critical"|"resource"|"late";
const localDate=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const delta=(n:number|null)=>n===null?"Не определён":(n>0?"+":"")+n+" дн.";
const source=(r:any)=>r.completed?"Введён финиш":r.estimateSource==="entered_remaining"?"Введён остаток":r.estimateSource==="assumed_full_plan"?"Полная плановая оценка":"Требует оценки";

/** Temporary scenario. All facts are read from the existing Work model. */
export function ExecutionForecast({snapshot,project,onOpenWork,onOpenProject,onOpenChange,onOpenResource,onOpenRelatedWork,onCreateCombined,initialReview}:{initialReview?:RecoveryReview;snapshot:any;project:any;onOpenWork:(id:string)=>void;onOpenProject:(id:string)=>void;onOpenChange:(id:string|null)=>void;onOpenResource:(id:string)=>void;onOpenRelatedWork:(projectId:string,workId:string)=>void;onCreateCombined:(source:any,ids:string[],details:{title:string;rationale:string},options?:unknown)=>boolean}){
 const initial=initialReview?.input.options;
 const [open,setOpen]=useState(Boolean(initial)),[asOf,setAsOf]=useState(initial?.asOf??localDate()),[usePlan,setUsePlan]=useState(initial?.usePlanForUnstarted??false);
 const [showTimeline,setShowTimeline]=useState(true),[includeImpact,setIncludeImpact]=useState(initial?.includePortfolioImpact??false),[includeResources,setIncludeResources]=useState(initial?.includeResources??false);
 const hasDependents=useMemo(()=>(snapshot.portfolioLinks??[]).some(link=>link.from===project.id),[snapshot.portfolioLinks,project.id]);
 const [estimates,setEstimates]=useState<Record<string,Estimate>>(()=>Object.fromEntries((initial?.remaining??[]).map(row=>[row.workId,{days:row.days==null?"":String(row.days),readyDate:row.readyDate??""}]))),[query,setQuery]=useState(""),[filter,setFilter]=useState<Filter>("issues"),[page,setPage]=useState(0);
 const [calculation,setCalculation]=useState<{snapshot:any;value:any}|null>(null),[running,setRunning]=useState(false),[error,setError]=useState("");
 const resultHeading=useRef<HTMLParagraphElement|null>(null),workHeading=useRef<HTMLParagraphElement|null>(null);
 const jobRef=useRef<ReturnType<typeof createPlanningJobController>|null>(null);
 if(!jobRef.current)jobRef.current=createPlanningJobController(()=>new Worker(new URL("./planning.worker.mjs",import.meta.url),{type:"module"}));
 const job=jobRef.current;
 const invalidate=()=>{job.cancel();setCalculation(null);setRunning(false);setError("");setFilter(old=>old==="critical"||old==="resource"||old==="late"?"remaining":old)};
 const previous=useRef({snapshot,projectId:project.id});
 useLayoutEffect(()=>{
  if(previous.current.snapshot!==snapshot||previous.current.projectId!==project.id){
   setCalculation(null);setRunning(false);setEstimates({});setUsePlan(false);setIncludeImpact(false);setIncludeResources(false);setFilter("issues");setPage(0);setError("");
   previous.current={snapshot,projectId:project.id};
  }
  return ()=>job.cancel()
 },[snapshot,project.id,job]);
 const remaining=useMemo(()=>Object.entries(estimates).flatMap(([workId,value])=>value.days!==""||value.readyDate!==""?
  [{workId,days:value.days===""?null:Number(value.days),readyDate:value.readyDate||null}]:[]),[estimates]);
 const inputOptions=useMemo(()=>({asOf,remaining,usePlanForUnstarted:usePlan}),[asOf,remaining,usePlan]);
 const showImpact=hasDependents||initial?.includePortfolioImpact===true;
 const options=useMemo(()=>({...inputOptions,includePortfolioImpact:showImpact&&includeImpact,includeResources}),[inputOptions,showImpact,includeImpact,includeResources]);
 const inspection=useMemo(()=>open?inspectExecutionInputs(project,inputOptions):null,[open,project,inputOptions]);
 const result=calculation?.snapshot===snapshot?calculation?.value:null;
 const resourceRows=useMemo(()=>new Map<string,any>((result?.resourceAssessment?.workRows??[]).map((r:any)=>[r.workId,r])),[result]);
 const rows=useMemo(()=>{
  const q=query.trim().toLocaleLowerCase("ru-RU");
  return (result?.rows??inspection?.rows??[]).filter((r:any)=>
   (filter==="all"||filter==="issues"&&(r.issues.length>0||Object.hasOwn(estimates,r.id))||filter==="remaining"&&!r.completed||filter==="critical"&&r.critical===true||filter==="resource"&&executionResourceIssue(resourceRows.get(r.id))||filter==="late"&&r.deadlineSlipDays>0)&&
   (!q||r.title.toLocaleLowerCase("ru-RU").includes(q)||r.id.toLowerCase().includes(q)));
 },[result,inspection,filter,query,estimates,resourceRows]);
 const limit=8,currentPage=Math.min(page,Math.max(0,Math.ceil(rows.length/limit)-1));
 const timeline=useMemo(()=>result?.available&&showTimeline?executionTimeline(rows,{asOf:result.asOf,offset:currentPage*limit,limit}):null,[result,showTimeline,rows,currentPage]);
 const tracks=useMemo(()=>new Map<string,any>((timeline?.rows??[]).map(entry=>[entry.row.id,entry])),[timeline]);
 const changeEstimate=(id:string,key:keyof Estimate,value:string)=>{
  invalidate();setEstimates(old=>({...old,[id]:{...(old[id]??{days:"",readyDate:""}),[key]:value}}));
 };
 const calculate=()=>{
  if(!inspection?.dateValid||running)return;
  invalidate();setRunning(true);
  job.run({kind:"project-execution",snapshot,projectId:project.id,options},{
   onResult:(value:any)=>{setCalculation({snapshot,value});setRunning(false);setFilter(value.available?"all":"issues");setQuery("");setPage(0)},
   onError:(message:string)=>{setError(message);setRunning(false)}
  });
 };
 useLayoutEffect(()=>{if(result){resultHeading.current?.scrollIntoView({block:"nearest",behavior:"auto"});resultHeading.current?.focus({preventScroll:true})}},[result]);
 return <section className="surface atlas-execution-forecast" aria-label="Прогноз исполнения проекта">
  <div className="section-heading"><div><h2>Прогноз исполнения</h2><p>Когда могут закончиться оставшиеся работы, если учесть введённые даты и оценки остатка.</p></div>
   <button type="button" className="action-button" aria-expanded={open} onClick={()=>{if(open)invalidate();setOpen(v=>!v)}}>{open?"Скрыть прогноз исполнения":"Открыть прогноз исполнения"}</button></div>
  {open&&inspection&&<>
   {initialReview&&<p className="minor">Условия предложения по плану заполнены. Рассчитайте прогноз, затем совместный вариант исходных заявок.</p>}
   <p className="minor">Это отдельный расчёт на дату оценки. Введённые здесь оценки временные и не сохраняются. При смене даты или редакции проекта их нужно уточнить заново. Контрольный план, текущие сроки, состояния и фактические даты не изменяются.</p>
   <div className="atlas-network-controls">
    <label>Дата оценки<input aria-label="Дата оценки исполнения" type="date" value={asOf}
     onChange={e=>{invalidate();setAsOf(e.target.value);setEstimates({});setUsePlan(false);setIncludeImpact(false);setIncludeResources(false);setPage(0)}}/></label>
    <label>Поиск работы<input type="search" aria-label="Поиск работы для прогноза исполнения" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
    <label>Работы<select aria-label="Фильтр прогноза исполнения" value={filter} onChange={e=>{setFilter(e.target.value as Filter);setPage(0)}}>
     <option value="issues">Требуют уточнения / введены оценки</option><option value="remaining">Оставшиеся</option><option value="all">Все</option>
     {result?.available&&result.kind==="remaining"&&<option value="critical">Критические работы остатка</option>}
     {result?.resourceAssessment?.available&&<option value="resource">Ресурсные ограничения</option>}
     {result&&<option value="late">Позже контрольного срока</option>}
    </select></label>
   </div>
   <label className="atlas-check"><input type="checkbox" aria-label="Использовать плановую длительность не начатых работ" checked={usePlan}
    onChange={e=>{invalidate();setUsePlan(e.target.checked);setPage(0)}}/> Для работ без введённого начала использовать полную плановую длительность</label>
   {showImpact&&<label className="atlas-check"><input type="checkbox" aria-label="Оценить влияние на зависимые проекты" checked={includeImpact} onChange={e=>{invalidate();setIncludeImpact(e.target.checked)}}/> Оценить влияние на зависимые проекты</label>}
   <label className="atlas-check"><input type="checkbox" aria-label="Проверить ресурсы остатка" checked={includeResources} onChange={e=>{invalidate();setIncludeResources(e.target.checked)}}/> Проверить загрузку ресурсов остатка</label>
   <div className="metric-grid">
    <div><small>Работ с введённым финишем</small><strong>{inspection.totals.recordedFinish}</strong></div>
    <div><small>Оставшихся работ</small><strong>{inspection.totals.remaining}</strong></div>
    <div><small>Требуют уточнения</small><strong>{inspection.totals.issues}</strong></div>
    <div><small>Оценены по плану</small><strong>{inspection.totals.assumed}</strong></div>
   </div>
   <div className="button-row">
    <button type="button" className="action-button primary" disabled={running||!inspection.dateValid} onClick={calculate}>Рассчитать прогноз исполнения</button>
    {running&&<button type="button" className="action-button" onClick={invalidate}>Отменить расчёт</button>}
    <button type="button" className="action-button" onClick={()=>{invalidate();setEstimates({});setUsePlan(false);setIncludeImpact(false);setIncludeResources(false);setPage(0)}}>Очистить условия</button>
   </div>
   {running&&<p role="status" className="minor">Вычисляется остаток проекта. Можно изменить условия или отменить расчёт.</p>}
   {error&&<p role="alert" className="atlas-schedule-warning">{error}</p>}
   {result&&<div className="atlas-execution-result">
    <p ref={resultHeading} tabIndex={-1} role="status"><strong>{result.available?
     result.kind==="recorded_only"?"Последний введённый финиш: "+result.finish:"Расчётный финиш остатка: "+result.finish:
     "Прогноз исполнения недоступен. Уточните исходные сведения."}</strong></p>
    <p className="minor">{"Действующий календарный финиш: "+(result.currentPlanFinish??"не определён")+". Дата оценки: "+result.asOf+"."}</p>
    {result.available&&<div className="metric-grid">
     <div><small>Начало расчётного остатка</small><strong>{result.remainingStart??"Нет остатка"}</strong></div>
     <div><small>Сдвиг относительно плана</small><strong>{delta(result.finishShiftDays)}</strong></div>
     <div><small>Превышение контрольной даты</small><strong>{delta(result.deadlineSlipDays)}</strong></div>
    </div>}
    {result.globalIssues.map((message:string)=><p className="atlas-schedule-warning" key={message}>{message}</p>)}
    {result.conditions.map((message:string)=><p className="minor" key={message}>{message}</p>)}
    <ExecutionReadiness value={result} onFilter={value=>{setFilter(value);setQuery("");setPage(0);workHeading.current?.scrollIntoView({block:"nearest",behavior:"auto"});workHeading.current?.focus({preventScroll:true})}}/>
    {result.available&&result.kind==="remaining"&&!includeResources&&<p className="minor">Ресурсная обеспеченность остатка не рассчитана. Для проверки включите загрузку ресурсов и пересчитайте прогноз.</p>}
    {result.resourceAssessment&&<ExecutionResourceCoverage value={result.resourceAssessment} onOpenResource={onOpenResource}
     onOpenWork={(pid,wid)=>pid===project.id?onOpenWork(wid):onOpenRelatedWork(pid,wid)}
     onFilterIssues={()=>{setFilter("resource");setQuery("");setPage(0);workHeading.current?.scrollIntoView({block:"nearest",behavior:"auto"});workHeading.current?.focus({preventScroll:true})}}/>}
    {result.available&&result.kind==="remaining"&&<ExecutionRecoveryComparison snapshot={snapshot} project={project} reference={result} options={options} initialReview={initialReview} onOpenChange={onOpenChange} onCreateCombined={onCreateCombined}/>}
    {result.portfolioImpact&&<ExecutionPortfolioImpact value={result.portfolioImpact} onOpenProject={onOpenProject}/>}
    {result.available&&<button type="button" className="action-button" aria-expanded={showTimeline} onClick={()=>setShowTimeline(v=>!v)}>{showTimeline?"Скрыть график исполнения":"Показать график исполнения"}</button>}
   </div>}
   {!result&&inspection.globalIssues.map(message=><p className="atlas-schedule-warning" key={message}>{message}</p>)}
   <p className="minor" role="status" tabIndex={-1} ref={workHeading}>{"Работ по фильтру прогноза: "+rows.length+" из "+inspection.totals.works+"."}</p>
   {timeline&&rows.length>0&&timeline.from&&<div className="atlas-execution-axis" aria-label="Шкала графика исполнения">
    <strong>Текущий план, факт и остаток</strong><small>{"Пунктир: дата оценки "+result.asOf+". Единая шкала для работ по фильтру."}</small>
    <div className="atlas-scenario-axis"><small>{timeline.from}</small><small>{timeline.until}</small></div>
   </div>}
   {rows.slice(currentPage*limit,(currentPage+1)*limit).map((r:any)=><article className="atlas-execution-work" key={r.id}>
    <div className="atlas-portfolio-timeline-title"><strong>{r.title}</strong><button type="button" className="text-link" aria-label={"Открыть работу для прогноза "+r.title} onClick={()=>onOpenWork(r.id)}>Работа</button></div>
    <small>{"Введённое начало: "+(r.actualStart??"нет даты")+"; финиш: "+(r.actualFinish??"нет даты")+". "+source(r)+"."}</small>
    {tracks.has(r.id)&&<div className="atlas-execution-tracks">
     <Lane value={tracks.get(r.id).reference} label="Текущий план" variant="reference" critical={r.currentPlanCritical===true} marker={timeline?.anchorLeft}/>
     <Lane value={tracks.get(r.id).actual} label="Введённый факт" variant="actual" marker={timeline?.anchorLeft}/>
     <Lane value={tracks.get(r.id).forecast} label="Прогноз остатка" variant="forecast" critical={r.critical===true} marker={timeline?.anchorLeft} missingLabel={r.completed?"Остаток не требуется":undefined}/>
    </div>}
    {!r.completed&&<div className="atlas-network-controls">
     <label>{"Остаток, "+(r.durationUnit==="working_days"?"рабочих":"календарных")+" дней"}<input type="number" min={0} max={36500} step={1} aria-label={"Остаток работы "+r.title}
      value={estimates[r.id]?.days??""} placeholder={r.remainingDays===null?"Укажите":String(r.remainingDays)} onChange={e=>changeEstimate(r.id,"days",e.target.value)}/></label>
     <label>Не ранее<input type="date" aria-label={"Готовность работы "+r.title} value={estimates[r.id]?.readyDate??""} onChange={e=>changeEstimate(r.id,"readyDate",e.target.value)}/></label>
    </div>}
    {resourceRows.has(r.id)&&<small className={executionResourceIssue(resourceRows.get(r.id))?"atlas-execution-issue":"minor"}>{executionResourceLabel(resourceRows.get(r.id))}</small>}
    {r.dueDate&&<small className={r.deadlineSlipDays>0?"atlas-execution-issue":"minor"}>{"Контрольный срок работы: "+r.dueDate+(r.deadlineSlipDays==null?"; пока нет сопоставимой даты.":r.deadlineSlipDays>0?(r.completed?"; введённый финиш позже на ":"; прогноз позже на ")+r.deadlineSlipDays+" дн.":"; в пределах срока.")}</small>}
    {r.issues.map((message:string,i:number)=><small className="atlas-execution-issue" key={i}>{message}</small>)}
    {result?.available&&!r.completed&&<small>{"Остаток: "+r.projectedStart+" → "+r.projectedFinish+(r.critical?" · критический":"")}</small>}
   </article>)}
   {!rows.length&&<p className="minor">По выбранному фильтру работ нет.</p>}
   {rows.length>limit&&<div className="button-row">
    <button type="button" className="action-button" disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>Предыдущие работы исполнения</button>
    <small>{currentPage*limit+1}–{Math.min((currentPage+1)*limit,rows.length)} из {rows.length}</small>
    <button type="button" className="action-button" disabled={(currentPage+1)*limit>=rows.length} onClick={()=>setPage(currentPage+1)}>Следующие работы исполнения</button>
   </div>}
  </>}
 </section>
}

function ExecutionReadiness({value,onFilter}:{value:any;onFilter:(filter:Filter)=>void}){
 const r=value.readiness,w=r.workDeadlines,d=r.dependencies,c=r.changes;
 const late=w.lateRecorded+w.lateProjected;
 const calendar=r.calendar==="UNAVAILABLE"?"Нет расчётного финиша":r.calendar==="NO_DEADLINE"?"Контрольный срок проекта не задан":r.calendar==="LATE"?"Финиш позже контрольного срока на "+value.deadlineSlipDays+" дн.":"Расчётный срок проекта соблюдается";
 const resources:Record<string,string>={NO_REMAINING:"Нет оставшихся работ",NOT_ASSESSED:"Загрузка остатка не рассчитана",UNAVAILABLE:"Ресурсный расчёт недоступен",CONFLICTS:"Есть ресурсные ограничения",INCOMPLETE:"Сведения о ресурсах неполны",NO_KNOWN_CONFLICTS:"В известных интервалах превышений нет"};
 const downstream:Record<string,string>={NO_DEPENDENTS:"Нет зависимых проектов",NOT_ASSESSED:"Последствия ещё не рассчитаны",UNAVAILABLE:"Последствия не определены",REVIEW:"Есть последствия, требующие сверки",ASSESSED:"Календарные последствия рассчитаны"};
 return <section className="atlas-execution-readiness" aria-label="Условия исполнения проекта">
  <h3>Что требует внимания</h3>
  <div className="atlas-execution-readiness-row"><strong>Сроки</strong><div>
   <small>{calendar}</small>
   <small>{"Работы позже срока: по факту "+w.lateRecorded+", по прогнозу "+w.lateProjected+". Без контрольной даты: "+w.withoutDeadline+"; без сопоставимой даты: "+w.unknown+"."}</small>
   {late>0&&<button type="button" className="text-link" onClick={()=>onFilter("late")}>Показать работы позже контрольного срока</button>}
   {value.totals.issues>0&&<button type="button" className="text-link" onClick={()=>onFilter("issues")}>Уточнить исходные сведения</button>}
  </div></div>
  <div className="atlas-execution-readiness-row"><strong>Ресурсы</strong><div><small>{resources[r.resources]}</small>
   {r.resources==="CONFLICTS"&&<button type="button" className="text-link" onClick={()=>onFilter("resource")}>Работы с ограничениями</button>}
  </div></div>
  <div className="atlas-execution-readiness-row"><strong>Зависимости</strong><div>
   <small>{d.direct?"Предшествующих проектов: "+d.direct+". Расчётная готовность: "+(d.plannedReady??"не определена")+". Поставки требуют отдельного подтверждения.":"Нет предшествующих проектов."}</small>
   <small>{downstream[r.downstream]}</small>
  </div></div>
  <div className="atlas-execution-readiness-row"><strong>Решения</strong><small>{"Утверждённых корректировок к применению: "+c.pending+". Изменений без связанных работ: "+c.missingWork+"."}</small></div>
  <p className="minor">Оценка помогает проверить план. Она не заменяет подтверждение готовности ресурсов, результатов и разрешения на исполнение.</p>
 </section>;
}
