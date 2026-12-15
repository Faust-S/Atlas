import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,writeFileSync,rmSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {desktopLoadPortfolio} from "./fixtures/desktop-portfolio-120.mjs";
import {createRequire} from "node:module";
const {zipSync,unzipSync,strToU8,strFromU8}=createRequire(new URL("../desktop/package.json",import.meta.url))("fflate");
import {empty,createProject,createItem,createDecision,editProject,attach,editItem,serialize,upsertCalendarDraft,reviewExecutionFacts} from "../src/core.mjs";
import {captureExecutionAssessment,captureExecutionReview,forecastProjectExecution} from "../src/execution-forecast.mjs";
import {captureWeeklyCommitments} from "../src/weekly-commitments.mjs";
import {captureWeeklyReview} from "../src/weekly-review.mjs";
import {planChange,decideChange} from "../src/trace.mjs";
import {weeklyReviewCauseKey} from "../src/weekly-response.mjs";
import {buildIwxaPortfolio,readIwxaPortfolio,IWXA_PROFILE,IWXA_ADOPTION,
 IWXA_MAX_BYTES,toBase64,fromBase64} from "../desktop/src/iwxa-portfolio.mjs";
const fixture=()=>{
 let state=createProject(empty(),{name:"Проект Ω",type:"research"}),id=state.id;
 let s=createItem(state.state,id,{title:"Наблюдение — тест"}).state;
 s=createDecision(s,id,"Продолжать эксперименты");
 return s;
};
const make=()=>buildIwxaPortfolio(fixture(),{now:"2026-11-09T10:00:00.000Z"});
test("IWXA 1.0 ZIP carrier roundtrip preserves Atlas work, Unicode and project IDs",async()=>{
 const snapshot=fixture(),archive=await buildIwxaPortfolio(snapshot,{now:"2026-11-09T10:00:00.000Z"});
 assert.ok(archive instanceof Uint8Array);
 assert.deepEqual(Array.from(archive.slice(0,4)),[80,75,3,4]);
 const result=await readIwxaPortfolio(archive);
 assert.equal(serialize(result.snapshot),serialize(snapshot));
 assert.equal(result.profile,IWXA_PROFILE);
 assert.equal(result.adoption,IWXA_ADOPTION);
 assert.equal(result.manifest.format,"iwxa.package");
 assert.equal(result.manifest.format_version,"1.0");
 assert.equal(result.manifest.encryption,"none");
 assert.equal(result.manifest.counts.objects,1);
 assert.equal(result.manifest.counts.schemas,1);
 assert.equal(result.manifest.files.length,3);
 assert.equal(result.manifest.options.include_history,false);
 assert.equal(result.manifest.options.include_schemas,true);
 assert.equal(result.manifest.options.include_assets,false);
 assert.equal(toBase64(fromBase64(toBase64(archive))),toBase64(archive));
});

test("IWXA independently preserves named versioned project calendar drafts without changing legacy planning fields",async()=>{
 const a=createProject(empty(),{name:"Production",type:"engineering"});
 const b=createItem(a.state,a.id,{title:"Installation"});
 const c=createItem(b.state,a.id,{title:"Continuous curing"});
 const original=b.state.projects[0].items[0].estimateDays;
 const saved=upsertCalendarDraft(c.state,a.id,{
  name:"Монтаж и технологическая выдержка",
  weekdays:[1,2,3,4,5],excludedDates:["2026-11-23"],
  additionalWorkingDates:["2026-11-28"],
  modeByWork:{[c.id]:"elapsed_days"}
 });
 const archive=await buildIwxaPortfolio(saved.state,{now:"2026-11-22T10:30:00.000Z"});
 const raw=JSON.parse(strFromU8(unzipSync(archive)["content/objects.ndjson"]).trim());
 const independent=raw.data.snapshot.projects[0];
 assert.equal(independent.calendarDrafts[0].id,saved.id);
 assert.equal(independent.calendarDrafts[0].version,1);
 assert.equal(independent.calendarDrafts[0].modeByWork[c.id],"elapsed_days");
 assert.equal(independent.items[0].estimateDays,original);
 assert.equal("durationUnit" in independent.items[0],false);
 assert.equal(raw.data.snapshot.schema,"atlas.project/1");
 const imported=await readIwxaPortfolio(archive);
 assert.equal(serialize(imported.snapshot),serialize(saved.state));
 assert.equal(imported.snapshot.projects[0].items[1].id,c.id);
 assert.equal(imported.snapshot.projects[0].calendarDrafts[0].name,
  "Монтаж и технологическая выдержка");
});

