import React from "react";
import {ResourceLoadHeatmap} from "./ResourceLoadHeatmap";

export const executionResourceIssue=(row:any)=>!!row&&row.remainingDays>0&&
 (!row.resourceId||row.overloadDays>0||row.unavailableDays>0);
export function executionResourceLabel(row:any){
 if(!row)return "";
 if(row.remainingDays===0)return "Нулевой остаток: ресурсная занятость не требуется.";
 if(!row.resourceId)return "Остаток без привязки к плановому ресурсу.";
 const name=row.resourceLabel??"Плановый ресурс";
 return name+" · "+row.allocationPct+"%. "+(row.overloadDays||row.unavailableDays?
  "Дней перегрузки: "+row.overloadDays+"; вне доступности: "+row.unavailableDays+".":"В известных интервалах превышений нет.");
}
export function ExecutionResourceCoverage({value,onOpenResource,onOpenWork,onFilterIssues}:{
 value:any;onOpenResource:(id:string)=>void;onOpenWork:(projectId:string,workId:string)=>void;onFilterIssues:()=>void}){
 const totals=value.totals,bg=value.background;
 const status=value.coverage==="CONFLICTS"?"Выявлены ресурсные ограничения остатка":
  value.coverage==="INCOMPLETE"?"Сведения о ресурсах остатка неполны":"В известных интервалах остатка превышений нет";
 return <section className="atlas-execution-capacity" aria-label="Ресурсная обеспеченность остатка">
  <h3>Ресурсная обеспеченность остатка</h3>
  {!value.available?<p className="atlas-schedule-warning">{value.reason}</p>:<>
   <strong role="status">{status}</strong>
   <div className="metric-grid">
    <div><small>Работ с конфликтами остатка</small><strong>{totals.conflictedWork}</strong></div>
    <div><small>Работ без ресурса</small><strong>{totals.positiveUnlinked}</strong></div>
    <div><small>Дней перегрузки ресурсов</small><strong>{totals.overloadDays}</strong></div>
    <div><small>Дней вне доступности</small><strong>{totals.unavailableDays}</strong></div>
   </div>
   <p className="minor">{"Другие проекты: будущих обязательств с известными интервалами "+bg.known+"; без будущих дат "+bg.unknown+"; требуют сверки "+bg.needsReview+"."}</p>
   <p className="minor">{value.warning}</p>
   {(totals.conflictedWork>0||totals.positiveUnlinked>0)&&<div className="button-row"><button type="button" className="action-button" onClick={onFilterIssues}>Показать работы с ресурсными ограничениями</button></div>}
   <ResourceLoadHeatmap resources={value.view} mode="execution" minimumDate={value.asOf}
    onOpenConflict={id=>onOpenResource(id)} onOpenWork={onOpenWork}/>
   {value.view.people.length>0&&<p className="minor">Переход к плановым ресурсам закрывает временный прогноз. Обычный инструмент сравнивает действующий план; он не выдаёт условный конфликт за сохранённый. Подготовленную заявку можно затем проверить в сравнении вариантов исполнения.</p>}
  </>}
 </section>;
}
