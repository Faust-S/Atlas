import React,{useLayoutEffect,useMemo,useRef,useState} from "react";
import {weeklyCommitmentView} from "../../src/weekly-commitments.mjs";
import {weekStartFor,validWeeklyInput} from "../../src/weekly-commitment-records.mjs";
import {localWorkdayDate} from "../../src/portfolio-workday.mjs";
import {AtlasWeeklyReview,WeeklyReviewSummary,WeeklyReviewHistory,weeklyStatusLabels,type WeeklyReviewRequest} from "./AtlasWeeklyReview";

export type WeeklyEntry={projectId:string;workId:string;agreedFinish:string;expectedResult:string};
export type WeeklyCaptureRequest={sourceRevision:number;weekStart:string;asOf:string;entries:WeeklyEntry[]};
export type WeeklyViewState={open:boolean;weekStart:string;mode:"records"|"candidates";query:string;page:number;focusKey?:string|null};
export type WeeklyProps={
 data:any;projection:any;canEdit:boolean;initialView:WeeklyViewState|null;
 onView:(view:WeeklyViewState)=>void;onPending:(pending:boolean)=>void;
 onCapture:(source:any,request:WeeklyCaptureRequest)=>boolean;
 onCaptureReview:(source:any,request:WeeklyReviewRequest)=>boolean;
 onPropose:(projectId:string,causeKey:string)=>void;onOpenChange:(projectId:string,changeId:string)=>void;
 onWork:(projectId:string,workId:string)=>void;onReview:(projectId:string,workId:string)=>void;
};
const statusLabels=weeklyStatusLabels;
const categories:Record<string,string>={attention:"Требует уточнения",progress:"В работе по записи",ready:"К началу по плану",
 waiting:"Ожидает условий",later:"За пределами текущего обзора"};
