// Qualification only. Exercise existing Atlas 0.13.1 source unchanged.
// The independent Python producer is not allowed to call any Atlas module.
import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {empty, createProject, createItem, editItem, serialize, deserialize} from "../src/core.mjs";
import {scheduleProject} from "../src/planning.mjs";
import {readIwxaPortfolio, buildIwxaPortfolio, IWXA_ADOPTION} from "../desktop/src/iwxa-portfolio.mjs";
import {prepareAddedSnapshot} from "../desktop/src/import-snapshot.mjs";

const here = new URL("./fixtures/external-portfolio/", import.meta.url);
const producer = fileURLToPath(new URL("independent-planner.py", here));
const input = fileURLToPath(new URL("plan-input.json", here));
const now = "2026-12-07T12:00:00Z";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
function runProducer(dir, mode) {
  const output = join(dir, mode + ".iwxa");
  const run = spawnSync("python3", [producer, input, output, "--mode", mode], {encoding:"utf8"});
  assert.equal(run.status, 0, run.stderr);
  return {bytes:new Uint8Array(readFileSync(output)), expected:JSON.parse(run.stdout)};
}
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "iwxa-external-atlas-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const existing = createProject(empty(),{name:"Existing independent owner project"});
  const owner = createItem(existing.state,existing.id,{title:"Existing owner work"}).state;
  return {dir,owner};
}

test("External Python producer -> original reader -> add-only preview -> recalculate -> cold archive readback", async t => {
  const {dir,owner} = fixture(t);
  const ownerBefore = serialize(owner);
  const {bytes,expected} = runProducer(dir,"valid");
  assert.equal(expected.durationDays,8);
  assert.equal(expected.estimatedFinish,"2026-12-15");
  assert.deepEqual(expected.durations,[2,4,3,2,1]);
  assert.equal(expected.inputSha256,sha(readFileSync(input)));
  const loaded = await readIwxaPortfolio(bytes);
  assert.equal(loaded.adoption,IWXA_ADOPTION);
  assert.equal(loaded.profile,"iwxa.atlas.portfolio");
  assert.equal(loaded.profileVersion,"1.0.0");
  assert.equal(loaded.manifest.encryption,"none");
  const original = loaded.snapshot.projects[0];
  assert.equal(original.dependencies.length,4);
  assert.deepEqual(original.items.map(w=>w.id),expected.workIds);
  assert.deepEqual(original.items.map(w=>w.estimateDays),expected.durations);
  assert(original.items.every(w=>w.durationUnit==="elapsed_days"&&w.state==="todo"));
  assert(original.items.every(w=>w.sourceId===original.sources[0].id));
  assert.equal(original.sources[0].locator,"urn:sha256:"+expected.inputSha256);
  assert.equal(original.sources[0].status,"never");
  assert.deepEqual(original.decisions,[]);
  assert.deepEqual(original.items.map(w=>w.title),["Inspect and isolate","Deliver spare parts","Dismantle equipment","Install spare parts","Commission and test"]);
  const projectId = original.id;
  const forecast = scheduleProject(original);
  assert.equal(forecast.durationDays,expected.durationDays);
  assert.equal(forecast.estimatedFinish,expected.estimatedFinish);
  assert.deepEqual(forecast.criticalIds,[expected.workIds[0],expected.workIds[2],expected.workIds[3],expected.workIds[4]]);
  const inputBefore=serialize(loaded.snapshot);
  const added=prepareAddedSnapshot(owner,loaded.snapshot,now);
  assert.equal(serialize(owner),ownerBefore);
  assert.equal(serialize(loaded.snapshot),inputBefore);
  assert.equal(added.addedProjects,1);
  assert.equal(added.addedWorks,5);
  assert.deepEqual(added.snapshot.projects[0],owner.projects[0]);
  assert.deepEqual(added.snapshot.projects[1],original);
  assert.equal(added.snapshot.importProvenance.originalRevision,loaded.snapshot.revision);
  assert.equal(added.snapshot.importProvenance.mode,"add");
  assert.throws(()=>prepareAddedSnapshot(added.snapshot,loaded.snapshot,now),/уже существуют/);
  const revised=editItem(added.snapshot,projectId,expected.workIds[2],{estimateDays:5});
  const edited=revised.projects.find(p=>p.id===projectId);
  assert.equal(scheduleProject(edited).durationDays,10);
  assert.equal(scheduleProject(edited).estimatedFinish,"2026-12-17");
  assert.deepEqual(revised.projects[0],owner.projects[0]);
  assert.deepEqual(edited.sources,original.sources);
  assert.deepEqual(edited.dependencies,original.dependencies);
  const archive=await buildIwxaPortfolio(revised,{now});
  const output=join(dir,"reexport.iwxa");
  writeFileSync(output,archive);
  // Fresh Node process executes the original reader; no in-memory state sharing.
  // This is cold file readback, not installed Windows Store qualification.
  const moduleUrl=new URL("../desktop/src/iwxa-portfolio.mjs",import.meta.url).href;
  const cold=spawnSync(process.execPath,["--input-type=module","-e",
    "import {readFileSync} from 'node:fs'; import {readIwxaPortfolio} from "+JSON.stringify(moduleUrl)+"; const r=await readIwxaPortfolio(new Uint8Array(readFileSync(process.argv[1]))); console.log(JSON.stringify(r.snapshot));",
    output],{encoding:"utf8"});
  assert.equal(cold.status,0,cold.stderr);
  assert.deepEqual(deserialize(cold.stdout),revised);
  console.log("IWXA_EXTERNAL_PORTFOLIO_POSITIVE originalDays=8 revisedDays=10 sourcePreserved=true coldFileReadback=true nativeStore=NOT_RUN");
});

for(const mode of ["tampered","wrong-profile","wrong-unit","cycle"]){
  test("Original reader rejects independently generated "+mode,async t=>{
    const {dir,owner}=fixture(t);
    const before=serialize(owner),{bytes}=runProducer(dir,mode);
    await assert.rejects(readIwxaPortfolio(bytes));
    assert.equal(serialize(owner),before);
  });
}
test("Unknown root data cannot silently pass add-only mapping",async t=>{
  const {dir,owner}=fixture(t);
  const before=serialize(owner),{bytes}=runProducer(dir,"unknown-root");
  const loaded=await readIwxaPortfolio(bytes);
  assert.equal(loaded.snapshot.unknownCriticalData,true);
  assert.throws(()=>prepareAddedSnapshot(owner,loaded.snapshot,now),/нельзя безопасно объединить/);
  assert.equal(serialize(owner),before);
});
