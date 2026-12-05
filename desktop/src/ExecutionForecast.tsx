import React,{useLayoutEffect,useMemo,useRef,useState} from "react";
import {inspectExecutionInputs} from "../../src/execution-forecast.mjs";
import {reviewExecutionFacts} from "../../src/core.mjs";
import {reusableExecutionEstimates} from "../../src/execution-assessments.mjs";
import {createPlanningJobController} from "./planning-worker-client.mjs";
import {executionTimeline} from "./scenario-timeline.mjs";
import {Lane} from "./PlanFactTimeline";
import {ExecutionPortfolioImpact} from "./ExecutionPortfolioImpact";
import {ExecutionRecoveryComparison} from "./ExecutionRecoveryComparison";
import {ExecutionResourceCoverage,executionResourceIssue,executionResourceLabel} from "./ExecutionResourceCoverage";
import type {RecoveryReview} from "../../src/atlas-planning-review.mjs";


type Estimate={days:string;readyDate:string};
type Fact={workId:string;state:string;actualStartDate:string|null;actualFinishDate:string|null};
type Filter="issues"|"remaining"|"all"|"critical"|"resource"|"late"|"fact_changes";
const workFact=(work:any):Fact=>({workId:work.id,state:work.state,actualStartDate:work.actualStartDate||null,actualFinishDate:work.actualFinishDate||null});
const factLabels:Record<string,string>={todo:"Запланирована",in_progress:"В работе",blocked:"Заблокирована",done:"Выполнена (заявлено)"};
const localDate=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const delta=(n:number|null)=>n===null?"Не определён":(n>0?"+":"")+n+" дн.";
const source=(r:any)=>r.completed?"Введён финиш":r.estimateSource==="entered_remaining"?"Введён остаток":r.estimateSource==="assumed_full_plan"?"Полная плановая оценка":"Требует оценки";