test("A user-confirmed source folder and exact revision survive the existing .iwxa archive",async()=>{
 const a=createProject(empty(),{name:"Site",type:"engineering"});
 const source=attach(a.state,a.id,"github","example/site",{branch:"work/dev"});
 const work=createItem(source.state,a.id,{title:"Проверить интерфейс"});
 const saved=editItem(work.state,a.id,work.id,{sourceId:source.id,sourcePath:"src",
  sourceRevision:"a".repeat(40)});
 const archive=await buildIwxaPortfolio(saved,{now:"2026-11-10T17:00:00.000Z"});
 const opened=await readIwxaPortfolio(archive);
 assert.equal(serialize(opened.snapshot),serialize(saved));
 assert.equal(opened.snapshot.projects[0].items[0].sourcePath,"src");
 assert.equal(opened.snapshot.projects[0].items[0].sourceRevision,"a".repeat(40));
 assert.equal(opened.snapshot.projects[0].items[0].sourceId,source.id);
});
test("IWXA 1.0 object archive is inspectable by external ZIP readers, not a renamed JSON file",async()=>{
 const archive=await make(),files=unzipSync(archive);
 assert.deepEqual(Object.keys(files).sort(),["content/objects.ndjson","content/workspaces.ndjson",
  "manifest.json","schemas/iwxa.atlas.portfolio@1.0.0.json"].sort());
 const lines=strFromU8(files["content/objects.ndjson"]).trim().split("\n");
 assert.equal(lines.length,1);
 const obj=JSON.parse(lines[0]);
 assert.equal(obj.schema_id,IWXA_PROFILE);
 assert.equal(obj.schema_version,"1.0.0");
 assert.equal(obj.data.snapshot.schema,"atlas.project/1");
 const manifest=JSON.parse(strFromU8(files["manifest.json"]));
 assert.equal(manifest.workspaces.length,1);
 assert.equal(manifest.workspace_states[0].workspace_id,manifest.workspaces[0]);
 assert.equal(manifest.files[0].path,"content/objects.ndjson");
});
test("IWXA import rejects modified payload bytes, missing manifest and unknown profiles",async()=>{
 const archive=await make(),files=unzipSync(archive);
 const changed={...files,"content/objects.ndjson":strToU8(strFromU8(files["content/objects.ndjson"]).replace("Проект Ω","Проект Ψ"))};
 await assert.rejects(readIwxaPortfolio(zipSync(changed,{level:0})),/контрольная сумма файла/);
 const noManifest={...files};delete noManifest["manifest.json"];
 await assert.rejects(readIwxaPortfolio(zipSync(noManifest,{level:0})),/повреждённый список файлов/);
 const badProfile={...files,"content/objects.ndjson":strToU8(strFromU8(files["content/objects.ndjson"]).replaceAll(IWXA_PROFILE,"iwxa.other.portfolio"))};
 await assert.rejects(readIwxaPortfolio(zipSync(badProfile,{level:0})));
 const badManifest={...files,"manifest.json":strToU8(strFromU8(files["manifest.json"]).replace("iwxa.package","other.package"))};
 await assert.rejects(readIwxaPortfolio(zipSync(badManifest,{level:0})),/неподдерживаемый формат/);
});
test("IWXA importer rejects unexpected files and refuses invalid base64",async()=>{
 const archive=await make(),files=unzipSync(archive);
 await assert.rejects(readIwxaPortfolio(zipSync({...files,"technical/passwords.txt":strToU8("no")},{level:0})),
  /повреждённый список файлов/);
 await assert.rejects(readIwxaPortfolio(archive.slice(0,20)),/неверный размер/);
 assert.throws(()=>fromBase64("**not-base64**"),/ошибка чтения/);
 assert.throws(()=>fromBase64("A"),/неверные данные/);
 assert.equal(IWXA_MAX_BYTES,32*1024*1024);
});
test("IWXA exported source never invents organizational acceptance or signed transfers",async()=>{
 const module=readFileSync(new URL("../desktop/src/iwxa-portfolio.mjs",import.meta.url),"utf8");
 assert.match(module,/CONSUMER_LOCAL_PENDING_OWNER/);
 assert.match(module,/iwxa\.package/);
 assert.doesNotMatch(module,/grantIssuer|signatureIssuer|organizationSigner/);
});


