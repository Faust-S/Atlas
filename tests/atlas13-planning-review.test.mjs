import test from "node:test";
import assert from "node:assert/strict";
import {parsePlanningReview,assertPlanningReviewCurrent} from "../src/atlas-planning-review.mjs";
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
