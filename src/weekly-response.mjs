// Read-only bridge from immutable weekly review records to ordinary Change and Work.
import {WEEKLY_CAUSES,weeklyReviewIndex} from "./weekly-review-records.mjs";
export const WEEKLY_REVIEW_CAUSE_PREFIX="weekly-review:";
export const weeklyReviewCauseKey=id=>WEEKLY_REVIEW_CAUSE_PREFIX+id;
export const isWeeklyReviewCause=key=>typeof key==="string"&&key.startsWith(WEEKLY_REVIEW_CAUSE_PREFIX);
// Virtual response key; persisted Change remains readable by the 0.13.0 cause validator.
export const responseCauseKey=change=>change.weeklyReviewId!==undefined?weeklyReviewCauseKey(change.weeklyReviewId):change.causeKey;
const openStatuses=new Set(["proposed","approved","in_progress","deferred"]);
export function weeklyResponseIndex(project){
 const reviews=project.weeklyCommitmentReviews??[],byReview=new Map(),signals=[];
 if(!reviews.length)return {byReview,signals};
 const commitments=new Map((project.weeklyCommitments??[]).map(r=>[r.id,r]));
 const {latest}=weeklyReviewIndex(project);
 const works=new Map(project.items.map(w=>[w.id,w]));
 const proposals=new Map((project.changes??[]).filter(c=>typeof c.weeklyReviewId==="string").map(c=>[weeklyReviewCauseKey(c.weeklyReviewId),c]));
 const linkedWorks=new Map();
 for(const w of project.items){
  if(!w.changeId)continue;
  if(!linkedWorks.has(w.changeId))linkedWorks.set(w.changeId,[]);
  linkedWorks.get(w.changeId).push({id:w.id,title:w.title,state:w.state,actualFinish:w.actualFinishDate??null});
 }
 for(const review of reviews){
  const commitment=commitments.get(review.commitmentId);
  if(!commitment)continue;
  const causeKey=weeklyReviewCauseKey(review.id),change=proposals.get(causeKey);
  const current=latest.get(commitment.id)?.id===review.id;
  const canPropose=current&&!change;
  const linked=change?linkedWorks.get(change.id)??[]:[];
  const proposal=change?{id:change.id,title:change.title,status:change.status,amendments:change.planAmendments?.length??0,
   planApplied:Boolean(change.planAppliedAt),works:linked}:null;
  byReview.set(review.id,{reviewId:review.id,commitmentId:commitment.id,causeKey,canPropose,current,proposal});
  if(canPropose||change&&openStatuses.has(change.status)){
   const originalWork=works.get(commitment.workId);
   signals.push({key:causeKey,title:"Разбор обязательства: "+commitment.workTitle,
    detail:"Разбор от "+review.assessedOn+". Причина: "+WEEKLY_CAUSES[review.cause]+". "+review.explanation+
     ". Записанное действие: "+review.action+". Ожидаемый результат исходного обязательства: "+commitment.expectedResult+
     ". Исходный срок: "+commitment.agreedFinish+".",
    proposalTitle:review.action,level:"planning",targetIds:[...(originalWork?.targetIds??[])]});
  }
 }
 return {byReview,signals};
}
// Count explicit proposal records and latest unconverted actions, not causal incidents.
export function weeklyResponseSummary(records){
 const result={needsProposal:0,proposed:0,approved:0,in_progress:0,implemented:0,deferred:0,rejected:0,linkedWorks:0};
 const seen=new Set();
 for(const row of records)for(const r of row.correctiveResponses??[]){
  const key=JSON.stringify([row.projectId,r.reviewId]);
  if(seen.has(key))continue;
  seen.add(key);
  if(r.canPropose)result.needsProposal++;
  if(r.proposal){
   result[r.proposal.status]++;
   result.linkedWorks+=r.proposal.works.length;
  }
 }
 return result;
}
