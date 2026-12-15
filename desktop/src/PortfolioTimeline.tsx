import React,{useMemo,useState} from "react";
import {portfolioTimelineModel,portfolioTimelinePage,shiftPortfolioTimelineDate} from "./portfolio-timeline.mjs";
import {projectedFinishLabel} from "../../src/portfolio-schedule.mjs";

type Filter="all"|"risk"|"unknown"|"shifted";
type Sort="finish"|"risk"|"name";
function Lane({value,label,variant,unknownLabel,deadline}:{value:any;label:string;variant:"plan"|"forecast";unknownLabel:string;deadline:any}){
 const known=value.start!==null;
 const detail=known?value.start+" → "+value.finish:unknownLabel;
 const visible=value.kind==="interval"||value.kind==="milestone";
 const annotation=value.kind==="before"?"До выбранного периода":value.kind==="after"?"После выбранного периода":!known?unknownLabel:"";
 return <div className="atlas-portfolio-timeline-lane">
  <small>{label}</small>
  <div className="atlas-portfolio-timeline-track" role="img" aria-label={label+": "+detail}>
   {visible&&<span aria-hidden="true" className={"atlas-portfolio-timeline-bar "+variant+(value.kind==="milestone"?" milestone":"")+(value.clippedStart?" clipped-start":"")+(value.clippedFinish?" clipped-finish":"")}
    style={{left:value.left+"%",width:value.kind==="milestone"?undefined:value.width+"%"}}/>}
   {annotation&&<span className="atlas-portfolio-timeline-missing">{annotation}</span>}
   {deadline.kind==="visible"&&<i aria-hidden="true" className="atlas-portfolio-timeline-deadline" style={{left:deadline.left+"%"}}/>}
  </div>
  <small className="atlas-portfolio-timeline-exact">{detail}{value.kind==="milestone"?" (веха)":""}</small>
 </div>;
}
function BlockingProjects({origins,onOpenProject}:{origins:{id:string;name:string;status:string}[];onOpenProject:(id:string)=>void}){
 if(!origins.length)return null;
 const limit=4;
 const link=(origin:{id:string;name:string;status:string})=><span key={origin.id}>
  <button type="button" className="text-link" aria-label={"Открыть блокирующий проект "+origin.name}
   onClick={()=>onOpenProject(origin.id)}>{origin.name}</button>
  {" ("+(origin.status==="cancelled"?"отменён":"приостановлен")+")"}
 </span>;
 return <div className="atlas-portfolio-timeline-title">
  <small>Блокирующие проекты:</small>{origins.slice(0,limit).map(link)}
  {origins.length>limit&&<details><summary>Ещё ({origins.length-limit})</summary>
   <div className="atlas-portfolio-timeline-title">{origins.slice(limit).map(link)}</div>
  </details>}
 </div>;
}
/** Existing project plans on a common scale; all records are reachable. */
export function PortfolioTimeline({schedule,onOpenProject}:{schedule:any;onOpenProject:(id:string)=>void}){
 const [query,setQuery]=useState(""),[filter,setFilter]=useState<Filter>("all"),[sort,setSort]=useState<Sort>("finish");
 const [period,setPeriod]=useState<number|null>(null),[start,setStart]=useState(""),[page,setPage]=useState(0);
 const model=useMemo(()=>portfolioTimelineModel(schedule,{query,filter,sort}),[schedule,query,filter,sort]);
 const limit=8,currentPage=Math.min(page,Math.max(0,Math.ceil(model.rows.length/limit)-1));
 const view=useMemo(()=>portfolioTimelinePage(model,{offset:currentPage*limit,limit,startDate:start||model.from,days:period}),[model,currentPage,start,period]);
 const move=(delta:number)=>{if(view.from&&period)setStart(shiftPortfolioTimelineDate(view.from,delta,period))};
 return <div className="atlas-portfolio-timeline" aria-label="Календарный график портфеля">
  <p className="minor">Сопоставление плана каждого проекта без межпроектных связей и расчётных сроков с учётом зависимостей. Это не контрольный план, факт выполнения или ресурсно выровненный график.</p>
  <div className="atlas-network-controls">
   <label>Найти проект<input type="search" value={query} aria-label="Найти проект в графике портфеля" onChange={e=>{setQuery(e.target.value);setPage(0);setStart("")}}/></label>
   <label>Показывать<select aria-label="Фильтр графика портфеля" value={filter} onChange={e=>{setFilter(e.target.value as Filter);setPage(0);setStart("")}}>
    <option value="all">Все проекты</option><option value="risk">Превышение контрольной даты</option><option value="unknown">Неизвестный финиш</option><option value="shifted">Сдвиг начала</option>
   </select></label>
   <label>Порядок<select aria-label="Порядок проектов в графике" value={sort} onChange={e=>{setSort(e.target.value as Sort);setPage(0)}}>
    <option value="finish">Расчётный финиш</option><option value="risk">Сначала превышение срока</option><option value="name">Название</option>
   </select></label>
   <label>Масштаб<select aria-label="Период графика портфеля" value={period??"all"} onChange={e=>{setPeriod(e.target.value==="all"?null:Number(e.target.value));setStart("")}}>
    <option value="all">Весь период</option><option value="30">30 дней</option><option value="90">90 дней</option><option value="180">180 дней</option>
   </select></label>
  </div>
  {period&&model.from&&<div className="button-row">
   <button type="button" className="action-button" onClick={()=>move(-period)}>Предыдущий период</button>
   <label>Начало <input type="date" aria-label="Начало периода графика портфеля" value={view.from??""}
    onChange={e=>{try{setStart(shiftPortfolioTimelineDate(e.target.value,0,period))}catch{}}}/></label>
   <button type="button" className="action-button" onClick={()=>move(period)}>Следующий период</button>
   <button type="button" className="action-button" onClick={()=>setStart("")}>К началу графика</button>
  </div>}
  <p className="minor" role="status">{"Проектов в графике: "+view.matching+" из "+view.total+"."}</p>
  {view.rows.length>0&&<>
   <div className="atlas-portfolio-timeline-legend">
    <span><i className="plan"/>Без межпроектных связей</span>
    <span><i className="forecast"/>С зависимостями</span>
    <span><i className="deadline"/>Контрольная дата</span>
   </div>
   {view.from&&view.until&&<div className="atlas-portfolio-timeline-axis"><span>{view.from}</span><span>{view.until}</span></div>}
   {view.rows.map(({source,plan,forecast,deadline})=><article className="atlas-portfolio-timeline-project" key={source.id}>
    <div className="atlas-portfolio-timeline-title"><button type="button" className="text-link" aria-label={"Открыть график проекта "+source.name}
     onClick={()=>onOpenProject(source.id)}>{source.name}</button>
     {source.deadlineSlipDays>0&&<strong className="atlas-dash-warn">+{source.deadlineSlipDays} дн. к сроку</strong>}
     {source.deadlineSlipDays===null&&deadline.date&&<small>Отклонение неизвестно</small>}
    </div>
    <Lane label="План" value={plan} variant="plan" unknownLabel="Даты плана неизвестны" deadline={deadline}/>
    <Lane label="Расчёт" value={forecast} variant="forecast" unknownLabel={projectedFinishLabel(source)} deadline={deadline}/>
    <div className="atlas-portfolio-timeline-title"><small>{"Контрольная дата: "+(deadline.date??"не задана")}</small>
     {source.shiftDays>0&&<small>{"Сдвиг начала: +"+source.shiftDays+" дн."}</small>}
    </div>
    <BlockingProjects origins={(source.unavailableOrigins??[]).filter((origin:any)=>origin.id!==source.id)} onOpenProject={onOpenProject}/>
    {source.needsReview&&source.notes?.length>0&&<small className="minor">{source.notes[0]}</small>}
   </article>)}
   {view.matching>limit&&<div className="button-row">
    <button type="button" className="action-button" disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>Предыдущие проекты графика</button>
    <small>{currentPage*limit+1}–{Math.min((currentPage+1)*limit,view.matching)} из {view.matching}</small>
    <button type="button" className="action-button" disabled={(currentPage+1)*limit>=view.matching} onClick={()=>setPage(currentPage+1)}>Следующие проекты графика</button>
   </div>}
  </>}
  {!view.matching&&<p className="minor">По выбранным условиям проекты не найдены. Измените фильтр или поиск.</p>}
 </div>;
}
