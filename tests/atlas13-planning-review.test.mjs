import test from "node:test";
import assert from "node:assert/strict";
import {parsePlanningReview,assertPlanningReviewCurrent,linkPlanningReview,inspectPlanningReview} from "../src/atlas-planning-review.mjs";
const source={generation:"12345678-1234-1234-1234-123456789abc",revision:"9",snapshotSha256:"a".repeat(64)};
const recovery={kind:"ATLAS_PLANNING_REVIEW/1",source,operation:"project.recovery",optionId:"combined",input:{projectId:"p",changeIds:["a","b"],includeCombined:true,options:{asOf:"2026-12-01",remaining:[{workId:"w",days:0,readyDate:null}],usePlanForUnstarted:false,includePortfolioImpact:true,includeResources:true}}};
const resource={kind:recovery.kind,source,operation:"resource.compare",optionId:"assignment",input:{resourceId:"r",selection:{focus:{projectId:"p",workId:"w"},companion:{projectId:"p",workId:"x"},additionalWorks:[{projectId:"q",workId:"z"}],targetResourceIds:["r2"],companionTargetResourceIds:[],workDelayDays:2,projectDelayDays:1,allowSequence:true}}};
const snapshot={revision:9,projects:[{id:"p",items:[{id:"w"},{id:"x"}],changes:[{id:"a",status:"proposed",planAmendments:[{}]},{id:"b",status:"approved",planAmendments:[{}]}]},{id:"q",items:[{id:"z"}]}]};
test("exact review conditions survive navigation without mutation",()=>{
 for(const packet of [recovery,resource]){
  const before=JSON.stringify(snapshot),read=assertPlanningReviewCurrent(snapshot,source.generation,packet);
  assert.deepEqual(read,packet);assert.notEqual(read,packet);assert.equal(JSON.stringify(snapshot),before);
 }
});
test("review cannot carry a write, acceptance, snapshot or stale revision",()=>{
 for(const packet of [{...recovery,approved:true},{...recovery,snapshot},{...recovery,operation:"atlas_commit"},{...recovery,source:{...source,revision:"09"}},{...recovery,source:{...source,snapshotSha256:"x"}}])assert.throws(()=>parsePlanningReview(packet));
 assert.throws(()=>assertPlanningReviewCurrent({...snapshot,revision:10},source.generation,recovery),/другой/);
 assert.throws(()=>assertPlanningReviewCurrent(snapshot,"another",recovery),/другой/);
});
test("reject missing or repeated work, impossible dates and incompatible choices",()=>{
 assert.throws(()=>parsePlanningReview({...recovery,input:{...recovery.input,changeIds:["a","a"]}}));
 assert.throws(()=>parsePlanningReview({...recovery,input:{...recovery.input,options:{...recovery.input.options,asOf:"2026-02-30"}}}));
 assert.throws(()=>assertPlanningReviewCurrent(snapshot,source.generation,{...recovery,input:{...recovery.input,changeIds:["a","missing"]}}));
 assert.throws(()=>parsePlanningReview({...resource,input:{...resource.input,selection:{...resource.input.selection,companion:resource.input.selection.focus}}}));
 assert.throws(()=>parsePlanningReview({...resource,input:{...resource.input,selection:{...resource.input.selection,companion:{projectId:"q",workId:"z"}}}}));
 assert.throws(()=>assertPlanningReviewCurrent(snapshot,source.generation,{...resource,input:{...resource.input,selection:{...resource.input.selection,focus:{projectId:"p",workId:"missing"}}}}));
});

const ref="b".repeat(64),installationSha256="c".repeat(64);
const query={reviewRef:ref,sourceRevision:"9",installationSha256};
const request={...resource,reviewRef:ref};
const actual={operation:request.operation,optionId:request.optionId,input:request.input};
const refs=[{projectId:"p",changeId:"new1"},{projectId:"q",changeId:"new2"}];
const draft=()=>({revision:11,projects:snapshot.projects.map((p,i)=>({...p,name:p.id,
 changes:[...(p.changes??[]),{id:refs[i].changeId,title:"Change "+i,status:"proposed",planAmendments:[{}],reference:null}],decisions:[]}))});
