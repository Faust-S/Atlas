import React,{useLayoutEffect,useMemo,useState} from "react";
import {portfolioWorkday,filterPortfolioWorkday,localWorkdayDate} from "../../src/portfolio-workday.mjs";
import {AtlasWeeklyCommitments,type WeeklyProps} from "./AtlasWeeklyCommitments";

const labels:Record<string,string>={period:"Все работы периода",attention:"Требуют уточнения",progress:"В работе по записи",
 ready:"К началу по плану",waiting:"Ожидают условий",later:"Позже периода",recorded:"С введённым финишем",inactive:"В приостановленных и отменённых проектах"};
const mainCategories=["attention","progress","ready","waiting"];
export type WorkdayView={asOf:string;days:number;category:string;query:string;page:number;expanded:boolean};
export function AtlasWorkday({data,projection,onWork,onReview,initialView,onView,weekly}:{data:any;projection:any;onWork:(projectId:string,workId:string)=>void;onReview:(projectId:string,workId:string)=>void;initialView:WorkdayView|null;onView:(view:WorkdayView)=>void;weekly:Omit<WeeklyProps,'data'|'projection'|'onWork'|'onReview'>}){
 const [asOf,setAsOf]=useState(()=>initialView?.asOf??localWorkdayDate()),[days,setDays]=useState(initialView?.days??1),[category,setCategory]=useState(initialView?.category??"period"),[query,setQuery]=useState(initialView?.query??""),[page,setPage]=useState(initialView?.page??0),[expanded,setExpanded]=useState(initialView?.expanded??false);
 const calculated=useMemo(()=>{try{return {view:portfolioWorkday(data,{asOf,days,projection}),error:""}}catch(e){return {view:null,error:e instanceof Error?e.message:String(e)}}},[data,projection,asOf,days]);
 const view=calculated.view;
 const filtered=useMemo(()=>view?filterPortfolioWorkday(view,category,query):[],[view,category,query]);
 const limit=6,current=Math.min(page,Math.max(0,Math.ceil(filtered.length/limit)-1));
 useLayoutEffect(()=>{onView({asOf,days,category,query,page:current,expanded})},[asOf,days,category,query,current,expanded,onView]);
 const show=(value:string)=>{setCategory(value);setPage(0);setExpanded(true)};
 return <div className="atlas-workday" aria-label="Работы портфеля на выбранный период">
  <div className="atlas-workday-controls">
   <label>Дата обзора<input type="date" aria-label="Дата рабочего дня" value={asOf} onChange={e=>{setAsOf(e.target.value);setPage(0)}}/></label>
   <button type="button" className="atlas-dash-secondary" onClick={()=>{setAsOf(localWorkdayDate());setPage(0)}}>Сегодня</button>
   <div className="button-row" aria-label="Горизонт рабочего дня">
    <button type="button" className="atlas-dash-secondary" aria-pressed={days===1} onClick={()=>{setDays(1);setPage(0)}}>День</button>
    <button type="button" className="atlas-dash-secondary" aria-pressed={days===7} onClick={()=>{setDays(7);setPage(0)}}>7 дней</button>
   </div>
  </div>
  {calculated.error&&<p role="alert">{calculated.error}</p>}
  {view&&<>
   <small>{"Период: "+view.asOf+(view.days===7?" по "+view.until:"")+". Текущая редакция "+view.revision+"."}</small>
   <div className="atlas-workday-summary">
    {mainCategories.map(id=><button key={id} type="button" aria-label={labels[id]+": "+view.totals[id]} aria-pressed={expanded&&category===id} onClick={()=>show(id)}>
     <strong>{view.totals[id]}</strong><span>{labels[id]}</span>
    </button>)}
   </div>
   <small>Оценка по записанному плану и введённому факту. Дата обзора не восстанавливает прежний снимок и не подтверждает фактическую доступность людей, материалов или приёмку.</small>
   <button className="atlas-dash-secondary" type="button" aria-expanded={expanded} aria-label={expanded?"Скрыть работы периода":"Показать работы периода"} onClick={()=>{setExpanded(v=>!v);setCategory("period");setQuery("");setPage(0)}}>{expanded?"Скрыть работы периода":"Показать работы периода ("+view.periodCount+")"}</button>
   {expanded&&<>
    <div className="atlas-workday-controls">
     <label>Работы<select aria-label="Фильтр рабочего дня" value={category} onChange={e=>{setCategory(e.target.value);setPage(0)}}>{Object.entries(labels).map(([id,label])=><option key={id} value={id}>{label+" ("+(id==="period"?view.periodCount:view.totals[id])+")"}</option>)}</select></label>
     <label>Поиск<input type="search" aria-label="Поиск работы рабочего дня" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}} placeholder="Проект или работа"/></label>
    </div>
    <p role="status">{"Найдено работ: "+filtered.length+"."}</p>
    <div className="atlas-dash-rows">
     {filtered.slice(current*limit,(current+1)*limit).map(row=><div className="atlas-dash-row atlas-workday-row" key={JSON.stringify([row.projectId,row.workId])}>
      <div><small>{row.projectName+" · "+labels[row.category]}</small><strong>{row.title}</strong>
       <small>{"План: "+(row.startDate??"начало не определено")+" / "+(row.finishDate??"финиш не определён")+(row.dueDate?"; контроль "+row.dueDate:"")}</small>
       {row.actualStart||row.actualFinish?<small>{"Факт: начало "+(row.actualStart??"не введено")+"; финиш "+(row.actualFinish??"не введён")}</small>:null}
       {row.reasons.slice(0,2).map(reason=><small key={reason}>{reason}</small>)}
       {row.reasons.length>2&&<details><summary>Другие условия ({row.reasons.length-2})</summary>{row.reasons.slice(2).map(reason=><small key={reason}>{reason}</small>)}</details>}
      </div>
      <div className="button-row"><button className="atlas-dash-secondary" type="button" aria-label={"Работа "+row.title+" проекта "+row.projectName} onClick={()=>onWork(row.projectId,row.workId)}>Работа</button>
       <button className="atlas-dash-secondary" type="button" aria-label={"Уточнить исполнение "+row.title+" проекта "+row.projectName} onClick={()=>onReview(row.projectId,row.workId)}>Уточнить исполнение</button></div>
     </div>)}
     {!filtered.length&&<small>Нет работ по выбранным условиям.</small>}
    </div>
    {filtered.length>limit&&<div className="button-row"><button type="button" className="atlas-dash-secondary" disabled={!current} onClick={()=>setPage(current-1)}>Предыдущие работы дня</button><small>{current*limit+1}–{Math.min((current+1)*limit,filtered.length)} из {filtered.length}</small><button type="button" className="atlas-dash-secondary" disabled={(current+1)*limit>=filtered.length} onClick={()=>setPage(current+1)}>Следующие работы дня</button></div>}
   </>}
  </>}
  <AtlasWeeklyCommitments {...weekly} data={data} projection={projection} onWork={onWork} onReview={onReview}/>
 </div>;
}
