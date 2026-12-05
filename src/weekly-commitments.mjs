import {validate} from "./core.mjs";
import {portfolioWorkday} from "./portfolio-workday.mjs";
import {recordedExecutionIssues} from "./execution-forecast.mjs";
import {weekBounds,weeklyWorkKey,weeklyStatuses,validWeeklyAssessmentDate,validWeeklyConfirmation,
 validWeeklyInput,assessWeeklyCommitment} from "./weekly-commitment-records.mjs";
import {weeklyReviewIndex,weeklyReviewStatus,weeklyReviewSummary,recurringWeeklyCauses} from "./weekly-review-records.mjs";
import {weeklyResponseIndex,weeklyResponseSummary} from "./weekly-response.mjs";

const counts=()=>({total:0,...Object.fromEntries(weeklyStatuses.map(s=>[s,0]))});
const addCount=(totals,status)=>{totals.total++;totals[status]++};
/** @param {any} snapshot @param {{weekStart:string,asOf:string,projection?:any}} options */
export function weeklyCommitmentView(snapshot,{weekStart,asOf,projection=null}){
 validate(snapshot);
 const {weekEnd}=weekBounds(weekStart);
 if(!validWeeklyAssessmentDate(asOf))throw Error("Укажите действительную дату оценки");
 const canCapture=asOf<=weekEnd;
 const projects=new Map(snapshot.projects.map(p=>[p.id,{project:p,works:new Map(p.items.map(w=>[w.id,w]))}]));
 const records=[],committed=new Set(),totals=counts(),groups=new Map();
 for(const {project,works} of projects.values()){
  const saved=(project.weeklyCommitments??[]).filter(r=>r.weekStart===weekStart);
  if(!saved.length)continue;
  const facts=recordedExecutionIssues(project,asOf);
  const index=weeklyReviewIndex(project,asOf),allReviews=weeklyReviewIndex(project),responses=weeklyResponseIndex(project);
  const byCommitment=new Map((project.weeklyCommitments??[]).map(r=>[r.id,r]));
  for(const record of saved){
   const work=works.get(record.workId),key=weeklyWorkKey(project.id,record.workId);
   committed.add(key);
   const outcome=assessWeeklyCommitment(record,work,facts.get(record.workId),asOf);
   const assigneeChanged=Boolean(work&&(work.assignee??"").trim()!==record.assignee);
   const titleChanged=Boolean(work&&work.title.trim()!==record.workTitle);
   if(assigneeChanged)outcome.reasons.push("Ответственный в текущей редакции изменён; обязательство сохранено за прежней записью");
   if(titleChanged)outcome.reasons.push("Название работы изменено после фиксации");
   if(["paused","cancelled"].includes(project.status))outcome.reasons.push("Проект приостановлен или отменён; обязательство не исключено из итога");
   const history=index.byCommitment.get(record.id)??[],latestReview=index.latest.get(record.id)??null;
   const outgoing=index.outgoing.get(record.id),incoming=index.incoming.get(record.id);
   const followup=outgoing?byCommitment.get(outgoing.followupCommitmentId):null;
   const carriedFrom=incoming?byCommitment.get(incoming.commitmentId):null;
   const canReview=record.confirmedOn<=asOf&&weeklyReviewStatus(outcome.status)&&
    (!allReviews.latest.has(record.id)||allReviews.latest.get(record.id).assessedOn<=asOf);
   const canTransfer=canReview&&!allReviews.outgoing.has(record.id)&&Boolean(work)&&work.state!=="done"&&!work.actualFinishDate&&
    ["planned","active"].includes(project.status);
   records.push({...record,...outcome,projectId:project.id,projectName:project.name,key,
    workExists:Boolean(work),assigneeChanged,titleChanged,currentAssignee:work?.assignee??null,
    history,latestReview,followup,carriedFrom,canReview,canTransfer,
    correctiveResponses:history.map(r=>responses.byReview.get(r.id)).filter(Boolean)});
   addCount(totals,outcome.status);
   if(!groups.has(record.assignee))groups.set(record.assignee,counts());
   addCount(groups.get(record.assignee),outcome.status);
  }
 }
 records.sort((a,b)=>a.agreedFinish.localeCompare(b.agreedFinish)||a.projectName.localeCompare(b.projectName,"ru")||a.workTitle.localeCompare(b.workTitle,"ru")||a.key.localeCompare(b.key));
 const byAssignee=[...groups].map(([assignee,value])=>({assignee,...value})).sort((a,b)=>a.assignee.localeCompare(b.assignee,"ru"));
 const candidates=[];
 if(canCapture){
  const view=portfolioWorkday(snapshot,{asOf,days:7,projection});
  for(const row of view.rows){
   const {project,works}=projects.get(row.projectId),work=works.get(row.workId),key=weeklyWorkKey(row.projectId,row.workId);
   if(committed.has(key)||!["active","planned"].includes(project.status)||work.state==="done"||work.actualFinishDate||
     row.startDate&&row.startDate>weekEnd&&!(row.dueDate&&row.dueDate<=weekEnd))continue;
   const assignee=typeof work.assignee==="string"?work.assignee.trim():"";
   const defaultFinish=row.dueDate&&row.dueDate>=weekStart&&row.dueDate>=asOf&&row.dueDate<=weekEnd?row.dueDate:weekEnd;
   const reasons=[...row.reasons];
   if(row.finishDate&&row.finishDate>weekEnd)reasons.push("Расчётный финиш выходит за пределы недели");
   if(!assignee)reasons.push("Укажите ответственного в существующей работе");
   const canCommit=Boolean(assignee&&assignee.length<=160&&work.title.trim().length<=500&&work.id.length<=160&&project.id.length<=160&&
    (!work.resourceId||work.resourceId.length<=160));
   candidates.push({...row,key,assignee,resourceId:work.resourceId??null,defaultFinish,canCommit,reasons:[...new Set(reasons)]});
  }
 }
 return {sourceRevision:snapshot.revision,weekStart,weekEnd,asOf,canCapture,candidates,records,totals,byAssignee,
  reviewSummary:weeklyReviewSummary(records),recurringCauses:recurringWeeklyCauses(snapshot,weekStart,asOf),
  correctiveSummary:weeklyResponseSummary(records)};
}
/** Confirm explicit rows in one existing Atlas draft, without changing the plan or fact.
 * @param {any} snapshot
 * @param {{sourceRevision:number,weekStart:string,asOf:string,entries:{projectId:string,workId:string,agreedFinish:string,expectedResult:string}[],projection?:any,recordedAt?:string}} options
 */
