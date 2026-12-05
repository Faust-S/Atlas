import React,{useLayoutEffect,useMemo,useRef,useState} from "react";
import {WEEKLY_CAUSES,validWeeklyReviewDetails} from "../../src/weekly-review-records.mjs";
import {weekStartFor,validWeeklyAssessmentDate} from "../../src/weekly-commitment-records.mjs";
import {previewWeeklyTransfer} from "../../src/weekly-review.mjs";

export type WeeklyReviewRequest={sourceRevision:number;projectId:string;commitmentId:string;asOf:string;
 details:{cause:string;explanation:string;action:string};transferFinish:string|null};
export const weeklyStatusLabels:Record<string,string>={pending:"Срок не прошёл",recorded_on_time:"Финиш в срок",
 recorded_late:"Финиш с опозданием",overdue:"Срок прошёл",review:"Требуется сверка",missing:"Работа отсутствует"};
const causeLabel=(id:string)=>(WEEKLY_CAUSES as Record<string,string>)[id]??id;
const after=(value:string,offset:number)=>new Date(Date.parse(value+"T00:00:00Z")+offset*86400000).toISOString().slice(0,10);
const PAGE=4;
const changeLabels:Record<string,string>={proposed:"Предложено",approved:"Утверждено",in_progress:"В работе",
 implemented:"Реализовано (заявлено)",deferred:"Отложено",rejected:"Отклонено"};
const workLabels:Record<string,string>={todo:"Запланирована",in_progress:"В работе",blocked:"Заблокирована",done:"Выполнена (заявлено)"};
type ResponseRoutes={onPropose:(projectId:string,causeKey:string)=>void;onOpenChange:(projectId:string,changeId:string)=>void;
 onWork:(projectId:string,workId:string)=>void};
function WeeklyCorrectiveResponse({response,row,pending,canEdit,onPropose,onOpenChange,onWork}:ResponseRoutes&{
 response:any;row:any;pending:boolean;canEdit:boolean
}){
 const [page,setPage]=useState(0);
 if(!response)return null;
 const change=response.proposal;
 if(!change&&!response.canPropose)return <small>Действие уточнено более поздним разбором.</small>;
 const jobs:any[]=change?.works??[],current=Math.min(page,Math.max(0,Math.ceil(jobs.length/PAGE)-1));
 return <div className="atlas-weekly-corrective">
  {change?<><small>{"Связанное изменение: "+change.title+" · "+(changeLabels[change.status]??change.status)}</small>
   {change.amendments>0&&<small>{"Корректировок плана: "+change.amendments+(change.planApplied?". План применён.":". Пока не применены.")}</small>}
   <button className="atlas-dash-secondary" type="button" disabled={pending} onClick={()=>onOpenChange(row.projectId,change.id)}>Открыть связанное изменение</button>
   {jobs.length>0&&<details className="atlas-weekly-groups">
    <summary>{"Связанные работы ("+jobs.length+")"}</summary>
    {jobs.slice(current*PAGE,(current+1)*PAGE).map(w=><div key={w.id}><strong>{w.title}</strong>
     <small>{(workLabels[w.state]??w.state)+" · финиш: "+(w.actualFinish??"не введён")}</small>
     <button className="atlas-dash-secondary" type="button" disabled={pending} aria-label={"Открыть корректирующую работу "+w.title+" проекта "+row.projectName}
      onClick={()=>onWork(row.projectId,w.id)}>К работе</button>
    </div>)}
    {jobs.length>PAGE&&<div className="button-row"><button className="atlas-dash-secondary" type="button" disabled={!current} onClick={()=>setPage(current-1)}>Предыдущие связанные работы</button>
     <button className="atlas-dash-secondary" type="button" disabled={(current+1)*PAGE>=jobs.length} onClick={()=>setPage(current+1)}>Следующие связанные работы</button></div>}
   </details>}
  </>:<><small>Записанное действие ещё не оформлено как предложение изменения.</small>
   <button className="atlas-dash-secondary" type="button" disabled={pending||!canEdit}
    aria-label={"Подготовить предложение по разбору "+row.workTitle+" проекта "+row.projectName}
    onClick={()=>onPropose(row.projectId,response.causeKey)}>Подготовить предложение по действию</button></>}
 </div>;
}

