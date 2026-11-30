import React,{useMemo,useState} from "react";
import {scenarioTimeline} from "./scenario-timeline.mjs";

function Lane({lane,label,variant,critical}:{lane:any;label:string;variant:"current"|"candidate";critical:boolean}){
 const known=lane.kind==="interval"||lane.kind==="milestone";
 const text=lane.kind==="absent"?"Работа отсутствует":!known?"Даты не определены":
  lane.startDate+(lane.kind==="milestone"?" (веха)":" → "+lane.finishDate);
 return <div className="atlas-scenario-lane">
  <small>{label}</small>
  <div className="atlas-scenario-track" role="img" aria-label={label+": "+text+(critical?", критическая работа":"")}>
   {known&&<span aria-hidden="true" className={"atlas-scenario-bar "+variant+(critical?" critical":"")+(lane.kind==="milestone"?" milestone":"")}
    style={{left:lane.left+"%",width:lane.kind==="milestone"?undefined:lane.width+"%"}}/>}
   {!known&&<span className="atlas-scenario-unknown">{text}</span>}
  </div>
  <small>{known?text:""}{critical&&" · критическая"}</small>
 </div>
}
/** Show only existing changed rows; no separately calculated schedule. */
export function ScenarioTimeline({result,initialOpen=false,mode="plan"}:{result:any;initialOpen?:boolean;mode?:"plan"|"execution"}){
 const [open,setOpen]=useState(initialOpen),[page,setPage]=useState(0),limit=6;
 const rows:any[]=result?.workRows??[];
 const currentPage=Math.min(page,Math.max(0,Math.ceil(rows.length/limit)-1));
 const view=useMemo(()=>open?scenarioTimeline(rows,{offset:currentPage*limit,limit}):null,[open,rows,currentPage]);
 if(!rows.length)return null;
 return <section className="atlas-scenario-timeline" aria-label={mode==="execution"?"Сравнение графиков остатка исполнения":"Сравнение графиков текущего плана и варианта"}>
  <button type="button" className="action-button" aria-expanded={open}
   onClick={()=>setOpen(v=>!v)}>{open?"Скрыть сравнение графиков":"Сравнить графики до и после"} ({rows.length})</button>
  {view&&<>
   <p className="minor">График показывает календарные интервалы изменённых работ, а не ежедневную занятость ресурсов.
    {mode==="execution"?"На странице единая шкала исходного остатка и остатка при условии заявки.":"На странице единая шкала для текущего плана и варианта."}</p>
   {view.from&&<div className="atlas-scenario-axis"><small>{view.from}</small><small>{view.until}</small></div>}
   {view.rows.map(row=><div className="atlas-scenario-work" key={JSON.stringify([row.projectId,row.workId])}>
    <strong>{row.projectName+": "+row.title}</strong>
    <Lane lane={row.before} label={mode==="execution"?"Остаток":"Текущий"} variant="current" critical={row.beforeCritical}/>
    <Lane lane={row.after} label={mode==="execution"?"Условие":"Вариант"} variant="candidate" critical={row.afterCritical}/>
    {row.beforeResource!==row.afterResource&&<small>{"Ресурс: "+(row.beforeResource??"не назначен")+" → "+(row.afterResource??"не назначен")}</small>}
   </div>)}
   {rows.length>limit&&<div className="button-row">
    <button type="button" className="action-button" disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>Предыдущие работы графика</button>
    <small>{currentPage*limit+1}–{Math.min((currentPage+1)*limit,rows.length)} из {rows.length}</small>
    <button type="button" className="action-button" disabled={(currentPage+1)*limit>=rows.length} onClick={()=>setPage(currentPage+1)}>Следующие работы графика</button>
   </div>}
  </>}
 </section>
}