export function captureWeeklyCommitments(snapshot,{sourceRevision,weekStart,asOf,entries,projection=null,recordedAt=new Date().toISOString()}){
 if(snapshot.revision!==sourceRevision)throw Error("Портфель изменился. Подготовьте обязательства заново.");
 if(!validWeeklyConfirmation(asOf,recordedAt)||!Array.isArray(entries)||entries.length<1||entries.length>100)
  throw Error("Укажите от 1 до 100 обязательств на действительную дату фиксации");
 const view=weeklyCommitmentView(snapshot,{weekStart,asOf,projection});
 if(!view.canCapture)throw Error("Нельзя принимать новые обязательства за завершившуюся неделю");
 const candidates=new Map(view.candidates.map(row=>[row.key,row])),seen=new Set(),records=[];
 for(const entry of entries){
  if(!validWeeklyInput(entry,weekStart,view.weekEnd,asOf))
   throw Error("Укажите ожидаемый результат и срок обязательства в пределах недели не раньше даты фиксации");
  const key=weeklyWorkKey(entry.projectId,entry.workId),row=candidates.get(key);
  if(seen.has(key)||!row?.canCommit)throw Error("Работа повторяется, уже принята, недоступна или не имеет ответственного");
  seen.add(key);
  const record={id:crypto.randomUUID(),weekStart,confirmedOn:asOf,recordedAt,sourceRevision,workId:row.workId,
   workTitle:row.title.trim(),assignee:row.assignee,expectedResult:entry.expectedResult,agreedFinish:entry.agreedFinish,
   plannedStart:row.startDate??null,plannedFinish:row.finishDate??null,resourceId:row.resourceId,planningCategory:row.category};
  records.push({projectId:row.projectId,record});
 }
 const state=structuredClone(snapshot),byId=new Map(state.projects.map(p=>[p.id,p]));
 for(const {projectId,record} of records)(byId.get(projectId).weeklyCommitments??=[]).push(record);
 state.revision++;
 validate(state);
 return {state,count:records.length,records};
}
