import React,{useEffect,useMemo,useState} from "react";
import {planFactTimeline} from "./scenario-timeline.mjs";
const delta=(n:number|null)=>n===null?"Не определён":(n>0?"+":"")+n+" дн.";
export function Lane({value,label,variant,critical=false,marker=null,missingLabel}:{value:any;label:string;variant:"reference"|"forecast"|"actual";critical?:boolean;marker?:number|null;missingLabel?:string}){
 const partial=value.kind==="start-only"||value.kind==="finish-only";
 const point=partial||value.kind==="milestone";
 const visible=value.kind==="interval"||point;
 const description=value.kind==="absent"?"Работа отсутствует":value.kind==="unknown"?(missingLabel??"Дата не указана"):
  value.kind==="start-only"?"Начало: "+value.startDate+"; завершение не указано":
  value.kind==="finish-only"?"Начало не указано; завершение: "+value.finishDate:
  value.kind==="milestone"?value.startDate+" (одна дата)":value.startDate+" → "+value.finishDate;
 return <div className="atlas-scenario-lane atlas-plan-fact-lane">
  <small>{label}</small>
  <div className="atlas-scenario-track" role="img" aria-label={label+": "+description+(critical?", критическая работа":"")}>
   {visible&&<span aria-hidden="true" className={"atlas-scenario-bar "+variant+(point?" milestone":"")+(partial?" partial":"")+(critical?" critical":"")}
    style={{left:value.left+"%",width:point?undefined:value.width+"%"}}/>}
   {!visible&&<span className="atlas-scenario-unknown">{description}</span>}
   {marker!==null&&<span className="atlas-execution-assessment" aria-hidden="true" style={{left:marker+"%"}}/>}
  </div>
  <small>{description}{critical&&" · критическая"}</small>
 </div>
}
export function PlanFactTimeline({rows,onOpenWork,onFocusSearch}:{rows:any[];onOpenWork:(id:string)=>void;onFocusSearch:()=>void}){
 const [open,setOpen]=useState(false),[page,setPage]=useState(0),limit=6;
 useEffect(()=>{setPage(0)},[rows]);
 const currentPage=Math.min(page,Math.max(0,Math.ceil(rows.length/limit)-1));
 const view=useMemo(()=>open?planFactTimeline(rows,{offset:currentPage*limit,limit}):null,[open,rows,currentPage]);
 return <section className="atlas-scenario-timeline atlas-plan-fact-timeline" aria-label="График контрольного плана, прогноза и факта">
  <div className="button-row">
   <button type="button" className="action-button" aria-expanded={open}
    onClick={()=>setOpen(v=>!v)}>{open?"Скрыть график план / факт":"График план / факт"} ({rows.length})</button>
   {open&&<button type="button" className="action-button" onClick={onFocusSearch}>К поиску работ</button>}
  </div>
  {view&&<>
   <p className="minor">Фактические даты введены пользователем. Одна известная дата показана точкой; отсутствующая дата не вычисляется. Срок исполнения и приёмка не выводятся из статуса работы или получения Result.</p>
   {view.from&&<div className="atlas-scenario-axis"><small>{view.from}</small><small>{view.until}</small></div>}
   {view.rows.map(({row,reference,forecast,actual})=><article className="atlas-scenario-work" key={row.id}>
    <div className="atlas-portfolio-timeline-title"><strong>{row.title}</strong>
     {!row.removed&&<button type="button" className="text-link" aria-label={"Открыть работу план-факт "+row.title} onClick={()=>onOpenWork(row.id)}>Открыть работу</button>}
    </div>
    <Lane value={reference} label="Контрольный" variant="reference" critical={row.baselineCritical===true}/>
    <Lane value={forecast} label="Расчёт" variant="forecast" critical={row.currentCritical===true}/>
    <Lane value={actual} label="Введённый факт" variant="actual"/>
    <small>{"Сдвиг расчёта: "+delta(row.shiftDays)+"; сдвиг введённого финиша: "+delta(row.actualShiftDays)}</small>
    {row.reasons.length>0&&<small>{row.reasons.join("; ")}</small>}
   </article>)}
   {!rows.length&&<p className="minor">Нет работ по выбранным условиям.</p>}
   {rows.length>limit&&<div className="button-row">
    <button type="button" className="action-button" disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>Предыдущие работы план-факт</button>
    <small>{currentPage*limit+1}–{Math.min((currentPage+1)*limit,rows.length)} из {rows.length}</small>
    <button type="button" className="action-button" disabled={(currentPage+1)*limit>=rows.length} onClick={()=>setPage(currentPage+1)}>Следующие работы план-факт</button>
   </div>}
  </>}
 </section>
}
