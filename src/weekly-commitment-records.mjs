// Historical project-owned commitments, distinct from plan, fact and Result.
const DAY=86400000;
export const MAX_WEEKLY_COMMITMENTS=10000;
export const MAX_PORTFOLIO_WEEKLY_COMMITMENTS=100000;
const date=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
 Number.isFinite(Date.parse(v+"T00:00:00Z"))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
const day=v=>Date.parse(v+"T00:00:00Z")/DAY;
const at=n=>new Date(n*DAY).toISOString().slice(0,10);
const text=(v,n)=>typeof v==="string"&&v.length>0&&v.length<=n&&v===v.trim();
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&
 Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const nullableDate=v=>v===null||date(v);
export const weeklyWorkKey=(projectId,workId)=>JSON.stringify([projectId,workId]);
const recordKey=r=>JSON.stringify([r.weekStart,r.workId]);
export const weeklyStatuses=["pending","recorded_on_time","recorded_late","overdue","review","missing"];
export function weekStartFor(value){
 if(!date(value))throw Error("Укажите действительную дату недели");
 const d=new Date(value+"T00:00:00Z");
 const start=at(day(value)-(d.getUTCDay()+6)%7);
 if(!date(start))throw Error("Неделя выходит за допустимый календарь");
 return start;
}
export function weekBounds(weekStart){
 if(weekStartFor(weekStart)!==weekStart)throw Error("Начало недели должно приходиться на понедельник");
 const weekEnd=at(day(weekStart)+6);
 if(!date(weekEnd))throw Error("Неделя выходит за допустимый календарь");
 return {weekStart,weekEnd};
}
export function validWeeklyAssessmentDate(value){return date(value)}
export function validWeeklyConfirmation(asOf,recordedAt){
 return date(asOf)&&typeof recordedAt==="string"&&Number.isFinite(Date.parse(recordedAt))&&
  new Date(recordedAt).toISOString()===recordedAt&&Math.abs(day(asOf)-day(recordedAt.slice(0,10)))<=1;
}
export function validWeeklyInput(entry,weekStart,weekEnd,asOf){
 return exact(entry,["projectId","workId","agreedFinish","expectedResult"])&&
  text(entry.projectId,160)&&text(entry.workId,160)&&text(entry.expectedResult,500)&&
  date(entry.agreedFinish)&&entry.agreedFinish>=weekStart&&entry.agreedFinish>=asOf&&entry.agreedFinish<=weekEnd;
}
export function validateWeeklyCommitments(project,revision){
 const rows=project.weeklyCommitments;
 if(rows===undefined)return 0;
 if(!Array.isArray(rows)||rows.length>MAX_WEEKLY_COMMITMENTS)throw Error("Недопустимая история недельных обязательств");
 const ids=new Set(),keys=new Set();
 for(const r of rows){
  if(!exact(r,["id","weekStart","confirmedOn","recordedAt","sourceRevision","workId","workTitle","assignee",
   "expectedResult","agreedFinish","plannedStart","plannedFinish","resourceId","planningCategory"])||
   !text(r.id,160)||ids.has(r.id)||!text(r.workId,160)||!text(r.workTitle,500)||!text(r.assignee,160)||
   !text(r.expectedResult,500)||!Number.isSafeInteger(r.sourceRevision)||r.sourceRevision<0||r.sourceRevision>=revision||
   !validWeeklyConfirmation(r.confirmedOn,r.recordedAt)||!nullableDate(r.plannedStart)||!nullableDate(r.plannedFinish)||
   r.plannedStart&&r.plannedFinish&&r.plannedStart>r.plannedFinish||
   !(r.resourceId===null||text(r.resourceId,160))||
   !["attention","progress","ready","waiting","later"].includes(r.planningCategory))
   throw Error("Некорректная запись недельного обязательства");
  const {weekEnd}=weekBounds(r.weekStart);
  if(!date(r.agreedFinish)||r.agreedFinish<r.weekStart||r.agreedFinish<r.confirmedOn||r.agreedFinish>weekEnd||
   keys.has(recordKey(r)))throw Error("Повторное обязательство или недействительный срок недели");
  ids.add(r.id);keys.add(recordKey(r));
 }
 return rows.length;
}
// Current recorded fact, not a reconstructed historical snapshot or Result acceptance.
export function assessWeeklyCommitment(record,work,fact,asOf){
 if(!date(asOf))throw Error("Укажите действительную дату оценки");
 const result=(status,reasons=[],actualFinish=null,lateDays=null)=>({status,reasons,actualFinish,lateDays});
 if(record.confirmedOn>asOf)return result("review",["Обязательство зафиксировано позже даты оценки"]);
 if(!work)return result("missing",["Работа отсутствует в текущей редакции; обязательство сохранено"]);
 const finish=work.actualFinishDate||null;
 const issues=[...(fact?.issues??[]),...(fact?.relations??[])];
 if(finish&&work.state!=="done")issues.push("Финиш внесён без согласованного состояния");
 if(work.state==="done"&&!finish)issues.push("Завершение заявлено без даты финиша");
 if(work.state==="in_progress"&&!work.actualStartDate)issues.push("Не введено фактическое начало");
 if(work.state==="todo"&&work.actualStartDate)issues.push("Начало внесено без согласованного состояния");
 if(finish&&(!date(finish)||finish>asOf||finish<record.confirmedOn))issues.push("Уточните дату финиша относительно обязательства и оценки");
 if(issues.length)return result("review",[...new Set(issues)],finish);
 if(finish){
  const late=day(finish)-day(record.agreedFinish);
  return result(late<=0?"recorded_on_time":"recorded_late",
   ["Введён фактический финиш; приёмка результата не установлена"],finish,Math.max(0,late));
 }
 if(asOf>record.agreedFinish)return result("overdue",["Срок прошёл; фактический финиш не введён"],null,day(asOf)-day(record.agreedFinish));
 return result("pending",["Срок ещё не прошёл; фактический финиш не введён"]);
}
