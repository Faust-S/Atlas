import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {empty,createProject,editProject,createItem,editItem,serialize} from "../src/core.mjs";
import {calculateAtlasPlanning} from "../src/atlas-planning-owner.mjs";
const cli=fileURLToPath(new URL("../scripts/atlas-planning-native.mjs",import.meta.url));
const hash=s=>createHash("sha256").update(s).digest("hex");
const execute=r=>spawnSync(process.execPath,[cli],{input:JSON.stringify(r),encoding:"utf8",maxBuffer:4*1024*1024});
function source(){
 const p=createProject(empty(),{name:"Engineering",type:"engineering"});
 const s=editProject(p.state,p.id,{startDate:"2026-12-01"});
 const w=createItem(s,p.id,{title:"Assembly"});
 const data=editItem(w.state,p.id,w.id,{estimateDays:3});
 const snapshotText=serialize(data);
 return {snapshot:data,request:{generation:"a3b4c5d6-1234-4321-8234-123456789abc",revision:String(data.revision),
  snapshotSha256:hash(snapshotText),snapshotText,operation:"portfolio.schedule",input:{}}};
}
test("Native observation uses original calculator without claiming current head or archive",()=>{
 const {snapshot,request}=source(),raw=execute(request);
 assert.equal(raw.status,0,raw.stderr);const r=JSON.parse(raw.stdout);
 assert.deepEqual(r.value,calculateAtlasPlanning(snapshot,request.operation,request.input));
 assert.equal(r.mode,"NATIVE_SNAPSHOT_CALCULATION");assert.equal(r.liveNativeHead,false);
 assert.equal(r.acceptanceConfirmed,false);assert.equal(r.readOnly,true);
 assert.deepEqual(r.source,{generation:request.generation,revision:request.revision,snapshotSha256:request.snapshotSha256});
 assert.equal(Object.hasOwn(r.source,"archiveSha256"),false);
});
test("Native calculator refuses altered revision, identity, content and writes",()=>{
 const {request}=source();
 for(const r of [{...request,generation:"none"},{...request,revision:"0001"},
  {...request,revision:"0"},{...request,snapshotSha256:"b".repeat(64)},
  {...request,path:"head.json"},{...request,operation:"project.combined.draft"},
  {...request,operation:"resource.draft"}]){
  const raw=execute(r);assert.notEqual(raw.status,0);assert.equal(raw.stdout,"");
 }
});