const PAGE=6;
const fold=(v:unknown)=>String(v??"").normalize("NFKC").toLocaleLowerCase("ru-RU");
function matches(row:any,query:string){
 const needle=fold(query.trim());
 return !needle||[row.projectName,row.title,row.workTitle,row.assignee,row.expectedResult,row.projectId,row.workId].some(v=>fold(v).includes(needle));
}
const dateAfter=(date:string,offset:number)=>new Date(Date.parse(date+"T00:00:00Z")+offset*86400000).toISOString().slice(0,10);
const title=(row:any)=>row.title??row.workTitle;
const label=(row:any)=>title(row)+" проекта "+row.projectName;
export function AtlasWeeklyCommitments({data,projection,canEdit,initialView,onView,onPending,onCapture,onCaptureReview,onPropose,onOpenChange,onWork,onReview}:WeeklyProps){
 const asOf=localWorkdayDate();
 const [open,setOpen]=useState(initialView?.open??false),[weekStart,setWeekStart]=useState(()=>initialView?.weekStart??weekStartFor(asOf));
 const [mode,setMode]=useState<"records"|"candidates">(initialView?.mode??"records"),[query,setQuery]=useState(initialView?.query??"");
 const [page,setPage]=useState(initialView?.page??0),[groupPage,setGroupPage]=useState(0),[selectedOnly,setSelectedOnly]=useState(false);
 const [draft,setDraft]=useState<Map<string,WeeklyEntry>>(()=>new Map()),prepared=useRef<{source:any;asOf:string}|null>(null);
 const [notice,setNotice]=useState("");
 const [focusKey,setFocusKey]=useState<string|null>(initialView?.focusKey??null);
 const [reviewDraft,setReviewDraft]=useState<{source:any;asOf:string;row:any}|null>(null);
 const reviewReturn=useRef<string|null>(null),weeklyRoot=useRef<HTMLElement|null>(null);
 const batchPending=draft.size>0,pending=batchPending||reviewDraft!==null;
 const stale=batchPending&&(prepared.current?.source!==data||prepared.current?.asOf!==asOf);
 const reviewStale=reviewDraft!==null&&(reviewDraft.source!==data||reviewDraft.asOf!==asOf);
 const calculated=useMemo(()=>{
  if(!open)return {view:null,error:""};
  try{return {view:weeklyCommitmentView(data,{weekStart,asOf,projection}),error:""}}
  catch(e){return {view:null,error:e instanceof Error?e.message:String(e)}}
 },[open,data,weekStart,asOf,projection]);
 const view:any=calculated.view;
 const rows:any[]=view?(mode==="records"?view.records:view.candidates).filter((row:any)=>matches(row,query)&&
  (!focusKey||row.key===focusKey)&&(mode!=="candidates"||!selectedOnly||draft.has(row.key))):[];
 const current=Math.min(page,Math.max(0,Math.ceil(rows.length/PAGE)-1));
 useLayoutEffect(()=>{onView({open,weekStart,mode,query,page:current,focusKey})},[open,weekStart,mode,query,current,focusKey,onView]);
 const groupRows:any[]=view?view.byAssignee:[];
 const groupIndex=Math.min(groupPage,Math.max(0,Math.ceil(groupRows.length/PAGE)-1));
 const changeWeek=(value:string)=>{
  if(pending)return;
  try{setWeekStart(weekStartFor(value));setPage(0);setGroupPage(0);setMode("records");setQuery("");setFocusKey(null);setNotice("")}catch{}
 };
 const chooseMode=(value:"records"|"candidates")=>{setMode(value);setQuery("");setFocusKey(null);setPage(0);setSelectedOnly(false);setNotice("")};
 const jumpTo=(week:string,key:string)=>{if(pending)return;changeWeek(week);setFocusKey(key)};
 const recordListRef=useRef<HTMLDivElement|null>(null);
 useLayoutEffect(()=>{if(focusKey&&mode==="records"){recordListRef.current?.scrollIntoView({block:"start",behavior:"auto"});recordListRef.current?.focus({preventScroll:true})}},[focusKey,weekStart,mode]);
 const startReview=(row:any)=>{if(pending||!canEdit||!row.canReview)return;setReviewDraft({source:data,asOf,row});onPending(true);setNotice("")};
 const cancelReview=()=>{reviewReturn.current=reviewDraft?.row.id??null;setReviewDraft(null);onPending(batchPending)};
 useLayoutEffect(()=>{
  if(reviewDraft||!reviewReturn.current)return;
  const id=reviewReturn.current;reviewReturn.current=null;
  const target=Array.from(weeklyRoot.current?.querySelectorAll<HTMLButtonElement>("[data-weekly-review-id]")??[])
   .find(button=>button.dataset.weeklyReviewId===id);
  if(target){target.scrollIntoView({block:"center",behavior:"auto"});target.focus({preventScroll:true})}
 },[reviewDraft]);
 const commitReview=(request:WeeklyReviewRequest)=>{
  if(!reviewDraft||!canEdit||reviewStale)return;
  if(onCaptureReview(reviewDraft.source,request)){
   cancelReview();setNotice(request.transferFinish?"Разбор и перенос зафиксированы в черновике. Для записи на диск сохраните портфель.":"Разбор зафиксирован в черновике. Для записи на диск сохраните портфель.");
  }
 };
 const changeDraft=(next:Map<string,WeeklyEntry>)=>{
  if(!draft.size&&next.size)prepared.current={source:data,asOf};
  if(!next.size)prepared.current=null;
  setDraft(next);onPending(next.size>0||reviewDraft!==null);
 };
 const toggle=(row:any)=>{
  const next=new Map(draft);
  if(next.has(row.key))next.delete(row.key);
  else if(next.size<100&&row.canCommit&&canEdit&&!stale)next.set(row.key,{projectId:row.projectId,workId:row.workId,
   agreedFinish:row.defaultFinish,expectedResult:""});
  changeDraft(next);setNotice("");
 };
 const edit=(key:string,patch:Partial<WeeklyEntry>)=>{
  const entry=draft.get(key);if(!entry)return;
  const next=new Map(draft);next.set(key,{...entry,...patch});setDraft(next);
 };
 const entries=[...draft.values()].map(row=>({...row,expectedResult:row.expectedResult.trim()}));
 const filled=view?entries.filter(row=>validWeeklyInput(row,weekStart,view.weekEnd,asOf)).length:0;
 const commit=()=>{
  if(!view||!canEdit||!batchPending||reviewDraft||stale||filled!==draft.size||!prepared.current)return;
  if(onCapture(prepared.current.source,{sourceRevision:prepared.current.source.revision,weekStart,asOf,entries})){
   changeDraft(new Map());chooseMode("records");setNotice("Зафиксировано обязательств в черновике: "+entries.length+". Для записи на диск сохраните портфель.");
  }
 };
 return <section ref={weeklyRoot} className="atlas-weekly" aria-label="Недельное управление исполнением">
  <button className="atlas-dash-secondary" type="button" aria-expanded={open} disabled={pending}
   onClick={()=>setOpen(v=>!v)}>{open?"Скрыть недельные обязательства":"Недельные обязательства"}</button>
  {open&&<>
   <div className="atlas-workday-controls">
    <label>Неделя с понедельника<input type="date" aria-label="Начало недели обязательств" value={weekStart} disabled={pending}
     onChange={e=>changeWeek(e.target.value)}/></label>
    <button className="atlas-dash-secondary" type="button" disabled={pending} onClick={()=>changeWeek(asOf)}>Текущая неделя</button>
    <button className="atlas-dash-secondary" type="button" disabled={pending} onClick={()=>changeWeek(dateAfter(weekStart,7))}>Следующая неделя</button>
    <button className="atlas-dash-secondary" type="button" disabled={pending} onClick={()=>changeWeek(dateAfter(weekStart,-7))}>Предыдущая неделя</button>
   </div>
   {calculated.error&&<p role="alert">{calculated.error}</p>}
   {calculated.error&&batchPending&&<button className="atlas-dash-secondary" type="button" onClick={()=>changeDraft(new Map())}>Отменить подготовку</button>}
   {calculated.error&&reviewDraft&&<button className="atlas-dash-secondary" type="button" onClick={cancelReview}>Отменить разбор обязательства</button>}
   {notice&&<p role="status">{notice}</p>}
   {view&&<>
    <small>{"Неделя: "+weekStart+" по "+view.weekEnd+". Оценка на "+asOf+" по текущей редакции."}</small>
    <div className="atlas-weekly-totals">
     <div><strong>{view.totals.total}</strong><span>Обязательства</span></div>
     {Object.entries(statusLabels).map(([id,name])=><div key={id}><strong>{view.totals[id]}</strong><span>{name}</span></div>)}
    </div>
    <small>Внесённый финиш не равен приёмке результата. Сводка не восстанавливает прошлое состояние портфеля.</small>
    <WeeklyReviewSummary summary={view.reviewSummary} recurring={view.recurringCauses} corrective={view.correctiveSummary}/>
    <div className="atlas-workday-controls">
     <button className="atlas-dash-secondary" type="button" aria-pressed={mode==="records"} disabled={pending} onClick={()=>chooseMode("records")}>Принятые обязательства</button>
     <button className="atlas-dash-secondary" type="button" aria-pressed={mode==="candidates"} disabled={!view.canCapture||reviewDraft!==null}
      onClick={()=>{if(mode!=="candidates")chooseMode("candidates")}}>Подготовить обязательства</button>
     <label>Поиск<input type="search" aria-label="Поиск недельных обязательств" value={query} disabled={reviewDraft!==null} onChange={e=>{setQuery(e.target.value);setFocusKey(null);setPage(0)}} placeholder="Проект, работа или ответственный"/></label>
    </div>
    {!view.canCapture&&<small>Неделя завершилась. Новые обязательства задним числом не принимаются.</small>}
    {focusKey&&<button className="atlas-dash-secondary" type="button" disabled={pending} onClick={()=>{setFocusKey(null);setPage(0)}}>Все записи недели</button>}
    {reviewDraft&&<AtlasWeeklyReview key={reviewDraft.row.id} data={data} projection={projection} row={reviewDraft.row} asOf={reviewDraft.asOf}
     sourceRevision={reviewDraft.source.revision} stale={reviewStale} canEdit={canEdit} onConfirm={commitReview} onCancel={cancelReview}/>}
    {mode==="records"&&groupRows.length>0&&<details className="atlas-weekly-groups">
     <summary>Исполнение по ответственным ({groupRows.length})</summary>
     {groupRows.slice(groupIndex*PAGE,(groupIndex+1)*PAGE).map(g=><div key={g.assignee}>
      <strong>{g.assignee}</strong><small>{"Финиш в срок: "+g.recorded_on_time+" из "+g.total+". С опозданием: "+g.recorded_late+
       "; срок прошёл: "+g.overdue+"; сверка или отсутствуют: "+(g.review+g.missing)+"."}</small>
     </div>)}
     {groupRows.length>PAGE&&<div className="button-row"><button className="atlas-dash-secondary" disabled={!groupIndex} type="button" onClick={()=>setGroupPage(groupIndex-1)}>Предыдущие ответственные</button>
      <button className="atlas-dash-secondary" disabled={(groupIndex+1)*PAGE>=groupRows.length} type="button" onClick={()=>setGroupPage(groupIndex+1)}>Следующие ответственные</button></div>}
    </details>}
    {mode==="candidates"&&<>
     <small>Выберите работы, для которых согласован ожидаемый результат, и укажите срок. Изменения не меняют календарный план и не подтверждают доступность ресурсов или согласие другого человека.</small>
     <label className="atlas-weekly-check"><input type="checkbox" checked={selectedOnly} onChange={e=>{setSelectedOnly(e.target.checked);setPage(0);if(e.target.checked)setQuery("")}}/>Только выбранные</label>
     <p role="status">{"Выбрано обязательств: "+draft.size+". Заполнено: "+filled+"."}</p>
     {batchPending&&<div className="button-row"><button className="atlas-dash-secondary" type="button" onClick={()=>{changeDraft(new Map());setSelectedOnly(false);setNotice("Подготовка отменена. Портфель не изменён.")}}>Отменить подготовку</button>
      <button className="atlas-dash-primary" type="button" disabled={!canEdit||stale||filled!==draft.size}
       onClick={commit}>{"Зафиксировать обязательства ("+draft.size+")"}</button></div>}
     {stale&&<p role="alert">Портфель или дата оценки изменились. Отмените подготовку и выберите работы заново.</p>}
    </>}
    <p role="status">{"Найдено недельных записей: "+rows.length+"."}</p>
    <div ref={recordListRef} tabIndex={-1} className="atlas-dash-rows">
     {rows.slice(current*PAGE,(current+1)*PAGE).map(row=>{
      const entry=draft.get(row.key),isRecord=mode==="records";
      return <div key={row.key} className="atlas-dash-row atlas-weekly-row">
       <div>
        <small>{row.projectName+" · "+(row.assignee||"Ответственный не указан")}</small>
        <strong>{title(row)}</strong>
        {isRecord?<>
         <small>{statusLabels[row.status]+". Срок: "+row.agreedFinish+"; финиш: "+(row.actualFinish??"не введён")+(row.lateDays?" ("+row.lateDays+" дн.)":"")}</small>
         <small>{"Ожидаемый результат: "+row.expectedResult}</small>
         <small>{"Зафиксировано: "+row.confirmedOn+" · редакция "+row.sourceRevision}</small>
         <small>{"План при фиксации: "+(row.plannedStart??"нет даты")+" / "+(row.plannedFinish??"нет даты")}</small>
         <WeeklyReviewHistory key={row.id} row={row} pending={pending} canEdit={canEdit} onJump={jumpTo}
          onPropose={onPropose} onOpenChange={onOpenChange} onWork={onWork}/>
         {row.canReview&&<button className="atlas-dash-secondary" type="button" disabled={pending||!canEdit} aria-label={"Разобрать обязательство "+label(row)} data-weekly-review-id={row.id} onClick={()=>startReview(row)}>{row.latestReview?"Дополнить разбор":"Разобрать обязательство"}</button>}
        </>:<>
         <small>{(categories[row.category]??row.category)+". План: "+(row.startDate??"нет даты")+" / "+(row.finishDate??"нет даты")}</small>
         <button className="atlas-dash-secondary" type="button" aria-pressed={Boolean(entry)} aria-label={(entry?"Исключить ":"Включить ")+label(row)+" в обязательства"}
          disabled={!canEdit||(!entry&&(!row.canCommit||draft.size>=100||stale))} onClick={()=>toggle(row)}>{entry?"Исключить":"Включить"}</button>
         {entry&&<div className="atlas-workday-controls atlas-weekly-fields">
          <label>Согласованный срок<input type="date" aria-label={"Срок обязательства "+label(row)}
           min={asOf>weekStart?asOf:weekStart} max={view.weekEnd} value={entry.agreedFinish} disabled={!canEdit||stale}
           onChange={e=>edit(row.key,{agreedFinish:e.target.value})}/></label>
          <label>Ожидаемый результат<input type="text" aria-label={"Ожидаемый результат "+label(row)} value={entry.expectedResult}
           maxLength={500} disabled={!canEdit||stale} onChange={e=>edit(row.key,{expectedResult:e.target.value})}/></label>
          {row.finishDate&&entry.agreedFinish&&row.finishDate>entry.agreedFinish&&<small>Расчётный финиш позже согласованного срока.</small>}
         </div>}
        </>}
        {row.reasons.slice(0,2).map((reason:string)=><small key={reason}>{reason}</small>)}
        {row.reasons.length>2&&<details><summary>Другие условия ({row.reasons.length-2})</summary>{row.reasons.slice(2).map((reason:string)=><small key={reason}>{reason}</small>)}</details>}
       </div>
       {(!isRecord||row.workExists)&&<div className="button-row">
        <button className="atlas-dash-secondary" type="button" disabled={pending} aria-label={"Работа недели "+label(row)} onClick={()=>onWork(row.projectId,row.workId)}>Работа</button>
        <button className="atlas-dash-secondary" type="button" disabled={pending} aria-label={"Уточнить исполнение недели "+label(row)} onClick={()=>onReview(row.projectId,row.workId)}>Уточнить исполнение</button>
       </div>}
      </div>
     })}
     {!rows.length&&<small>{mode==="records"?"Нет принятых обязательств по выбранным условиям.":"Нет работ по выбранным условиям."}</small>}
    </div>
    {rows.length>PAGE&&<div className="button-row"><button className="atlas-dash-secondary" type="button" disabled={!current||reviewDraft!==null} onClick={()=>setPage(current-1)}>Предыдущие записи недели</button>
     <small>{current*PAGE+1}–{Math.min((current+1)*PAGE,rows.length)} из {rows.length}</small>
     <button className="atlas-dash-secondary" type="button" disabled={(current+1)*PAGE>=rows.length||reviewDraft!==null} onClick={()=>setPage(current+1)}>Следующие записи недели</button></div>}
   </>}
  </>}
 </section>;
}
