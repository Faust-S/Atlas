// Two genuine archives from the same original Atlas portfolio. The newer
// archive uses only ordinary domain operations; no forged weekly records.
import {writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {editItem,createItem,serialize,validate} from "../../src/core.mjs";
import {captureWeeklyCommitments} from "../../src/weekly-commitments.mjs";
import {captureWeeklyReview} from "../../src/weekly-review.mjs";
import {weekStartFor} from "../../src/weekly-commitment-records.mjs";
import {weeklyReviewCauseKey} from "../../src/weekly-response.mjs";
import {planChange,decideChange} from "../../src/trace.mjs";
import {comparePlanAmendments} from "../../src/plan-amendment.mjs";
import {localWorkdayDate} from "../../src/portfolio-workday.mjs";
import {atlas12PlanAlternativesPortfolio} from "./atlas12-plan-alternatives.mjs";
const after=(value,days)=>new Date(Date.parse(value+"T00:00:00Z")+days*86400000).toISOString().slice(0,10);
export function atlas0131WeeklyUpgradePortfolio(today=localWorkdayDate()){
 const f=atlas12PlanAlternativesPortfolio({approved:true,includeSequence:true});
 const old=editItem(f.snapshot,f.dependentId,f.dependentWorkId,{assignee:"Проверочная бригада Б"});
 const [a,b]=comparePlanAmendments(old,f.projectId,f.a,f.b).options;
 if(!a.valid||!b.valid||a.preview.resourceAfter.overloadDays!==0||
    a.preview.rows.find(r=>r.id===f.projectId).afterFinish!=="2026-11-29"||
    a.preview.dependencyRows.length!==1||
    b.preview.rows.find(r=>r.id===f.projectId).afterFinish!=="2026-11-28")
  throw Error("Original upgrade plan alternatives changed");
 const raw=serialize(old),currentWeek=weekStartFor(today),previousWeek=after(currentWeek,-7);
 const captured=captureWeeklyCommitments(old,{sourceRevision:old.revision,weekStart:previousWeek,asOf:previousWeek,
  recordedAt:previousWeek+"T12:00:00.000Z",entries:[{projectId:f.dependentId,workId:f.dependentWorkId,
   agreedFinish:after(previousWeek,6),expectedResult:"Connection inspected before rollback"}]});
 const original=captured.records[0].record;
 const reviewed=captureWeeklyReview(captured.state,{sourceRevision:captured.state.revision,projectId:f.dependentId,
  commitmentId:original.id,asOf:currentWeek,recordedAt:currentWeek+"T12:00:00.000Z",
  details:{cause:"supply",explanation:"Delivery not received before deadline",action:"Rollback supply action"},
  transferFinish:after(currentWeek,6)});
 const made=planChange(reviewed.state,f.dependentId,{title:"Rollback supply action",description:"Resolve the recorded delivery obstacle",
  causeKey:weeklyReviewCauseKey(reviewed.review.id)});
 const approved=decideChange(made.state,f.dependentId,made.id,{status:"approved",rationale:"Corrective action reviewed by manager"});
 const linked=createItem(approved.state,f.dependentId,{title:"Receive rollback supply",assignee:"Supply team",changeId:made.id});
 const newer=linked.state;
 validate(newer);
 if(serialize(old)!==raw||JSON.stringify(old.projects[0])!==JSON.stringify(newer.projects[0]))
  throw Error("Original upgrade portfolio changed");
 return {old,newer,projectId:f.dependentId,original,successor:reviewed.successor,review:reviewed.review,changeId:made.id,workId:linked.id};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [oldPath,newPath]=process.argv.slice(2);
 if(!oldPath?.endsWith(".iwxa")||!newPath?.endsWith(".iwxa")||resolve(oldPath)===resolve(newPath))throw Error("Expected two separate .iwxa outputs");
 const f=atlas0131WeeklyUpgradePortfolio();
 const {buildIwxaPortfolio,readIwxaPortfolio}=await import("../../desktop/src/iwxa-portfolio.mjs");
 for(const [file,snapshot] of [[oldPath,f.old],[newPath,f.newer]]){
  const bytes=await buildIwxaPortfolio(snapshot);
  if(serialize((await readIwxaPortfolio(bytes)).snapshot)!==serialize(snapshot))throw Error("Upgrade archive round-trip mismatch");
  writeFileSync(file,bytes);
 }
 console.log("ATLAS0131_WEEKLY_UPGRADE_FIXTURES_PASS projects=2 commitments=2 review=1 linked_change=1 linked_work=1");
}