/** Conditional calculation; explicit observations can be added to the project draft. */
export function ExecutionForecast({snapshot,project,onOpenWork,onOpenProject,onOpenChange,onOpenResource,onOpenRelatedWork,onCreateCombined,onRecordAssessment,onPendingFacts,canEditFacts,initialReview,initialWorkId}:{initialReview?:RecoveryReview;initialWorkId?:string;snapshot:any;project:any;onOpenWork:(id:string)=>void;onOpenProject:(id:string)=>void;onOpenChange:(id:string|null)=>void;onOpenResource:(id:string)=>void;onOpenRelatedWork:(projectId:string,workId:string)=>void;onCreateCombined:(source:any,ids:string[],details:{title:string;rationale:string},options?:unknown)=>boolean;onRecordAssessment:(source:any,options:any,result:any,facts:Fact[])=>boolean;onPendingFacts:(pending:boolean)=>void;canEditFacts:boolean}){
 const initial=initialReview?.input.options;
 const [open,setOpen]=useState(Boolean(initial)||Boolean(initialWorkId)),[asOf,setAsOf]=useState(initial?.asOf??localDate()),[usePlan,setUsePlan]=useState(initial?.usePlanForUnstarted??false);
 const [showTimeline,setShowTimeline]=useState(true),[includeImpact,setIncludeImpact]=useState(initial?.includePortfolioImpact??false),[includeResources,setIncludeResources]=useState(initial?.includeResources??false);
 const hasDependents=useMemo(()=>(snapshot.portfolioLinks??[]).some(link=>link.from===project.id),[snapshot.portfolioLinks,project.id]);
 const [estimates,setEstimates]=useState<Record<string,Estimate>>(()=>Object.fromEntries((initial?.remaining??[]).map(row=>[row.workId,{days:row.days==null?"":String(row.days),readyDate:row.readyDate??""}]))),[query,setQuery]=useState(""),[filter,setFilter]=useState<Filter>(initialWorkId?"all":"issues"),[page,setPage]=useState(0);
 const [focusedWorkId,setFocusedWorkId]=useState(initialWorkId??null);
 const [historyNotice,setHistoryNotice]=useState("");
 const [facts,setFacts]=useState<Record<string,Fact>>({}),[factOpenId,setFactOpenId]=useState<string|null>(null);
 const factEdits=useMemo(()=>Object.values(facts),[facts]),hasFacts=factEdits.length>0;
 // The parent treats an unconfirmed fact review like its existing open form.
 useLayoutEffect(()=>{onPendingFacts(hasFacts);return ()=>onPendingFacts(false)},[hasFacts,onPendingFacts]);
 const factPreview=useMemo(()=>{
  try{return {snapshot:hasFacts?reviewExecutionFacts(snapshot,project.id,asOf,factEdits):snapshot,error:""}}
  catch(e){return {snapshot,error:e instanceof Error?e.message:String(e)}}
 },[snapshot,project.id,asOf,factEdits,hasFacts]);
 const reviewProject=factPreview.snapshot.projects.find((p:any)=>p.id===project.id)??project;
 const originalWorks=useMemo(()=>new Map<string,any>(project.items.map((w:any)=>[w.id,w])),[project.items]);
 const completedIds=useMemo(()=>new Set<string>(reviewProject.items.filter((w:any)=>w.actualFinishDate).map((w:any)=>w.id)),[reviewProject.items]);
 const [calculation,setCalculation]=useState<{snapshot:any;value:any}|null>(null),[running,setRunning]=useState(false),[error,setError]=useState("");
 const resultHeading=useRef<HTMLParagraphElement|null>(null),workHeading=useRef<HTMLParagraphElement|null>(null);
 const jobRef=useRef<ReturnType<typeof createPlanningJobController>|null>(null);
 if(!jobRef.current)jobRef.current=createPlanningJobController(()=>new Worker(new URL("./planning.worker.mjs",import.meta.url),{type:"module"}));
 const job=jobRef.current;
 const invalidate=()=>{job.cancel();setCalculation(null);setRunning(false);setError("");setFilter(old=>old==="critical"||old==="resource"||old==="late"?"remaining":old)};
 const previous=useRef({snapshot,projectId:project.id});
 useLayoutEffect(()=>{
  if(previous.current.snapshot!==snapshot||previous.current.projectId!==project.id){
   setCalculation(null);setRunning(false);setEstimates({});setUsePlan(false);setIncludeImpact(false);setIncludeResources(false);setFilter("issues");setPage(0);setError("");setHistoryNotice("");setFacts({});setFactOpenId(null);
   previous.current={snapshot,projectId:project.id};
  }
  return ()=>job.cancel()
 },[snapshot,project.id,job]);
 const remaining=useMemo(()=>Object.entries(estimates).flatMap(([workId,value])=>!completedIds.has(workId)&&(value.days!==""||value.readyDate!=="")?
  [{workId,days:value.days===""?null:Number(value.days),readyDate:value.readyDate||null}]:[]),[estimates,completedIds]);
 const inputOptions=useMemo(()=>({asOf,remaining,usePlanForUnstarted:usePlan}),[asOf,remaining,usePlan]);
 const showImpact=hasDependents||initial?.includePortfolioImpact===true;
 const options=useMemo(()=>({...inputOptions,includePortfolioImpact:showImpact&&includeImpact,includeResources}),[inputOptions,showImpact,includeImpact,includeResources]);
 const inspection=useMemo(()=>open?inspectExecutionInputs(reviewProject,inputOptions):null,[open,reviewProject,inputOptions]);
 const result=calculation?.snapshot===factPreview.snapshot&&!factPreview.error?calculation?.value:null;
 const resourceRows=useMemo(()=>new Map<string,any>((result?.resourceAssessment?.workRows??[]).map((r:any)=>[r.workId,r])),[result]);
 const rows=useMemo(()=>{
  const q=query.trim().toLocaleLowerCase("ru-RU");
  return (result?.rows??inspection?.rows??[]).filter((r:any)=>
   (!focusedWorkId||r.id===focusedWorkId)&&
   (filter==="all"||filter==="issues"&&(r.issues.length>0||Object.hasOwn(estimates,r.id)||Object.hasOwn(facts,r.id))||filter==="fact_changes"&&Object.hasOwn(facts,r.id)||filter==="remaining"&&!r.completed||filter==="critical"&&r.critical===true||filter==="resource"&&executionResourceIssue(resourceRows.get(r.id))||filter==="late"&&r.deadlineSlipDays>0)&&
   (!q||r.title.toLocaleLowerCase("ru-RU").includes(q)||r.id.toLowerCase().includes(q)));
 },[result,inspection,filter,query,estimates,resourceRows,facts,focusedWorkId]);
 const limit=8,currentPage=Math.min(page,Math.max(0,Math.ceil(rows.length/limit)-1));
 const timeline=useMemo(()=>result?.available&&showTimeline?executionTimeline(rows,{asOf:result.asOf,offset:currentPage*limit,limit}):null,[result,showTimeline,rows,currentPage]);
 const tracks=useMemo(()=>new Map<string,any>((timeline?.rows??[]).map(entry=>[entry.row.id,entry])),[timeline]);
 const changeEstimate=(id:string,key:keyof Estimate,value:string)=>{
  invalidate();setEstimates(old=>({...old,[id]:{...(old[id]??{days:"",readyDate:""}),[key]:value}}));
 };
 const updateFact=(id:string,key:Exclude<keyof Fact,"workId">,value:string|null)=>{
  if(!canEditFacts)return;
  const original=workFact(originalWorks.get(id));
  const next={...(facts[id]??original),[key]:value};
  const pending={...facts};
  if(JSON.stringify(next)===JSON.stringify(original))delete pending[id];else pending[id]=next;
  invalidate();setFacts(pending);if(!Object.keys(pending).length)setFilter(old=>old==="fact_changes"?"all":old);
 };
 const resetFact=(id:string)=>{invalidate();const next={...facts};delete next[id];setFacts(next);if(!Object.keys(next).length)setFilter(old=>old==="fact_changes"?"all":old)};
 const recordReview=()=>{
  if(!result||factPreview.error)return;
  if(onRecordAssessment(snapshot,options,result,factEdits)){
   setFacts({});setFactOpenId(null);onPendingFacts(false);
  }
 };
 const reuseAssessment=(record:any)=>{
  try{
   const recalled=reusableExecutionEstimates(reviewProject,record,asOf);
   // Preserve edits already made in this assessment. Recalling an old input
   // never confirms a fact or enables the old scenario's assumptions.
   const available=recalled.remaining.filter(row=>!estimates[row.workId]?.days&&!estimates[row.workId]?.readyDate);
   invalidate();setEstimates(old=>({...old,...Object.fromEntries(available.map(row=>[row.workId,{days:row.days===null?"":String(row.days),readyDate:row.readyDate??""}]))}));
   setFocusedWorkId(null);setFilter("issues");setQuery("");setPage(0);
   setHistoryNotice("Перенесено оценок: "+available.length+"; оставлено без переноса: "+(record.inputs.remaining.length-available.length)+". Проверьте значения на новую дату и рассчитайте прогноз.");
  }catch(e){setHistoryNotice(e instanceof Error?e.message:String(e))}
 };
 const calculate=()=>{
  if(!inspection?.dateValid||running||factPreview.error)return;
  invalidate();setRunning(true);
  job.run({kind:"project-execution",snapshot:factPreview.snapshot,projectId:project.id,options},{
   onResult:(value:any)=>{setCalculation({snapshot:factPreview.snapshot,value});setRunning(false);setFocusedWorkId(null);setFilter(value.available?"all":"issues");setQuery("");setPage(0)},
   onError:(message:string)=>{setError(message);setRunning(false)}
  });
 };
 useLayoutEffect(()=>{if(initialWorkId){workHeading.current?.focus({preventScroll:true});workHeading.current?.scrollIntoView({block:"start",behavior:"auto"})}},[initialWorkId]);
 useLayoutEffect(()=>{if(result){resultHeading.current?.scrollIntoView({block:"nearest",behavior:"auto"});resultHeading.current?.focus({preventScroll:true})}},[result]);
 return <section className="surface atlas-execution-forecast" aria-label="Прогноз исполнения проекта">
  <div className="section-heading"><div><h2>Прогноз исполнения</h2><p>Когда могут закончиться оставшиеся работы, если учесть введённые даты и оценки остатка.</p></div>
   <button type="button" className="action-button" aria-expanded={open} disabled={open&&hasFacts} onClick={()=>{if(open)invalidate();setOpen(v=>!v)}}>{open?"Скрыть прогноз исполнения":"Открыть прогноз исполнения"}</button></div>
  {open&&inspection&&<>
   {initialReview&&<p className="minor">Условия предложения по плану заполнены. Рассчитайте прогноз, затем совместный вариант исходных заявок.</p>}
   <p className="minor">Это отдельный расчёт на дату оценки. Чтобы сохранить условия и результат, зафиксируйте оценку в проекте и нажмите «Сохранить». При смене даты или редакции перенесённые оценки требуют новой проверки. Контрольный план и текущие плановые сроки не изменяются. Состояния и фактические даты меняются только по явно введённым и зафиксированным правкам.</p>
   <ExecutionAssessmentHistory records={project.executionAssessments??[]} onReuse={reuseAssessment}/>
   {historyNotice&&<p role="status" className="minor">{historyNotice}</p>}
   <section className="atlas-execution-review" aria-label="Сеанс обновления исполнения">
    <h3>Обновление исполнения</h3>
    <p className="minor">Уточните факт у нужных работ, введите остаток и рассчитайте прогноз. До фиксации правки не меняют проект. Введённые даты не подтверждают приёмку результата.</p>
    {hasFacts&&<><p role="status">{"Работ с изменениями факта: "+factEdits.length+". Сначала зафиксируйте или отмените правки перед переходом."}</p>
     <div className="button-row"><button type="button" className="text-link" onClick={()=>{setFocusedWorkId(null);setFilter("fact_changes");setQuery("");setPage(0);workHeading.current?.scrollIntoView({block:"start"})}}>Проверить изменённые работы</button>
      <button type="button" className="action-button" onClick={()=>{invalidate();setFacts({});setFactOpenId(null);setFilter("all");setPage(0)}}>Отменить правки факта</button></div></>}
    {factPreview.error&&<p role="alert" className="atlas-schedule-warning">{factPreview.error}</p>}
   </section>
   <div className="atlas-network-controls">
    <label>Дата оценки<input aria-label="Дата оценки исполнения" type="date" value={asOf} disabled={hasFacts}
     onChange={e=>{invalidate();setAsOf(e.target.value);setEstimates({});setUsePlan(false);setIncludeImpact(false);setIncludeResources(false);setPage(0)}}/></label>
    <label>Поиск работы<input type="search" aria-label="Поиск работы для прогноза исполнения" value={query} onChange={e=>{setFocusedWorkId(null);setQuery(e.target.value);setPage(0)}}/></label>
    <label>Работы<select aria-label="Фильтр прогноза исполнения" value={filter} onChange={e=>{setFocusedWorkId(null);setFilter(e.target.value as Filter);setPage(0)}}>
     <option value="issues">Требуют уточнения / введены оценки</option><option value="remaining">Оставшиеся</option><option value="all">Все</option>
     {hasFacts&&<option value="fact_changes">С изменениями факта</option>}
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
    <button type="button" className="action-button primary" disabled={running||!inspection.dateValid||Boolean(factPreview.error)} onClick={calculate}>Рассчитать прогноз исполнения</button>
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
    {hasFacts&&<p className="minor">{"Будут внесены явно заданные изменения факта по "+factEdits.length+" работам. Неизвестные даты и оценки не подменяются плановыми. Затем сохраните проект обычной командой Atlas."}</p>}
    <div className="button-row"><button type="button" className="action-button" disabled={!canEditFacts} onClick={recordReview}>{hasFacts?"Зафиксировать факт и оценку":"Зафиксировать оценку исполнения"}</button></div>
    {result.available&&<div className="metric-grid">
     <div><small>Начало расчётного остатка</small><strong>{result.remainingStart??"Нет остатка"}</strong></div>
     <div><small>Сдвиг относительно плана</small><strong>{delta(result.finishShiftDays)}</strong></div>
     <div><small>Превышение контрольной даты</small><strong>{delta(result.deadlineSlipDays)}</strong></div>
    </div>}
    {result.globalIssues.map((message:string)=><p className="atlas-schedule-warning" key={message}>{message}</p>)}
    {result.conditions.map((message:string)=><p className="minor" key={message}>{message}</p>)}
    <ExecutionReadiness value={result} onFilter={value=>{setFocusedWorkId(null);setFilter(value);setQuery("");setPage(0);workHeading.current?.scrollIntoView({block:"nearest",behavior:"auto"});workHeading.current?.focus({preventScroll:true})}}/>
    {result.available&&result.kind==="remaining"&&!includeResources&&<p className="minor">Ресурсная обеспеченность остатка не рассчитана. Для проверки включите загрузку ресурсов и пересчитайте прогноз.</p>}
    {result.resourceAssessment&&<ExecutionResourceCoverage value={result.resourceAssessment} onOpenResource={onOpenResource}
     onOpenWork={(pid,wid)=>pid===project.id?onOpenWork(wid):onOpenRelatedWork(pid,wid)}
     onFilterIssues={()=>{setFocusedWorkId(null);setFilter("resource");setQuery("");setPage(0);workHeading.current?.scrollIntoView({block:"nearest",behavior:"auto"});workHeading.current?.focus({preventScroll:true})}}/>}
    {!hasFacts&&result.available&&result.kind==="remaining"&&<ExecutionRecoveryComparison snapshot={snapshot} project={project} reference={result} options={options} initialReview={initialReview} onOpenChange={onOpenChange} onCreateCombined={onCreateCombined}/>}
    {result.portfolioImpact&&<ExecutionPortfolioImpact value={result.portfolioImpact} onOpenProject={onOpenProject}/>}
    {result.available&&<button type="button" className="action-button" aria-expanded={showTimeline} onClick={()=>setShowTimeline(v=>!v)}>{showTimeline?"Скрыть график исполнения":"Показать график исполнения"}</button>}
   </div>}
   {!result&&inspection.globalIssues.map(message=><p className="atlas-schedule-warning" key={message}>{message}</p>)}
   <p className="minor" role="status" tabIndex={-1} ref={workHeading}>{"Работ по фильтру прогноза: "+rows.length+" из "+inspection.totals.works+"."}</p>
   {focusedWorkId&&<div className="button-row"><small>Показана работа из рабочего дня. Дата оценки устанавливается на сегодня.</small><button type="button" className="text-link" onClick={()=>{setFocusedWorkId(null);setFilter("all");setQuery("");setPage(0)}}>Все работы проекта</button></div>}
   {timeline&&rows.length>0&&timeline.from&&<div className="atlas-execution-axis" aria-label="Шкала графика исполнения">
    <strong>Текущий план, факт и остаток</strong><small>{"Пунктир: дата оценки "+result.asOf+". Единая шкала для работ по фильтру."}</small>
    <div className="atlas-scenario-axis"><small>{timeline.from}</small><small>{timeline.until}</small></div>
   </div>}
   {rows.slice(currentPage*limit,(currentPage+1)*limit).map((r:any)=>{
    const original=workFact(originalWorks.get(r.id)),fact=facts[r.id]??original;
    return <article className="atlas-execution-work" key={r.id}>
    <div className="atlas-portfolio-timeline-title"><strong>{r.title}</strong><button type="button" className="text-link" aria-label={"Открыть работу для прогноза "+r.title} onClick={()=>onOpenWork(r.id)}>Работа</button></div>
    <small>{"Введённое начало: "+(r.actualStart??"нет даты")+"; финиш: "+(r.actualFinish??"нет даты")+". "+source(r)+"."}</small>
    <div className="button-row"><button type="button" className="text-link" disabled={!canEditFacts} aria-expanded={factOpenId===r.id} aria-label={(factOpenId===r.id?"Свернуть факт работы ":"Уточнить факт работы ")+r.title} onClick={()=>setFactOpenId(id=>id===r.id?null:r.id)}>{factOpenId===r.id?"Свернуть факт":"Уточнить факт"}</button>
     {Object.hasOwn(facts,r.id)&&<><small>Факт изменён, не зафиксирован</small><button type="button" className="text-link" aria-label={"Отменить правку факта работы "+r.title} onClick={()=>resetFact(r.id)}>Отменить правку</button></>}</div>
    {factOpenId===r.id&&<div className="atlas-execution-fact-editor atlas-network-controls">
     <label>Состояние<select aria-label={"Состояние для оценки работы "+r.title} disabled={!canEditFacts} value={fact.state} onChange={e=>updateFact(r.id,"state",e.target.value)}>{Object.entries(factLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
     <label>Фактическое начало<input type="date" max={asOf} aria-label={"Фактическое начало для оценки работы "+r.title} disabled={!canEditFacts} value={fact.actualStartDate??""} onChange={e=>updateFact(r.id,"actualStartDate",e.target.value||null)}/></label>
     <label>Фактический финиш<input type="date" max={asOf} aria-label={"Фактический финиш для оценки работы "+r.title} disabled={!canEditFacts} value={fact.actualFinishDate??""} onChange={e=>updateFact(r.id,"actualFinishDate",e.target.value||null)}/></label>
     <div className="button-row"><button type="button" className="text-link" disabled={!canEditFacts||!inspection.dateValid} aria-label={"Начало на дату оценки для работы "+r.title} onClick={()=>updateFact(r.id,"actualStartDate",asOf)}>Начало на дату оценки</button><button type="button" className="text-link" disabled={!canEditFacts||!inspection.dateValid} aria-label={"Финиш на дату оценки для работы "+r.title} onClick={()=>updateFact(r.id,"actualFinishDate",asOf)}>Финиш на дату оценки</button></div>
     {Object.hasOwn(facts,r.id)&&<small>{"Было: "+factLabels[original.state]+"; начало "+(original.actualStartDate??"не введено")+"; финиш "+(original.actualFinishDate??"не введён")+"."}</small>}
    </div>}
    {r.completed&&estimates[r.id]&&<small>Введённый остаток исключён из расчёта по работе с фактическим финишем.</small>}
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
   </article>})}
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

const historyResourceLabel:Record<string,string>={NO_REMAINING:"Нет остатка",NOT_ASSESSED:"Не рассчитаны",UNAVAILABLE:"Расчёт недоступен",CONFLICTS:"Есть ограничения",INCOMPLETE:"Сведения неполны",NO_KNOWN_CONFLICTS:"Нет известных конфликтов"};
function ExecutionAssessmentHistory({records,onReuse}:{records:any[];onReuse:(record:any)=>void}){
 const [expanded,setExpanded]=useState(false),[page,setPage]=useState(0);
 const ordered=useMemo(()=>[...records].sort((a,b)=>b.asOf.localeCompare(a.asOf)||b.recordedAt.localeCompare(a.recordedAt)),[records]);
 const limit=5,current=Math.min(page,Math.max(0,Math.ceil(ordered.length/limit)-1));
 if(!ordered.length)return null;
 const shown=expanded?ordered.slice(current*limit,(current+1)*limit):ordered.slice(0,1);
 return <section className="atlas-execution-history" aria-label="История оценок исполнения">
  <div className="section-heading"><div><h3>{"История оценок исполнения ("+ordered.length+")"}</h3><p>Датированные расчёты и введённые сведения о факте. Не подтверждают приёмку результата и не меняют действующий план.</p></div>
   {ordered.length>1&&<button type="button" className="text-link" aria-expanded={expanded} onClick={()=>{setExpanded(v=>!v);setPage(0)}}>{expanded?"Свернуть историю оценок":"Показать историю оценок"}</button>}</div>
  {shown.map(record=><ExecutionAssessmentRow key={record.id} record={record} onReuse={()=>onReuse(record)}/>)}
  {expanded&&ordered.length>limit&&<div className="button-row"><button type="button" className="action-button" disabled={!current} onClick={()=>setPage(current-1)}>Более новые оценки</button><small>{current*limit+1}–{Math.min((current+1)*limit,ordered.length)} из {ordered.length}</small><button type="button" className="action-button" disabled={(current+1)*limit>=ordered.length} onClick={()=>setPage(current+1)}>Более ранние оценки</button></div>}
 </section>;
}
function ExecutionAssessmentRow({record,onReuse}:{record:any;onReuse:()=>void}){
 const [show,setShow]=useState(false),[page,setPage]=useState(0),s=record.summary,inputs=record.inputs;
 const label=record.asOf+" · редакция "+record.sourceRevision;
 const n=inputs.remaining.length,limit=8;
 return <article className="atlas-execution-history-row" aria-label={"Оценка исполнения "+label+" · "+record.recordedAt}>
  <strong>{label}</strong>
  <small>{s.kind==="unavailable"?"Прогноз был недоступен":(s.kind==="recorded_only"?"Последний введённый финиш: ":"Прогноз финиша: ")+s.finish}</small>
  <small>{"Календарный финиш на дату оценки: "+(s.currentPlanFinish??"не определён")+"; контрольный срок: "+(s.deadline??"не задан")+"."}</small>
  <small>{"Остаток работ: "+s.totals.remaining+"; требуют уточнения: "+s.totals.issues+"; оценены по плану: "+s.totals.assumed+". Ресурсы: "+historyResourceLabel[s.resources]+"."}</small>
  <small>{"Условия: плановая длительность не начатых работ "+(inputs.usePlanForUnstarted?"разрешена":"не используется")+"; ресурсы "+(inputs.includeResources?"запрошены":"не запрошены")+"; влияние на портфель "+(inputs.includePortfolioImpact?"запрошено":"не запрошено")+"."}</small>
  <small>{"Зафиксировано: "+record.recordedAt.slice(0,16).replace("T"," ")+" UTC"}</small>
  {record.factReview&&<HistoricalFactChanges review={record.factReview}/>}
  {n>0&&<div className="button-row"><button type="button" className="text-link" aria-expanded={show} onClick={()=>{setShow(v=>!v);setPage(0)}}>{show?"Скрыть оценки работ":"Оценки работ ("+n+")"}</button>
   <button type="button" className="action-button" aria-label={"Перенести оценки от "+label+" · "+record.recordedAt} onClick={onReuse}>Перенести оценки</button></div>}
  {show&&<><div className="atlas-execution-history-values">{inputs.remaining.slice(page*limit,(page+1)*limit).map((w:any)=><small key={w.workId}>{w.title+": "+(w.days===null?"остаток не введён":w.days+(w.basis.durationUnit==="working_days"?" раб. дн.":" кал. дн."))+(w.readyDate?"; готовность "+w.readyDate:"")}</small>)}</div>
   {n>limit&&<div className="button-row"><button type="button" className="text-link" disabled={!page} onClick={()=>setPage(page-1)}>Предыдущие оценки работ</button><small>{page*limit+1}–{Math.min((page+1)*limit,n)} из {n}</small><button type="button" className="text-link" disabled={(page+1)*limit>=n} onClick={()=>setPage(page+1)}>Следующие оценки работ</button></div>}</>}
 </article>;
}

function HistoricalFactChanges({review}:{review:any}){
 const [open,setOpen]=useState(false),[page,setPage]=useState(0),n=review.changes.length,limit=8;
 const describe=(v:Fact)=>factLabels[v.state]+"; начало "+(v.actualStartDate??"не введено")+"; финиш "+(v.actualFinishDate??"не введён");
 return <div className="atlas-execution-history-values">
  <button type="button" className="text-link" aria-expanded={open} onClick={()=>{setOpen(v=>!v);setPage(0)}}>{open?"Скрыть изменения факта":"Изменения факта ("+n+")"}</button>
  {open&&<><small>{"Исходная редакция до внесения факта: "+review.sourceRevision}</small>
   {review.changes.slice(page*limit,(page+1)*limit).map((row:any)=><div className="atlas-execution-history-values" key={row.workId}><strong>{row.title}</strong><small>{"Было: "+describe(row.before)}</small><small>{"Стало: "+describe(row.after)}</small></div>)}
   {n>limit&&<div className="button-row"><button type="button" className="text-link" disabled={!page} onClick={()=>setPage(page-1)}>Предыдущие изменения факта</button><small>{page*limit+1}–{Math.min((page+1)*limit,n)} из {n}</small><button type="button" className="text-link" disabled={(page+1)*limit>=n} onClick={()=>setPage(page+1)}>Следующие изменения факта</button></div>}</>}
 </div>;
}
