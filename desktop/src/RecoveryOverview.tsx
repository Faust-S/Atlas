import React from "react";
import {deadlineRecoveryOverview} from "./recovery-overview.mjs";

const assessmentLabels:Record<string,string>={CONFLICTS:"Есть ресурсные ограничения",INCOMPLETE:"Сведения о ресурсах неполны",
 NO_KNOWN_CONFLICTS:"Известных конфликтов не обнаружено"};
const count=(value:number|null)=>value===null?"?":String(value);
export function RecoveryOverview({comparison,onSelect}:{comparison:any;onSelect:(id:string)=>void}){
 const {rows,first,last}=deadlineRecoveryOverview(comparison);
 return <section className="atlas-execution-matrix" aria-label="Сопоставление вариантов восстановления срока">
  <h3>Сопоставление вариантов восстановления срока</h3>
  <p className="minor">Один контрольный срок. Сравните финиш, отставание и конфликты работ проекта до выбора заявки.</p>
  {first&&last&&first!==last&&<div className="atlas-execution-matrix-axis"><small>{first}</small><small>{last}</small></div>}
  <div className="atlas-execution-matrix-rows">
   {rows.map(row=><div className={"atlas-execution-matrix-row"+(row.id==="combined"?" joint":"")} key={row.id??"baseline"}>
    <div className="atlas-execution-matrix-name"><strong>{row.label}</strong>
     {row.id===null?<small>{row.title}</small>:<button type="button" className="text-link atlas-recovery-overview-link" aria-label={"К подробностям варианта "+(row.id==="combined"?row.title:row.label+". "+row.title)} onClick={()=>onSelect(row.id!)}>{row.title}</button>}
    </div>
    {row.valid?<div className="atlas-execution-matrix-outcome">
     <div className="atlas-execution-finish"><strong>{row.finish??"Финиш не определён"}</strong>
      <span className={row.slip!==null&&row.slip>0?"atlas-execution-issue":"minor"}>{row.slip===null?"Отставание не определено":row.slip>0?"Отставание "+row.slip+" дн.":"Без превышения срока"}</span></div>
     {row.marker!==null&&<div className="atlas-execution-finish-track" aria-hidden="true"><span className="atlas-execution-finish-marker" style={{left:row.marker+"%"}}/></div>}
     {row.id!==null&&<small>{"Работ проекта в конфликтах: "+count(row.conflictBefore)+" → "+count(row.conflictAfter)}</small>}
     {row.assessment&&<small className={row.assessment==="NO_KNOWN_CONFLICTS"?"minor":"atlas-execution-issue"}>{assessmentLabels[row.assessment]}</small>}
     {row.tradeoff&&<small className="atlas-execution-issue">Есть компромисс. Проверьте последствия.</small>}
    </div>:<span className="atlas-execution-issue">{row.reason??"Вариант недоступен"}</span>}
   </div>)}
  </div>
 </section>;
}
