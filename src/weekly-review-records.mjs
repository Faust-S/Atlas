import {validWeeklyAssessmentDate,validWeeklyConfirmation} from "./weekly-commitment-records.mjs";

export const MAX_WEEKLY_REVIEWS=20000;
export const MAX_PORTFOLIO_WEEKLY_REVIEWS=200000;
export const WEEKLY_CAUSES=Object.freeze({
 dependency:"Предшествующие работы и согласования",resource:"Люди и оборудование",
 supply:"Материалы и поставки",technical:"Технология и качество",scope:"Изменение требований или объёма",
 estimate:"Ошибка оценки длительности",external:"Внешние обстоятельства",
 fact:"Недостаточные или противоречивые сведения",other:"Другая причина",unknown:"Причина пока не установлена"
});
const date=validWeeklyAssessmentDate;
const text=(v,n)=>typeof v==="string"&&v.length>0&&v.length<=n&&v===v.trim();
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const day=v=>Date.parse(v+"T00:00:00Z")/86400000;
export const weeklyDeviation=status=>["recorded_late","overdue","review","missing"].includes(status);
export const weeklyReviewStatus=status=>weeklyDeviation(status)||status==="pending";
export function validWeeklyReviewDetails(value){
 return exact(value,["cause","explanation","action"])&&typeof value.cause==="string"&&Object.hasOwn(WEEKLY_CAUSES,value.cause)&&
  text(value.explanation,1000)&&text(value.action,1000);
}
export function weeklyReviewIndex(project,asOf=null){
 const byCommitment=new Map(),outgoing=new Map(),incoming=new Map(),latest=new Map();
 for(const r of project.weeklyCommitmentReviews??[]){
  if(asOf&&r.assessedOn>asOf)continue;
  if(!byCommitment.has(r.commitmentId))byCommitment.set(r.commitmentId,[]);
  byCommitment.get(r.commitmentId).push(r);
  latest.set(r.commitmentId,r);
  if(r.followupCommitmentId!==null){outgoing.set(r.commitmentId,r);incoming.set(r.followupCommitmentId,r);}
 }
 return {byCommitment,latest,outgoing,incoming};
}
export function validateWeeklyCommitmentReviews(project,revision){
 const reviews=project.weeklyCommitmentReviews;
 if(reviews===undefined)return 0;
 if(!Array.isArray(reviews)||reviews.length>MAX_WEEKLY_REVIEWS)throw Error("Недопустимая история разбора обязательств");
 const commitments=new Map((project.weeklyCommitments??[]).map(r=>[r.id,r]));
 const ids=new Set(),outgoing=new Set(),incoming=new Set(),previous=new Map();
 for(const r of reviews){
  if(!exact(r,["id","commitmentId","sourceRevision","assessedOn","recordedAt","observedStatus","observedFinish",
     "cause","explanation","action","followupCommitmentId"])||!text(r.id,160)||ids.has(r.id)||
     !Number.isSafeInteger(r.sourceRevision)||r.sourceRevision<0||r.sourceRevision>=revision||
     !validWeeklyConfirmation(r.assessedOn,r.recordedAt)||!weeklyReviewStatus(r.observedStatus)||
     !(r.observedFinish===null||date(r.observedFinish))||
     !validWeeklyReviewDetails({cause:r.cause,explanation:r.explanation,action:r.action}))
   throw Error("Некорректная запись разбора обязательства");
  const original=commitments.get(r.commitmentId),prior=previous.get(r.commitmentId);
  if(!original||r.sourceRevision<=original.sourceRevision||r.assessedOn<original.confirmedOn||
   prior&&(r.sourceRevision<=prior.sourceRevision||r.assessedOn<prior.assessedOn))
   throw Error("Разбор относится к неизвестному обязательству или неверной редакции");
  if(r.observedStatus==="recorded_late"&&(!r.observedFinish||r.observedFinish<=original.agreedFinish||r.observedFinish>r.assessedOn)||
     ["overdue","pending","missing"].includes(r.observedStatus)&&r.observedFinish!==null||
     r.observedStatus==="overdue"&&r.assessedOn<=original.agreedFinish||
     r.observedStatus==="pending"&&r.assessedOn>original.agreedFinish)
   throw Error("Неверные сведения о состоянии обязательства на дату разбора");
  if(r.followupCommitmentId!==null){
   const next=commitments.get(r.followupCommitmentId);
   if(!next||outgoing.has(original.id)||incoming.has(next.id)||
      !["pending","overdue","review"].includes(r.observedStatus)||r.observedFinish!==null||
      next.workId!==original.workId||next.expectedResult!==original.expectedResult||
      next.weekStart<=original.weekStart||next.sourceRevision!==r.sourceRevision||
      next.confirmedOn!==r.assessedOn||next.recordedAt!==r.recordedAt)
    throw Error("Недопустимая связь согласованного переноса");
   outgoing.add(original.id);incoming.add(next.id);
  }
  ids.add(r.id);previous.set(original.id,r);
 }
 return reviews.length;
}
// Count distinct commitments, never number of repeated review entries.
export function weeklyReviewSummary(records){
 const deviations=records.filter(r=>weeklyDeviation(r.status)),byCause=new Map();
 let withoutReview=0,unknown=0;
 for(const r of deviations){
  if(!r.latestReview){withoutReview++;continue;}
  const cause=r.latestReview.cause;
  if(cause==="unknown"){unknown++;continue;}
  byCause.set(cause,(byCause.get(cause)??0)+1);
 }
 return {deviations:deviations.length,withoutReview,unknown,withCause:deviations.length-withoutReview-unknown,
  riskNotes:records.filter(r=>r.status==="pending"&&r.latestReview).length,
  transferred:records.filter(r=>r.followup).length,
  byCause:[...byCause].map(([cause,count])=>({cause,count})).sort((a,b)=>b.count-a.count||a.cause.localeCompare(b.cause))};
}
export function recurringWeeklyCauses(snapshot,weekStart,asOf){
 const end=day(weekStart),groups=new Map(),reviewed=new Set();let unknown=0;
 for(const p of snapshot.projects){
  const {latest}=weeklyReviewIndex(p,asOf);
  for(const c of p.weeklyCommitments??[]){
   const distance=end-day(c.weekStart);
   if(distance<0||distance>21)continue;
   const r=latest.get(c.id);if(!r)continue;
   reviewed.add(JSON.stringify([p.id,c.id]));
   if(r.cause==="unknown"){unknown++;continue;}
   if(!groups.has(r.cause))groups.set(r.cause,{count:0,weeks:new Set(),projects:new Set()});
   const group=groups.get(r.cause);group.count++;group.weeks.add(c.weekStart);group.projects.add(p.id);
  }
 }
 return {reviewed:reviewed.size,unknown,byCause:[...groups].map(([cause,g])=>({cause,count:g.count,weeks:g.weeks.size,
  projects:g.projects.size})).sort((a,b)=>b.count-a.count||a.cause.localeCompare(b.cause))};
}