test("native IWXA Save As and import preserve Atlas native generation and explicit preview",()=>{
 const rust=readFileSync(new URL("../desktop/src-tauri/src/lib.rs",import.meta.url),"utf8");
 const ui=readFileSync(new URL("../desktop/src/main.tsx",import.meta.url),"utf8");
 assert.match(rust,/fn atlas_export_iwxa\(/);
 assert.ok(rust.includes('->Result<Option<String>,String>{'),"native Save As can be cancelled without an error");
 assert.ok(rust.includes('return Ok(None);'),"native Save As exposes cancelled choice as null");
 assert.ok(ui.includes('invoke<string|null>("atlas_export_iwxa"'),"Atlas UI handles user cancellation");
 assert.ok(ui.includes('if(message===null){setError("");setMessage("Сохранение архива .iwxa отменено.");return}'),"cancel does not claim a saved archive");
 assert.ok(ui.includes('setSavedRefPreview(null);'),"successful archive export closes the saved-link dialog");
 assert.match(rust,/fn atlas_select_iwxa\(/);
 assert.match(rust,/write_export_atomic\(&selected,&bytes\)/);
 assert.match(rust,/head.generation!=expected_generation/);
 assert.match(rust,/add_filter\("IWXA",&\["iwxa"\]\)/);
 assert.match(ui,/const exportIwxa=async\(\)=>/);
 assert.match(ui,/const importIwxa=async\(\)=>/);
 assert.match(ui,/readSavedSnapshotForReference\(/);
 assert.match(ui,/readIwxaPortfolio\(fromBase64\(selected\)\)/);
 assert.match(ui,/prepareImportedSnapshot\(\s*startedWith,imported.snapshot,undefined,"iwxa.atlas.portfolio\/1.0.0"\)/);
 assert.match(ui,/format:"iwxa"/);
 assert.match(ui,/const applyPendingImport=async\(mode:"replace"\|"add"="replace"\)=>/);
 assert.match(ui,/if\(mode==="add"&&!candidate\.addition\)return/);
 assert.match(ui,/mutate\(candidate\.addition\.snapshot/);
 assert.match(ui,/head.needsConfirmation\|\|head.generation!==candidate.expectedGeneration/);
});

test("native IWXA exchange remains disabled inside a host without file-picker commands",()=>{
 const ui=readFileSync(new URL("../desktop/src/main.tsx",import.meta.url),"utf8");
 const host=readFileSync(new URL("../desktop/src/embedded-host.ts",import.meta.url),"utf8");
 assert.match(ui,/\{!embedded&&<>/);
 assert.match(ui,/Файловый обмен \.iwxa доступен в самостоятельном Atlas/);
 assert.doesNotMatch(host,/atlas_export_iwxa|atlas_select_iwxa/);
 assert.match(ui,/История сохранений в него не входит/);
 assert.match(ui,/В совместимом Admin Center/);
 assert.match(ui,/Сохранить портфель \.iwxa/);
 assert.match(ui,/Если принимает только JSON, в Atlas выберите «Файл → Сохранить копию JSON»/);
 assert.doesNotMatch(ui,/Обмен с другими программами IWXA пока не подключён/);
 assert.doesNotMatch(ui,/Передача в другие программы IWXA пока не подключена/);
});

test("fresh empty Atlas snapshot uses T2 object envelope revision 1 but retains local revision 0",async()=>{
 const snapshot=empty(),archive=await buildIwxaPortfolio(snapshot,
  {now:"2026-11-09T10:00:00.000Z"}),files=unzipSync(archive);
 const obj=JSON.parse(strFromU8(files["content/objects.ndjson"]));
 assert.equal(obj.revision,1,"T2 Runtime 1.3.0 Object requires revision >= 1");
 assert.equal(obj.data.snapshot.revision,0,"Atlas initial snapshot revision must not be rewritten");
 assert.equal(serialize((await readIwxaPortfolio(archive)).snapshot),serialize(snapshot));
});
test("T2 package date-time envelope is not merely a parsable date",async()=>{
 await assert.rejects(buildIwxaPortfolio(empty(),{now:"2026-11-09"}),/неверная дата/);
 await assert.rejects(buildIwxaPortfolio(empty(),{now:"invalid date"}),/неверная дата/);
 const accepted=await buildIwxaPortfolio(empty(),{now:"2026-11-09T10:00:00+03:00"});
 assert.equal((await readIwxaPortfolio(accepted)).snapshot.revision,0);
});
test("Atlas rejects a re-signed carrier with a different local project schema",async()=>{
 const zip=unzipSync(await make()),path="schemas/iwxa.atlas.portfolio@1.0.0.json";
 const schema=JSON.parse(strFromU8(zip[path]));
 schema.json_schema={type:"object"};
 const digest=async bytes=>{
  const raw=typeof bytes==="string"?new TextEncoder().encode(bytes):bytes;
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)),
   b=>b.toString(16).padStart(2,"0")).join("");
 };
 const canonical=value=>Array.isArray(value)?value.map(canonical):
  value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort()
   .map(key=>[key,canonical(value[key])])):value;
 schema.canonical_sha256=await digest(JSON.stringify(canonical(schema.json_schema)));
 zip[path]=strToU8(JSON.stringify(schema));
 const manifest=JSON.parse(strFromU8(zip["manifest.json"]));
 const file=manifest.files.find(f=>f.path===path);
 file.size=zip[path].length;file.sha256=await digest(zip[path]);
 manifest.package_digest=await digest(manifest.files.map(f=>f.path+"\t"+f.sha256+"\n").join(""));
 zip["manifest.json"]=strToU8(JSON.stringify(manifest));
 await assert.rejects(readIwxaPortfolio(zipSync(zip,{level:0})),/неверная схема данных/);
});

test("previous empty-portfolio IWXA copies stay readable; new copies use the canonical T2 object revision",async()=>{
 const zip=unzipSync(await buildIwxaPortfolio(empty(),{now:"2026-11-09T10:00:00.000Z"}));
 const path="content/objects.ndjson";
 const object=JSON.parse(strFromU8(zip[path]));
 assert.equal(object.revision,1);
 object.revision=0; // A previously issued Atlas 0.5 dev archive.
 zip[path]=strToU8(JSON.stringify(object)+"\n");
 const sha=async bytes=>Array.from(new Uint8Array(
  await crypto.subtle.digest("SHA-256",typeof bytes==="string"?new TextEncoder().encode(bytes):bytes)),
  b=>b.toString(16).padStart(2,"0")).join("");
 const manifest=JSON.parse(strFromU8(zip["manifest.json"]));
 const file=manifest.files.find(f=>f.path===path);
 file.size=zip[path].length;file.sha256=await sha(zip[path]);
 manifest.package_digest=await sha(manifest.files.map(f=>f.path+"\t"+f.sha256+"\n").join(""));
 zip["manifest.json"]=strToU8(JSON.stringify(manifest));
 const restored=await readIwxaPortfolio(zipSync(zip,{level:0}));
 assert.equal(restored.snapshot.revision,0);
 assert.deepEqual(restored.snapshot.projects,[]);
 const renewed=unzipSync(await buildIwxaPortfolio(restored.snapshot,{now:"2026-11-09T11:00:00.000Z"}));
 assert.equal(JSON.parse(strFromU8(renewed[path])).revision,1);
});
test("Atlas refuses a manifest that claims excluded relations or history without carrying them",async()=>{
 const zip=unzipSync(await make()),manifest=JSON.parse(strFromU8(zip["manifest.json"]));
 manifest.options.include_history=true;
 zip["manifest.json"]=strToU8(JSON.stringify(manifest));
 await assert.rejects(readIwxaPortfolio(zipSync(zip,{level:0})),/состав портфеля не подтверждён/);
 manifest.options.include_history=false;manifest.options.include_relations=true;
 zip["manifest.json"]=strToU8(JSON.stringify(manifest));
 await assert.rejects(readIwxaPortfolio(zipSync(zip,{level:0})),/состав портфеля не подтверждён/);
});

test("installed IWXA export publishes a verified consumer fixture without claiming profile adoption",()=>{
 const workflow=readFileSync(new URL("../.github/workflows/atlas-0-2-1-branding.yml",import.meta.url),"utf8");
 const receiptScript=readFileSync(new URL("../desktop/tests/atlas05-consumer-receipt.py",import.meta.url),"utf8");
 assert.match(workflow,/atlas05-human-portfolio\.iwxa/);
 assert.match(workflow,/atlas05-iwxa-consumer-sample/);
 assert.match(workflow,/atlas05-consumer-receipt\.py/);
 assert.doesNotMatch(workflow,/data=synthetic fixture: 120 projects and 1200 works/);
 assert.match(receiptScript,/ATLAS05_IWXA_CONSUMER_SAMPLE_READY_PASS/);
 assert.match(receiptScript,/profile_status=consumer-local-pending-owner/);
 assert.match(receiptScript,/cross_product_import=NOT_QUALIFIED/);
});

test("installed IWXA consumer receipt counts real archive works and rejects changed content",async()=>{
 const snapshot=desktopLoadPortfolio();
 snapshot.projects[0].items.push({...snapshot.projects[0].items[0],
  id:"load-work-added-from-gui",title:"Work added by GUI qualification"});
 const archive=await buildIwxaPortfolio(snapshot,{now:"2026-11-09T10:00:00.000Z"});
 const dir=mkdtempSync(join(tmpdir(),"atlas05-consumer-receipt-"));
 const path=join(dir,"actual.iwxa"),receipt=join(dir,"RECEIPT.txt");
 const script=fileURLToPath(new URL("../desktop/tests/atlas05-consumer-receipt.py",import.meta.url));
 const commit="a".repeat(40);
 const run=(input,output)=>spawnSync("python3",[script,input,output,commit],{encoding:"utf8"});
 try{
  writeFileSync(path,archive);
  const good=run(path,receipt);
  assert.equal(good.status,0,good.stderr+" "+good.stdout);
  const content=readFileSync(receipt,"utf8");
  assert.match(content,/^data=synthetic fixture: 120 projects and 1201 works$/m);
  assert.match(content,/^projects=120$/m);
  assert.match(content,/^works=1201$/m);
  assert.match(content,/^portfolio_revision=0$/m);
  assert.match(content,/^cross_product_import=NOT_QUALIFIED$/m);
  assert.match(content,new RegExp("^sha256="+createHash("sha256").update(archive).digest("hex")+"$","m"));
  const files=unzipSync(archive);
  files["content/objects.ndjson"]=strToU8(strFromU8(files["content/objects.ndjson"]).replace("Work 0-0","Tampered 0-0"));
  const tampered=join(dir,"tampered.iwxa"),invalidReceipt=join(dir,"INVALID.txt");
  writeFileSync(tampered,zipSync(files,{level:0}));
  const bad=run(tampered,invalidReceipt);
  assert.notEqual(bad.status,0,"Payload tampering must not produce a successful receipt");
  assert.match(bad.stderr,/ATLAS05_IWXA_CONSUMER_SAMPLE_HOLD/);
  assert.equal(existsSync(invalidReceipt),false);
 }finally{rmSync(dir,{recursive:true,force:true})}
});


test("Center 0.3 IWXA source consumer is pinned, checks real installed archive, and preserves owner authority",()=>{
 const flow=readFileSync(new URL("../.github/workflows/atlas-0-2-1-branding.yml",import.meta.url),"utf8");
 const consumer=readFileSync(new URL("atlas05-center-iwxa-consumer.mjs",import.meta.url),"utf8");
 assert.match(flow,/node tests\/atlas05-center-iwxa-consumer\.mjs "\$env:RUNNER_TEMP\/atlas05-human-portfolio\.iwxa"/);
 assert.match(flow,/ref: 0fad3fb13245b87fefc54ddc5fdf3835004d23c0/);
 assert.match(flow,/ref: 0de3b6058526021aeecee6f445acf89b956d10c9/);
 assert.match(flow,/working-directory: center-public\/vendor\/atlas\/desktop/);
 assert.match(consumer,/from "\.\.\/center-public\/src\/atlas-integration\.mjs"/);
 assert.match(consumer,/ATLAS05_CENTER_IWXA_SOURCE_CONSUMER_PASS/);
 assert.match(consumer,/from "\.\.\/center-public\/src\/atlas-file-import\.mjs"/);
 assert.match(consumer,/PINNED_CENTER_SOURCE/);
 assert.match(consumer,/selectAtlasReferenceSource\(null,localCenterView,"native"\)/);
 assert.match(consumer,/0fad3fb13245b87fefc54ddc5fdf3835004d23c0/);
 assert.match(consumer,/ATLAS_SOURCE_IWXA_INVALID/);
 assert.match(consumer,/t3Authority:"NOT_GRANTED"/);
});

test("IWXA retains the dated forecast observation and explicit remaining inputs in the original project",async()=>{
 const a=createProject(empty(),{name:"Execution history"}),w=createItem(a.state,a.id,{title:"Installation"});
 const s=editProject(w.state,a.id,{startDate:"2026-12-01",dueDate:"2026-12-10"});
 const options={asOf:"2026-12-05",remaining:[{workId:w.id,days:3}]};
 const saved=captureExecutionAssessment(s,a.id,options,forecastProjectExecution(s,a.id,options),"2026-12-05T10:00:00.000Z");
 const archive=await buildIwxaPortfolio(saved.state,{now:"2026-12-05T10:01:00.000Z"});
 const opened=await readIwxaPortfolio(archive);
 assert.equal(serialize(opened.snapshot),serialize(saved.state));
 assert.deepEqual(opened.snapshot.projects[0].executionAssessments,[saved.record]);
});

test("IWXA retains both entered Work facts and historical before/after values from one review",async()=>{
 const a=createProject(empty(),{name:"Daily execution review"}),w=createItem(a.state,a.id,{title:"Installation"});
 const s=editProject(w.state,a.id,{startDate:"2026-12-01",dueDate:"2026-12-10"});
 const facts=[{workId:w.id,state:"in_progress",actualStartDate:"2026-12-05",actualFinishDate:null}];
 const options={asOf:"2026-12-05",remaining:[{workId:w.id,days:3}]};
 const preview=reviewExecutionFacts(s,a.id,options.asOf,facts),result=forecastProjectExecution(preview,a.id,options);
 const saved=captureExecutionReview(s,a.id,options,result,facts,"2026-12-05T10:00:00.000Z");
 const archive=await buildIwxaPortfolio(saved.state,{now:"2026-12-05T10:01:00.000Z"});
 const opened=await readIwxaPortfolio(archive);
 assert.equal(serialize(opened.snapshot),serialize(saved.state));
 assert.deepEqual(opened.snapshot.projects[0].executionAssessments[0].factReview,saved.record.factReview);
 assert.equal(opened.snapshot.projects[0].items[0].actualStartDate,"2026-12-05");
});

test("Existing IWXA carrier preserves explicit weekly commitments and the original work",async()=>{
 const p=createProject(empty(),{name:"Проект недели"});let s=editProject(p.state,p.id,{status:"active",startDate:"2026-12-07"});
 const w=createItem(s,p.id,{title:"Монтаж",assignee:"Бригада"});s=w.state;
 const got=captureWeeklyCommitments(s,{sourceRevision:s.revision,weekStart:"2026-12-07",asOf:"2026-12-07",
  recordedAt:"2026-12-07T12:00:00.000Z",entries:[{projectId:p.id,workId:w.id,agreedFinish:"2026-12-11",expectedResult:"Смонтированный узел"}]});
 const archive=await buildIwxaPortfolio(got.state,{now:"2026-12-07T12:00:00.000Z"});
 const raw=JSON.parse(strFromU8(unzipSync(archive)["content/objects.ndjson"]).trim()).data.snapshot;
 assert.deepEqual(raw.projects[0].weeklyCommitments,got.state.projects[0].weeklyCommitments);
 assert.deepEqual(raw.projects[0].items,s.projects[0].items);
 assert.equal(serialize((await readIwxaPortfolio(archive)).snapshot),serialize(got.state));
});

test("IWXA preserves original commitment, recorded cause and exact later successor in one project",async()=>{
 const p=createProject(empty(),{name:"Разбор недели"});let s=editProject(p.state,p.id,{status:"active",startDate:"2026-12-07"});
 const w=createItem(s,p.id,{title:"Монтаж",assignee:"Бригада"});s=w.state;
 const original=captureWeeklyCommitments(s,{sourceRevision:s.revision,weekStart:"2026-12-07",asOf:"2026-12-07",
  recordedAt:"2026-12-07T12:00:00.000Z",entries:[{projectId:p.id,workId:w.id,agreedFinish:"2026-12-11",expectedResult:"Смонтированный узел"}]});
 const result=captureWeeklyReview(original.state,{projectId:p.id,commitmentId:original.records[0].record.id,sourceRevision:original.state.revision,
  asOf:"2026-12-12",recordedAt:"2026-12-12T12:00:00.000Z",details:{cause:"supply",explanation:"Нет детали",action:"Получить деталь"},
  transferFinish:"2026-12-18"});
 const archive=await buildIwxaPortfolio(result.state,{now:"2026-12-12T12:00:00.000Z"});
 const raw=JSON.parse(strFromU8(unzipSync(archive)["content/objects.ndjson"]).trim()).data.snapshot;
 assert.deepEqual(raw.projects[0].weeklyCommitmentReviews,[result.review]);
 assert.deepEqual(raw.projects[0].weeklyCommitments,[original.records[0].record,result.successor]);
 assert.equal(serialize((await readIwxaPortfolio(archive)).snapshot),serialize(result.state));
});

test("IWXA preserves weekly review cause, ordinary change decision and linked Work",async()=>{
 const p=createProject(empty(),{name:"Поставка"});let s=editProject(p.state,p.id,{status:"active",startDate:"2026-12-07"});
 const w=createItem(s,p.id,{title:"Монтаж",assignee:"Бригада"});s=w.state;
 const original=captureWeeklyCommitments(s,{sourceRevision:s.revision,weekStart:"2026-12-07",asOf:"2026-12-07",
  recordedAt:"2026-12-07T12:00:00.000Z",entries:[{projectId:p.id,workId:w.id,agreedFinish:"2026-12-11",expectedResult:"Готовый узел"}]});
 const reviewed=captureWeeklyReview(original.state,{sourceRevision:original.state.revision,projectId:p.id,
  commitmentId:original.records[0].record.id,asOf:"2026-12-12",recordedAt:"2026-12-12T12:00:00.000Z",
  details:{cause:"supply",explanation:"Нет детали",action:"Получить деталь"}});
 const made=planChange(reviewed.state,p.id,{title:"Получить деталь",causeKey:weeklyReviewCauseKey(reviewed.review.id)});
 s=decideChange(made.state,p.id,made.id,{status:"approved",rationale:"Проверено"}).state;
 s=createItem(s,p.id,{title:"Получить деталь",changeId:made.id}).state;
 const archive=await buildIwxaPortfolio(s,{now:"2026-12-12T12:00:00.000Z"});
 const imported=(await readIwxaPortfolio(archive)).snapshot;
 assert.equal(serialize(imported),serialize(s));
 assert.equal(imported.projects[0].changes[0].weeklyReviewId,reviewed.review.id);
 assert.equal(imported.projects[0].changes[0].causeKey,undefined);
 assert.equal(imported.projects[0].items[1].changeId,made.id);
});