export function WeeklyReviewSummary({summary,recurring,corrective}:{summary:any;recurring:any;corrective:any}){
 return <details className="atlas-weekly-groups atlas-weekly-review-summary">
  <summary>{"Разбор обязательств: "+summary.withCause+" с записанной причиной из "+summary.deviations+" требующих разбора"}</summary>
  <small>{"Без записи: "+summary.withoutReview+"; причина пока не установлена: "+summary.unknown+
   "; препятствия до срока: "+summary.riskNotes+"; согласованные переносы: "+summary.transferred+"."}</small>
  <small>{"Действия без предложения: "+corrective.needsProposal+"; предложено: "+corrective.proposed+"; утверждено: "+corrective.approved+"; в работе: "+corrective.in_progress+"."}</small>
  <small>{"Реализовано (заявлено): "+corrective.implemented+"; отложено: "+corrective.deferred+"; отклонено: "+corrective.rejected+"; связанных работ: "+corrective.linkedWorks+"."}</small>
  {summary.byCause.map((row:any)=><div key={row.cause}><strong>{causeLabel(row.cause)}</strong><small>{"Обязательств с отклонением или необходимостью сверки: "+row.count}</small></div>)}
  <h4>Повторяющиеся причины за четыре недели</h4>
  <small>{"Выбранная и три предшествующие недели. Разобрано обязательств: "+recurring.reviewed+
   "; причина пока не установлена: "+recurring.unknown+". Последняя запись по каждому обязательству, не число происшествий."}</small>
  {recurring.byCause.map((row:any)=><div key={row.cause}><strong>{causeLabel(row.cause)}</strong>
   <small>{row.count+" обязательств; недель: "+row.weeks+"; проектов: "+row.projects+"."}</small></div>)}
  {!recurring.byCause.length&&<small>Нет записанных категорий причин за этот период.</small>}
 </details>;
}
export function WeeklyReviewHistory({row,pending,canEdit,onJump,onPropose,onOpenChange,onWork}:ResponseRoutes&{row:any;pending:boolean;canEdit:boolean;onJump:(week:string,key:string)=>void}){
 const [page,setPage]=useState(0);
 const history:any[]=row.history??[],latest=row.latestReview;
 const responses=new Map<string,any>((row.correctiveResponses??[]).map((r:any)=>[r.reviewId,r]));
 const responseFor=(reviewId:string)=> <WeeklyCorrectiveResponse response={responses.get(reviewId)} row={row} pending={pending} canEdit={canEdit}
  onPropose={onPropose} onOpenChange={onOpenChange} onWork={onWork}/>;
 const current=Math.min(page,Math.max(0,Math.ceil(history.length/PAGE)-1));
 return <div className="atlas-weekly-history">
  {latest&&<><small>{"Последняя записанная причина: "+causeLabel(latest.cause)}</small>
   <small>{"Пояснение: "+latest.explanation}</small><small>{"Действие: "+latest.action}</small>
   {responseFor(latest.id)}
   <details className="atlas-weekly-groups"><summary>{"История разборов ("+history.length+")"}</summary>
    {history.slice(Math.max(0,history.length-(current+1)*PAGE),history.length-current*PAGE).reverse().map(r=><div key={r.id}>
     <strong>{r.assessedOn+" · "+weeklyStatusLabels[r.observedStatus]+" · "+causeLabel(r.cause)}</strong>
     <small>{"Пояснение: "+r.explanation}</small><small>{"Действие: "+r.action}</small>
     <small>{"Финиш при разборе: "+(r.observedFinish??"не введён")+"; редакция "+r.sourceRevision}</small>
     {r.id!==latest.id&&responseFor(r.id)}
    </div>)}
    {history.length>PAGE&&<div className="button-row">
     <button className="atlas-dash-secondary" type="button" disabled={!current} onClick={()=>setPage(current-1)}>Более новые разборы</button>
     <button className="atlas-dash-secondary" type="button" disabled={(current+1)*PAGE>=history.length} onClick={()=>setPage(current+1)}>Более ранние разборы</button>
    </div>}
   </details>
  </>}
  {row.followup&&<div className="button-row"><small>{"Согласован новый срок: "+row.followup.agreedFinish+". Исходное обязательство сохранено."}</small>
   <button className="atlas-dash-secondary" type="button" disabled={pending} onClick={()=>onJump(row.followup.weekStart,row.key)}>К новому обязательству</button></div>}
  {row.carriedFrom&&<div className="button-row"><small>{"Перенесено с обязательства на "+row.carriedFrom.agreedFinish+"."}</small>
   <button className="atlas-dash-secondary" type="button" disabled={pending} onClick={()=>onJump(row.carriedFrom.weekStart,row.key)}>К исходному обязательству</button></div>}
 </div>;
}
export function AtlasWeeklyReview({data,projection,row,asOf,sourceRevision,stale,canEdit,onConfirm,onCancel}:{
 data:any;projection:any;row:any;asOf:string;sourceRevision:number;stale:boolean;canEdit:boolean;
 onConfirm:(request:WeeklyReviewRequest)=>void;onCancel:()=>void
}){
 const [cause,setCause]=useState(""),[explanation,setExplanation]=useState(""),[action,setAction]=useState("");
 const formRef=useRef<HTMLElement|null>(null),causeRef=useRef<HTMLSelectElement|null>(null);
 useLayoutEffect(()=>{formRef.current?.scrollIntoView({block:"start",behavior:"auto"});causeRef.current?.focus({preventScroll:true})},[]);
 const [transfer,setTransfer]=useState(false);
 const [finish,setFinish]=useState(()=>{
  const next=after(row.weekStart,7),current=weekStartFor(asOf);
  return after(current>next?current:next,6);
 });
 const disabled=!canEdit||stale;
 const details={cause,explanation:explanation.trim(),action:action.trim()};
 const valid=validWeeklyReviewDetails(details);
 const preview=useMemo(()=>{
  if(!transfer||stale)return {value:null,error:""};
  if(!validWeeklyAssessmentDate(finish))return {value:null,error:"Укажите действительный новый срок."};
  try{return {value:previewWeeklyTransfer(data,{projectId:row.projectId,commitmentId:row.id,asOf,agreedFinish:finish,projection}),error:""}}
  catch(e){return {value:null,error:e instanceof Error?e.message:String(e)}}
 },[data,projection,row,asOf,transfer,finish,stale]);
 const confirm=()=>{
  if(disabled||!valid||transfer&&!preview.value)return;
  onConfirm({projectId:row.projectId,commitmentId:row.id,sourceRevision,asOf,details,transferFinish:transfer?finish:null});
 };
 return <section ref={formRef} className="atlas-weekly-review-form" aria-label="Разбор выбранного обязательства">
  <h3>Разбор обязательства</h3>
  <strong>{row.workTitle+" · "+row.projectName}</strong>
  <small>{"Первоначальный срок: "+row.agreedFinish+"; "+weeklyStatusLabels[row.status]+". Ожидаемый результат: "+row.expectedResult}</small>
  <small>Запишите установленную причину или отметьте, что она ещё не установлена. Прежние записи не изменятся.</small>
  <div className="atlas-weekly-review-fields">
   <label>Категория причины<select ref={causeRef} aria-label="Категория причины обязательства" value={cause} disabled={disabled} onChange={e=>setCause(e.target.value)}>
    <option value="">Выберите причину</option>{Object.entries(WEEKLY_CAUSES).map(([id,name])=><option key={id} value={id}>{name}</option>)}
   </select></label>
   <label>Пояснение<input type="text" aria-label="Пояснение причины обязательства" maxLength={1000} value={explanation} disabled={disabled} onChange={e=>setExplanation(e.target.value)}/></label>
   <label>Дальнейшее действие<input type="text" aria-label="Дальнейшее действие по обязательству" maxLength={1000} value={action} disabled={disabled} onChange={e=>setAction(e.target.value)}/></label>
  </div>
  {row.canTransfer&&<label className="atlas-weekly-check"><input type="checkbox" aria-label="Согласовать перенос обязательства" checked={transfer} disabled={disabled} onChange={e=>setTransfer(e.target.checked)}/>Согласовать перенос на более позднюю неделю</label>}
  {transfer&&<div className="atlas-weekly-review-fields">
   <label>Новый срок<input type="date" aria-label="Новый срок обязательства" min={asOf>after(row.weekStart,7)?asOf:after(row.weekStart,7)} value={finish} disabled={disabled} onChange={e=>setFinish(e.target.value)}/></label>
   {preview.error&&<p role="alert">{preview.error}</p>}
   {preview.value&&<div className="atlas-weekly-transfer-preview">
    <strong>План нового обязательства</strong>
    <small>{"Неделя: "+preview.value.weekStart+"; срок: "+finish}</small>
    <small>{"Ответственный: "+preview.value.candidate.assignee}</small>
    <small>{"Расчётный план: "+(preview.value.candidate.startDate??"нет даты")+" / "+(preview.value.candidate.finishDate??"нет даты")}</small>
    {preview.value.candidate.finishDate&&preview.value.candidate.finishDate>finish&&<small>Расчётный финиш позже нового согласуемого срока.</small>}
    {preview.value.candidate.reasons.map(reason=><small key={reason}>{reason}</small>)}
    <small>Будет создано новое обязательство по той же работе и ожидаемому результату. Прежнее обязательство и факт не изменятся.</small>
   </div>}
  </div>}
  {stale&&<p role="alert">Портфель или дата изменились. Отмените форму и повторите разбор.</p>}
  <div className="button-row">
   <button className="atlas-dash-secondary" type="button" onClick={onCancel}>Отменить разбор обязательства</button>
   <button className="atlas-dash-primary" type="button" disabled={disabled||!valid||transfer&&!preview.value} onClick={confirm}>{transfer?"Зафиксировать разбор и перенос":"Зафиксировать разбор обязательства"}</button>
  </div>
 </section>;
}
