import React,{useMemo,useState} from "react";
import {resourceLoadWindow,resourceLoadDayWorks,resourceConflictPeriods} from "../../src/portfolio-resources.mjs";

const pageSize=8,DAY=86400000;
const kindLabels:Record<string,string>={empty:"Нет известной загрузки",outside:"Вне периода доступности",
 load:"Есть плановая нагрузка",full:"Мощность занята полностью",overload:"Перегрузка",unavailable:"Работы вне доступности"};
const mark:Record<string,string>={empty:"",outside:"—",load:"",full:"=",overload:"!",unavailable:"×"};
function shift(value:string,days:number){
 const d=new Date(Date.parse(value+"T00:00:00Z")+days*DAY);
 return Number.isFinite(d.valueOf())&&d.getUTCFullYear()>=0&&d.getUTCFullYear()<=9999?d.toISOString().slice(0,10):null;
}
function startFor(groups:any[],days:number){
 // Prefer the first real conflict. Otherwise open the earliest recorded
 // occupied date. No dates are fabricated for undated works.
 const conflict=groups.find(g=>g.overloadDays||g.unavailableDays);
 const period=conflict?resourceConflictPeriods(conflict).period:null;
 let earliest:string|null=period?.startDate??null;
 if(!earliest)for(const group of groups)for(const w of group.work){
  if(w.startDate&&(!earliest||w.startDate<earliest))earliest=w.startDate;
 }
 const value=earliest??new Date().toISOString().slice(0,10);
 const latest=shift("9999-12-31",1-days)!;
 return value>latest?latest:value;
}
const title=(group:any,cell:any)=>group.label+", "+cell.date+": нагрузка "+cell.loadPct+
 "%, мощность "+cell.capacityPct+"%. "+kindLabels[cell.kind]+".";

