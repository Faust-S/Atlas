import test from "node:test";
import assert from "node:assert/strict";
import {Worker} from "node:worker_threads";
import {createPlanningJobController} from "../desktop/src/planning-worker-client.mjs";
import {calculatePlanningRequest} from "../desktop/src/planning-worker-protocol.mjs";
import {fixture,choice} from "./fixtures/atlas12-resource-conflict-resolution.mjs";
import {compareResourceConflictResolution,createResourceConflictProposals} from "../src/resource-conflict-resolution.mjs";
import {serialize} from "../src/core.mjs";

function transport(){
 const workers=[];
 const controller=createPlanningJobController(()=>{
  const worker={terminated:false,terminate(){this.terminated=true},postMessage(value){this.sent=value}};
  workers.push(worker);return worker;
 });
 return {controller,workers};
}
test("Cancel and replace terminate the real transport handle and ignore already queued obsolete callbacks",()=>{
 const {controller,workers}=transport(),out=[];
 const callbacks={onResult:v=>out.push(v),onError:e=>out.push(e)};
 controller.run({kind:"resource-conflict"},callbacks);
 const first=workers[0],late=first.onmessage;
 controller.run({kind:"resource-conflict"},callbacks);
 assert.equal(first.terminated,true);assert.equal(controller.isRunning(),true);
 late({data:{type:"ATLAS_PLANNING_RESULT",requestId:first.sent.requestId,ok:true,value:"obsolete"}});
 assert.deepEqual(out,[]);
 const second=workers[1],lateSecond=second.onmessage;
 controller.cancel();assert.equal(second.terminated,true);
 lateSecond({data:{type:"ATLAS_PLANNING_RESULT",requestId:second.sent.requestId,ok:true,value:"cancelled"}});
 assert.deepEqual(out,[]);assert.equal(controller.isRunning(),false);
 controller.run({kind:"resource-conflict"},callbacks);
 const third=workers[2];
 third.onmessage({data:{type:"ATLAS_PLANNING_RESULT",requestId:third.sent.requestId,ok:true,value:"current"}});
 assert.deepEqual(out,["current"]);assert.equal(third.terminated,true);
 assert.equal(controller.isRunning(),false);
});
test("Malformed, error and uncloneable transport replies cannot be accepted as successful calculations",()=>{
 const {controller,workers}=transport(),out=[];
 const cb={onResult:()=>assert.fail("unexpected result"),onError:e=>out.push(e)};
 controller.run({},cb);workers[0].onmessage({data:{type:"ATLAS_PLANNING_RESULT",requestId:999,ok:true}});
 controller.run({},cb);workers[1].onmessageerror();
 controller.run({},cb);workers[2].onerror({message:"worker failed"});
 assert.equal(out.length,3);assert.ok(workers.every(w=>w.terminated));assert.equal(controller.isRunning(),false);
 const blocked=createPlanningJobController(()=>{throw Error("Worker unavailable")});
 blocked.run({},cb);assert.match(out.at(-1),/Worker unavailable/);
 assert.equal(blocked.isRunning(),false);
});
test("Worker protocol calls the unchanged original comparison, including fresh ordinary draft validation",()=>{
 const f=fixture(),raw=serialize(f.snapshot),selection=choice(f);
 const request={kind:"resource-conflict",requestId:1,snapshot:structuredClone(f.snapshot),resourceId:f.resourceId,selection};
 const expected=compareResourceConflictResolution(f.snapshot,f.resourceId,selection),answer=calculatePlanningRequest(request);
 assert.equal(answer.ok,true);assert.deepEqual(answer.value,expected);
 const draft=createResourceConflictProposals(f.snapshot,answer.value,"assignment",{rationale:"Подтверждён расчётный вариант."});
 assert.ok(draft.refs.length>0);assert.equal(serialize(f.snapshot),raw);
 assert.equal(calculatePlanningRequest({...request,kind:"write"}).ok,false);
});
test("Actual isolated Node worker round trip preserves the complete comparison and never edits the caller",async()=>{
 const f=fixture(),raw=serialize(f.snapshot),selection=choice(f),expected=compareResourceConflictResolution(f.snapshot,f.resourceId,selection);
 const worker=new Worker(new URL("./fixtures/atlas-planning-node-worker.mjs",import.meta.url));
 try{
  const result=await new Promise((resolve,reject)=>{
   worker.once("error",reject);worker.once("message",resolve);
   worker.postMessage({kind:"resource-conflict",requestId:27,snapshot:f.snapshot,resourceId:f.resourceId,selection});
  });
  assert.equal(result.requestId,27);assert.equal(result.ok,true);assert.deepEqual(result.value,expected);
  assert.equal(serialize(f.snapshot),raw);
 }finally{await worker.terminate()}
});
