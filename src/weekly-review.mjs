import {validate} from "./core.mjs";
import {captureWeeklyCommitments,weeklyCommitmentView} from "./weekly-commitments.mjs";
import {assessWeeklyCommitment,validWeeklyAssessmentDate,validWeeklyConfirmation,weekStartFor,weeklyWorkKey} from "./weekly-commitment-records.mjs";
import {validWeeklyReviewDetails,weeklyReviewIndex,weeklyReviewStatus} from "./weekly-review-records.mjs";
import {recordedExecutionIssues} from "./execution-forecast.mjs";

function context(snapshot,projectId,commitmentId,asOf){
 validate(snapshot);
 if(!validWeeklyAssessmentDate(asOf))throw Error("Укажите действительную дату разбора");
 const project=snapshot.projects.find(p=>p.id===projectId);
 const original=project?.weeklyCommitments?.find(r=>r.id===commitmentId);
 if(!original||asOf<original.confirmedOn)throw Error("Обязательство не найдено на дату разбора");
 const work=project.items.find(w=>w.id===original.workId);
 const fact=recordedExecutionIssues(project,asOf).get(original.workId);
 const observed=assessWeeklyCommitment(original,work,fact,asOf);
 const reviews=weeklyReviewIndex(project);
 const latest=reviews.latest.get(original.id);
 const canReview=weeklyReviewStatus(observed.status)&&(!latest||latest.assessedOn<=asOf);
 const canTransfer=canReview&&!reviews.outgoing.has(original.id)&&Boolean(work)&&
  work.state!=="done"&&!work.actualFinishDate&&["planned","active"].includes(project.status);
 return {project,original,work,observed,canReview,canTransfer};
}
function followup(snapshot,c,asOf,agreedFinish,projection){
 if(!c.canTransfer)throw Error("Перенос недоступен: работа завершена, отсутствует, проект остановлен или обязательство уже перенесено");
 if(!validWeeklyAssessmentDate(agreedFinish)||agreedFinish<asOf)throw Error("Укажите новый срок не раньше даты согласования");
 const weekStart=weekStartFor(agreedFinish);
 if(weekStart<=c.original.weekStart)throw Error("Выберите более позднюю неделю; исходный срок сохраняется");
 const view=weeklyCommitmentView(snapshot,{weekStart,asOf,projection});
 const row=view.candidates.find(r=>r.key===weeklyWorkKey(c.project.id,c.original.workId));
 if(!row?.canCommit)throw Error("На выбранной неделе работа недоступна для нового обязательства или уже принята");
 return {weekStart,row,entry:{projectId:c.project.id,workId:c.original.workId,agreedFinish,expectedResult:c.original.expectedResult}};
}
/** Read-only preview of a successor using the existing weekly candidate rules.
 * @param {any} snapshot @param {{projectId:string,commitmentId:string,asOf:string,agreedFinish:string,projection?:any}} options
 */
export function previewWeeklyTransfer(snapshot,{projectId,commitmentId,asOf,agreedFinish,projection=null}){
 const c=context(snapshot,projectId,commitmentId,asOf);
 const next=followup(snapshot,c,asOf,agreedFinish,projection);
 return {sourceRevision:snapshot.revision,original:c.original,weekStart:next.weekStart,candidate:next.row,
  entry:next.entry};
}
/** Append one explicitly recorded reason and optionally a new linked obligation.
 * The original commitment, Work, plan and fact are not changed.
 * @param {any} snapshot @param {{sourceRevision:number,projectId:string,commitmentId:string,asOf:string,details:{cause:string,explanation:string,action:string},transferFinish?:string|null,projection?:any,recordedAt?:string}} options
 */
export function captureWeeklyReview(snapshot,{sourceRevision,projectId,commitmentId,asOf,details,transferFinish=null,projection=null,recordedAt=new Date().toISOString()}){
 if(snapshot.revision!==sourceRevision)throw Error("Портфель изменился. Повторите разбор обязательства.");
 if(!validWeeklyConfirmation(asOf,recordedAt)||!validWeeklyReviewDetails(details))
  throw Error("Укажите причину, пояснение и дальнейшее действие");
 const c=context(snapshot,projectId,commitmentId,asOf);
 if(!c.canReview)throw Error("Для выбранного состояния разбор недоступен");
 let state,successor=null;
 if(transferFinish!==null){
  const next=followup(snapshot,c,asOf,transferFinish,projection);
  const captured=captureWeeklyCommitments(snapshot,{sourceRevision,weekStart:next.weekStart,asOf,
   entries:[next.entry],projection,recordedAt});
  state=captured.state;successor=captured.records[0].record;
 }else{
  state=structuredClone(snapshot);state.revision++;
 }
 const review={id:crypto.randomUUID(),commitmentId,sourceRevision,assessedOn:asOf,recordedAt,
  observedStatus:c.observed.status,observedFinish:c.observed.actualFinish,
  ...details,followupCommitmentId:successor?.id??null};
 const project=state.projects.find(p=>p.id===projectId);
 (project.weeklyCommitmentReviews??=[]).push(review);
 validate(state);
 return {state,review,successor};
}
