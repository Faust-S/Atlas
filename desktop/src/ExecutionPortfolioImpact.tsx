import React,{useMemo,useState} from "react";
import {planFactTimeline} from "./scenario-timeline.mjs";
import {Lane} from "./PlanFactTimeline";

const delta=(n:number|null)=>n===null?"Не определён":(n>0?"+":"")+n+" дн.";
type Filter="all"|"new-risk"|"late"|"review"|"unknown";
const firstLate=(row:any)=>row.deadlineSlipDays>0&&!(row.previousDeadlineSlip>0);
function deadlineEffect(row:any){
 if(!row.deadline)return "Контрольная дата не задана.";
 const change="Контрольная дата: "+row.deadline+". Превышение: "+delta(row.previousDeadlineSlip)+" → "+(row.deadlineSlipDays===null?"не рассчитано.":delta(row.deadlineSlipDays));
 if(firstLate(row))return change+" "+(row.previousDeadlineSlip===0?"Новый риск срока.":"Превышение выявлено в этом расчёте; прежний срок не оценён.");
 if(row.deadlineSlipDays>0)return change+" Превышение было уже в текущем плане.";
 if(row.previousDeadlineSlip>0&&row.deadlineSlipDays===0)return change+" В этом сценарии превышения нет.";
 return change;
}
/** Conditional changes to the current plans of dependent projects only. */
export function ExecutionPortfolioImpact({value,onOpenProject}:{value:any;onOpenProject:(id:string)=>void}){
 const [query,setQuery]=useState(""),[filter,setFilter]=useState<Filter>("all"),[page,setPage]=useState(0);
 const rows=useMemo(()=>{
  const q=query.trim().toLocaleLowerCase("ru-RU");
  return (value.rows??[]).filter((row:any)=>
   (filter==="all"||filter==="new-risk"&&firstLate(row)||filter==="late"&&row.deadlineSlipDays>0||filter==="review"&&row.needsExecutionReview||filter==="unknown"&&!row.projectedFinish)&&
   (!q||row.name.toLocaleLowerCase("ru-RU").includes(q)||row.id.toLowerCase().includes(q)));
 },[value,filter,query]);
 const limit=6,currentPage=Math.min(page,Math.max(0,Math.ceil(rows.length/limit)-1));
 const view=useMemo(()=>value.available?planFactTimeline(rows.map((row:any)=>({...row,
  referenceStart:row.previousStart,referenceFinish:row.previousFinish,
  forecastStart:row.projectedStart,forecastFinish:row.projectedFinish,
  added:false,removed:false,actualStart:null,actualFinish:null
 })),{offset:currentPage*limit,limit,anchorDate:value.source.projectedFinish}):null,[value,rows,currentPage]);
 return <section className="atlas-execution-impact" aria-label="Условное влияние на календарный план зависимых проектов">
  <h3>Влияние на зависимые проекты</h3>
  {!value.available?<p className="atlas-schedule-warning">{value.reason}</p>:<>
   <p className="minor">{value.warning}</p>
   <p>{"Финиш исходного проекта: "+(value.source.previousFinish??"не определён")+" → "+value.source.projectedFinish+"."}</p>
   <div className="metric-grid">
    <div><small>Связанных проектов</small><strong>{value.linkedTotal}</strong></div>
    <div><small>Изменились сроки</small><strong>{value.affectedTotal}</strong></div>
    <div><small>Новые превышения срока</small><strong>{value.newDeadlineRisks}</strong></div>
    <div><small>Требуется сверка исполнения</small><strong>{value.executionReviewTotal}</strong></div>
   </div>
   {value.undatedTotal>0&&<p className="atlas-schedule-warning">{"Потеряли расчётную дату: "+value.undatedTotal+"."}</p>}
   {value.affectedTotal===0?<p className="minor">Изменений календарного плана зависимых проектов не обнаружено. Другие ограничения могут определять их сроки.</p>:<>
    <div className="atlas-network-controls">
     <label>Проект<input type="search" aria-label="Найти зависимый проект" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
     <label>Фильтр<select aria-label="Фильтр зависимых проектов" value={filter} onChange={e=>{setFilter(e.target.value as Filter);setPage(0)}}>
      <option value="all">Все изменившиеся</option><option value="new-risk">Новые превышения срока</option><option value="late">Все превышения срока</option><option value="review">Сведения об исполнении</option><option value="unknown">Не определён финиш</option>
     </select></label>
    </div>
    <p role="status" className="minor">{"Зависимых проектов по фильтру: "+rows.length+" из "+value.affectedTotal+"."}</p>
    <p className="minor">Пунктир показывает условный финиш исходного проекта. Переход к другому проекту закрывает временный расчёт.</p>
    {view?.from&&rows.length>0&&<div className="atlas-scenario-axis"><small>{view.from}</small><small>{view.until}</small></div>}
    {view?.rows.map(({row,reference,forecast})=><article className="atlas-scenario-work" key={row.id}>
     <div className="atlas-portfolio-timeline-title"><strong>{row.name}</strong><button type="button" className="text-link" aria-label={"Открыть зависимый проект "+row.name} onClick={()=>onOpenProject(row.id)}>График проекта</button></div>
     <div className="atlas-execution-tracks">
      <Lane value={reference} label="Текущий план" variant="reference" marker={view.anchorLeft}/>
      <Lane value={forecast} label="При условии" variant="forecast" marker={view.anchorLeft}/>
     </div>
     <small>{"Сдвиг финиша: "+delta(row.finishShiftDays)+" · "+deadlineEffect(row)}</small>
     {row.needsExecutionReview&&<small className="atlas-execution-issue">Есть сведения об исполнении. Уточните фактические даты, состояние и остаток проекта отдельно.</small>}
    </article>)}
    {rows.length===0&&<p className="minor">По выбранным условиям проектов нет.</p>}
    {rows.length>limit&&<div className="button-row">
     <button type="button" className="action-button" disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>Предыдущие зависимые проекты</button>
     <small>{currentPage*limit+1}–{Math.min(rows.length,(currentPage+1)*limit)} из {rows.length}</small>
     <button type="button" className="action-button" disabled={(currentPage+1)*limit>=rows.length} onClick={()=>setPage(currentPage+1)}>Следующие зависимые проекты</button>
    </div>}
   </>}
  </>}
 </section>;
}