export function ResourceLoadHeatmap({resources,disabled=false,onOpenConflict,onOpenWork,mode="plan",minimumDate}:{
 resources:any;disabled?:boolean;mode?:"plan"|"execution";minimumDate?:string;
 onOpenConflict:(resourceId:string,focus:{projectId:string;workId:string}|null)=>void;
 onOpenWork:(projectId:string,workId:string)=>void;
}){
 const [open,setOpen]=useState(false),[start,setStart]=useState(""),[days,setDays]=useState(7);
 const [query,setQuery]=useState(""),[page,setPage]=useState(0),[workLimit,setWorkLimit]=useState(8);
 const [selection,setSelection]=useState<{id:string;date:string}|null>(null);
 const groups:any[]=resources.people??[];
 const matching=useMemo(()=>open?groups.filter(g=>g.label.toLocaleLowerCase("ru-RU").includes(query.trim().toLocaleLowerCase("ru-RU"))):[],[open,groups,query]);
 const currentPage=Math.min(page,Math.max(0,Math.ceil(matching.length/pageSize)-1));
 const effectiveDays=minimumDate?Math.min(days,Math.max(1,(Date.parse("9999-12-31T00:00:00Z")-Date.parse(minimumDate+"T00:00:00Z"))/DAY+1)):days;
 const startDate=useMemo(()=>{
  if(!open)return "";
  const value=start||startFor(groups,effectiveDays),latest=shift("9999-12-31",1-effectiveDays)!;
  return minimumDate&&value<minimumDate?minimumDate:value>latest?latest:value;
 },[open,start,groups,effectiveDays,minimumDate]);
 const data=useMemo(()=>{
  if(!open||!startDate)return {rows:[],error:""};
  try{return {rows:matching.slice(currentPage*pageSize,(currentPage+1)*pageSize)
   .map(g=>({group:g,view:resourceLoadWindow(g,{startDate,days:effectiveDays})})),error:""}}
  catch(e){return {rows:[],error:e instanceof Error?e.message:String(e)}}
 },[open,matching,currentPage,startDate,effectiveDays]);
 const chosenRow=selection?data.rows.find(r=>r.group.id===selection.id):null;
 const chosenCell=chosenRow?.view.cells.find((c:any)=>c.date===selection?.date);
 const works=useMemo(()=>chosenRow&&chosenCell?resourceLoadDayWorks(chosenRow.group,chosenCell.date):[],
  [chosenRow,chosenCell]);
 const clear=()=>{setSelection(null);setWorkLimit(8)};
 const move=(n:number)=>{const v=shift(startDate,n);if(v){setStart(minimumDate&&v<minimumDate?minimumDate:v);clear()}};
 const changeDays=(n:number)=>{
  setDays(n);if(!minimumDate&&startDate&&!shift(startDate,n-1))setStart(shift("9999-12-31",1-n)!);clear()
 };
 if(!groups.length)return null;
 return <section className="atlas-resource-heatmap" aria-label={mode==="execution"?"Карта остаточной загрузки ресурсов":"Карта загрузки ресурсов"}>
  <div className="section-heading"><div><h3>{mode==="execution"?"Карта остаточной загрузки":"Карта загрузки ресурсов"}</h3>
   <p>{mode==="execution"?"Остаток этого проекта и условные будущие интервалы других проектов. Выберите день, чтобы увидеть состав нагрузки.":"Выберите дату и ресурс, чтобы увидеть работы, включённые в выбранный плановый интервал."}</p></div>
   <button type="button" className="action-button" aria-expanded={open}
    onClick={()=>{setOpen(v=>!v);clear()}}>{mode==="execution"?(open?"Скрыть карту остаточной загрузки":"Показать карту остаточной загрузки"):(open?"Скрыть карту загрузки":"Показать карту загрузки")}</button>
  </div>
  {open&&<>
   <div className="atlas-heatmap-controls">
    <label>Начало периода<input type="date" aria-label="Начало карты загрузки" value={startDate}
     min={minimumDate} max={shift("9999-12-31",1-effectiveDays)??undefined} onChange={e=>{setStart(e.target.value);clear()}}/></label>
    <label>Период<select aria-label="Период карты загрузки" value={days} onChange={e=>changeDays(Number(e.target.value))}>
     <option value={7}>7 дней</option><option value={14}>14 дней</option><option value={28}>28 дней</option>
    </select></label>
    <div className="button-row"><button type="button" className="action-button" aria-label="Предыдущий период загрузки" disabled={!shift(startDate,-effectiveDays)||!!minimumDate&&startDate<=minimumDate} onClick={()=>move(-effectiveDays)}>←</button>
     <button type="button" className="action-button" aria-label="Следующий период загрузки" disabled={!shift(startDate,2*effectiveDays-1)} onClick={()=>move(effectiveDays)}>→</button></div>
    <label>Ресурс<input type="search" aria-label="Найти ресурс на карте" placeholder="Найти ресурс" value={query}
     onChange={e=>{setQuery(e.target.value);setPage(0);clear()}}/></label>
   </div>
   {data.error?<p role="alert">{data.error}</p>:data.rows.length?<div className="atlas-heatmap-scroll" role="region" tabIndex={0} aria-label="Таблица плановой загрузки">
    <table aria-label="Карта плановой загрузки ресурсов"><thead><tr><th scope="col">Ресурс / мощность</th>
     {data.rows[0].view.cells.map((c:any)=><th key={c.date} scope="col" title={c.date}>{c.date.slice(8,10)}.{c.date.slice(5,7)}</th>)}
    </tr></thead><tbody>
    {data.rows.map(({group,view})=><tr key={group.id}><th scope="row"><span>{group.label}</span>
     <small>{view.capacityPct}%{view.undatedWork?" · без дат: "+view.undatedWork:""}</small></th>
     {view.cells.map((c:any)=><td key={c.date}><button type="button" className={"atlas-heat-cell "+c.kind}
      title={title(group,c)} aria-label={title(group,c)} aria-pressed={selection?.id===group.id&&selection?.date===c.date}
      onClick={()=>{setSelection({id:group.id,date:c.date});setWorkLimit(8)}}>
      <span>{c.loadPct}%</span>{mark[c.kind]&&<b aria-hidden="true">{mark[c.kind]}</b>}
     </button></td>)}</tr>)}
    </tbody></table>
   </div>:<p className="minor">Ресурсы по запросу не найдены.</p>}
   <div className="atlas-heatmap-legend"><span>! Перегрузка</span><span>× Работы вне доступности</span><span>= Полная мощность</span><span>— Вне периода доступности</span></div>
   <p className="minor">{mode==="execution"?"Карта не включает прошедшие интервалы. Неизвестные будущие обязательства отмечены отдельно; пустая ячейка не подтверждает доступность.":"Значения показывают только известные плановые интервалы, не фактическую доступность сотрудников. Работы без дат не включены."}</p>
   {matching.length>pageSize&&<div className="button-row">
    <button type="button" className="action-button" disabled={currentPage===0} onClick={()=>{setPage(currentPage-1);clear()}}>Предыдущие ресурсы</button>
    <span className="minor">{currentPage*pageSize+1}–{Math.min((currentPage+1)*pageSize,matching.length)} из {matching.length}</span>
    <button type="button" className="action-button" disabled={(currentPage+1)*pageSize>=matching.length} onClick={()=>{setPage(currentPage+1);clear()}}>Следующие ресурсы</button>
   </div>}
   {chosenRow&&chosenCell&&<div className="atlas-heatmap-detail" aria-live="polite">
    <h4>{chosenRow.group.label+" · "+chosenCell.date}</h4>
    <p role="status">{kindLabels[chosenCell.kind]+": "+chosenCell.loadPct+"% из "+chosenCell.capacityPct+"%; работ: "+works.length+"."}</p>
    {works.length?works.slice(0,workLimit).map(w=><div key={JSON.stringify([w.projectId,w.workId])} className="attention-row">
     <div><strong>{w.title}</strong><small>{w.projectName+" · "+w.allocationPct+"%"}</small>
      {mode==="execution"&&<small>{w.basis==="residual"?"Остаток текущего проекта":"Условный план другого проекта"+(w.needsReview?" · требует уточнения":"")}</small>}</div>
     <div className="button-row"><button type="button" className="action-button" disabled={disabled}
      onClick={()=>onOpenWork(w.projectId,w.workId)}>Открыть работу</button>
     {(chosenCell.kind==="overload"||chosenCell.kind==="unavailable")&&<button type="button" className="action-button primary" disabled={disabled}
      aria-label={(mode==="execution"?"Открыть плановый ресурс для работы: ":"Устранить конфликт с карты: ")+w.projectName+": "+w.title}
      onClick={()=>onOpenConflict(chosenRow.group.id,{projectId:w.projectId,workId:w.workId})}>{mode==="execution"?"К плановым ресурсам":"Устранить конфликт"}</button>}</div>
    </div>):<p className="minor">В этот день нет известных занятых интервалов.</p>}
    {works.length>workLimit&&<button type="button" className="action-button" onClick={()=>setWorkLimit(n=>n+8)}>Показать ещё работы ({works.length-workLimit})</button>}
   </div>}
  </>}
 </section>
}