test("only new ordinary drafts from the same exact calculation are linked",()=>{
 const before=JSON.stringify(snapshot),next=draft(),raw=JSON.stringify(next);
 const out=linkPlanningReview(snapshot,next,refs,request,actual);
 assert.equal(out.linked,true);assert.equal(JSON.stringify(snapshot),before);assert.equal(JSON.stringify(next),raw);
 assert.equal(inspectPlanningReview(snapshot,query).state,"NOT_OBSERVED");
 assert.equal(inspectPlanningReview(out.state,query).state,"PROPOSED");
 assert.equal(inspectPlanningReview(out.state,query).complete,true);
 assert.equal(linkPlanningReview(snapshot,next,refs,request,{...actual,optionId:"another"}).linked,false);
 assert.equal(linkPlanningReview(snapshot,next,refs,request,{...actual,input:{...actual.input,selection:{...actual.input.selection,workDelayDays:1}}}).linked,false);
 assert.throws(()=>linkPlanningReview(snapshot,next,[refs[0],refs[0]],request,actual));
 assert.throws(()=>linkPlanningReview(snapshot,next,[{projectId:"p",changeId:"a"}],request,actual));
 assert.throws(()=>parsePlanningReview({...request,reviewRef:"invalid"}));
});
test("approval and application require original decisions and complete saved membership",()=>{
 const out=linkPlanningReview(snapshot,draft(),refs,request,actual).state;
 const approve=(p,id)=>{const c=p.changes.find(x=>x.id===id);c.status="approved";p.decisions.push({id:"approval-"+id,status:"approved",text:"Approved by owner",changeId:id,at:"2026-12-01T10:00:00Z"});return c};
 const a=approve(out.projects[0],"new1");
 assert.equal(inspectPlanningReview(out,query).state,"MIXED");
 const b=approve(out.projects[1],"new2");
 assert.equal(inspectPlanningReview(out,query).state,"APPROVED");
 a.planAppliedAt="2026-12-01T11:00:00Z";
 assert.equal(inspectPlanningReview(out,query).state,"UNCONFIRMED");
 out.projects[0].decisions.push({id:"application-a",kind:"plan_application",changeId:"new1",at:a.planAppliedAt});
 assert.equal(inspectPlanningReview(out,query).state,"MIXED");
 b.planAppliedAt=a.planAppliedAt;
 out.projects[1].decisions.push({id:"application-b",kind:"plan_application",changeId:"new2",at:b.planAppliedAt});
 const status=inspectPlanningReview(out,query);
 assert.equal(status.state,"APPLIED");assert.equal(status.allApplied,true);assert.equal(status.proposals[1].applicationDecisionId,"application-b");
 assert.equal(inspectPlanningReview({...out,projects:[out.projects[0]]},query).state,"INCOMPLETE");
 assert.equal(inspectPlanningReview({...out,revision:9},query).allApplied,false);
 assert.equal(inspectPlanningReview(out,{...query,sourceRevision:"8"}).state,"INCONSISTENT");
});
test("equivalent forecast null normalization links, changed assessment date does not",()=>{
 const req={...recovery,reviewRef:ref},next=draft();
 const input={...req.input,options:{...req.input.options,remaining:[{workId:"w",days:0}]}};
 assert.equal(linkPlanningReview(snapshot,next,[refs[0]],req,{operation:req.operation,optionId:"combined",input}).linked,true);
 assert.equal(linkPlanningReview(snapshot,next,[refs[0]],req,{operation:req.operation,optionId:"combined",input:{...input,options:{...input.options,asOf:"2026-12-02"}}}).linked,false);
});
