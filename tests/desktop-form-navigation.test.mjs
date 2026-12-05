import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const ui=readFileSync(new URL("../desktop/src/main.tsx",import.meta.url),"utf8");

test("all project, tab and editor navigation preserves unapplied forms",()=>{
 assert.match(ui,/const requireClosedForm=\(allowExecutionFacts=false,allowWeekly=false\)=>/);
 assert.match(ui,/if\(executionFactsPendingRef.current&&!allowExecutionFacts\)/);
 assert.match(ui,/if\(weeklyPendingRef.current&&!allowWeekly\)/);
 assert.match(ui,/if\(!editorOpenRef\.current\)return true/);
 assert.match(ui,/const selectProject=\(id:string\|null,afterSubmit=false\)=>\{\s*if\(!afterSubmit&&!requireClosedForm\(\)\)return/);
 assert.match(ui,/const openEditor=\(action:string,projectId\?:string,fromInspector=false\)=>\{\s*if\(!requireClosedForm\(\)\|\|busyRef\.current\)return/);
 assert.match(ui,/const openEditorFor=\(projectId:string,action:string,comparison:any=null\)=>\{\s*if\(!requireClosedForm\(\)\|\|busyRef\.current\)return/);
 assert.match(ui,/const view=\(tabId:Tab\)=>\{\s*if\(!requireClosedForm\(\)\)return/);
 assert.match(ui,/if\(result\.projectId\)selectProject\(result\.projectId,true\)/);
 assert.match(ui,/<nav className="tabbar atlas-compact-tabs" aria-label="Представления проекта">/);
 assert.match(ui,/tabs\.filter\(t=>primaryTabKeys\.includes\(t\.key\)\)\.map\(t=><button key=\{t\.key\}/);
 assert.match(ui,/tabs\.filter\(t=>!primaryTabKeys\.includes\(t\.key\)\)\.map\(t=><button key=\{t\.key\}/);
 assert.match(ui,/filtered\.slice\(0,sidebarLimit\)\.map\(\(p:any\)=><button key=\{p\.id\}/);
 assert.doesNotMatch(ui,/<button disabled=\{!!editor\} key=\{(?:t|p)\.key\}/);
});

test("native import, export and background mutations cannot discard an open form",()=>{
 assert.match(ui,/const importJson=async\(\)=>\{\s*if\(!requireClosedForm\(\)\|\|busyRef\.current\|\|!ready\)return/);
 assert.match(ui,/const exportJson=async\(mode:"backup"\|"center"="backup"\)=>\{\s*if\(!requireClosedForm\(\)\|\|busyRef\.current\|\|!ready\)return/);
 assert.match(ui,/latestSnapshot\.current!==startedWith\|\|dirtyRef\.current\|\|editorOpenRef\.current/g);
 assert.match(ui,/const syncPublic=async\(source\?:\{projectId:string;sourceId:string\}\)=>\{\s*if\(!requireClosedForm\(\)\|\|busyRef\.current\)return/);
 for(const name of ["applyAmendment","removeAmendment","quickWork"]) {
  const span=ui.slice(ui.indexOf(" const "+name+"="),ui.indexOf("};",ui.indexOf(" const "+name+"=")));
  assert.match(span,/requireClosedForm\(\)/,name+" must protect the open editor");
 }
 assert.match(ui,/const importIwxa=async\(\)=>\{\s*if\(!requireClosedForm\(\)\|\|busyRef\.current\|\|!ready\)return/);
 assert.match(ui,/disabled=\{busy\|\|!!editor\|\|pendingImport!==null\}>Открыть архив \.iwxa/);
 assert.match(ui,/disabled=\{busy\|\|!!editor\|\|pendingImport!==null\}>Открыть копию JSON/);
 assert.match(ui,/const exportIwxa=async\(\)=>\{\s*if\(!requireClosedForm\(\)\|\|busyRef\.current\|\|!ready\)return/);
 assert.match(ui,/disabled=\{busy\|\|dirty\|\|!!editor\|\|!persisted\}>Сохранить архив \.iwxa/);
 assert.match(ui,/disabled=\{busy\|\|dirty\|\|!!editor\|\|!persisted\}>Сохранить копию JSON/);
 assert.match(ui,/disabled=\{!!editor\} className="icon-button inspector-button"/);
 assert.match(ui,/useState\(\(\)=>!host&&window\.innerWidth>1220\)/);
 assert.match(ui,/aria-label=\{inspector\?"Скрыть инспектор":"Показать инспектор"\}/);
});

test("JSON preview guards a draft until human approval and native generation recheck",()=>{
 assert.match(ui,/setPendingImport\(\{snapshot:next,originalRevision,summary,startedWith,expectedGeneration:generation,format:"json"\}\)/);
 assert.match(ui,/format:"iwxa"/);
 assert.match(ui,/const applyPendingImport=async\(mode:"replace"\|"add"="replace"\)=>/);
 assert.match(ui,/if\(mode==="add"&&!candidate\.addition\)return/);
 assert.match(ui,/mutate\(candidate\.addition\.snapshot/);
 assert.match(ui,/head\.needsConfirmation\|\|head\.generation!==candidate\.expectedGeneration/);
 assert.match(ui,/latestSnapshot\.current!==candidate\.startedWith/);
 assert.match(ui,/mutate\(candidate\.snapshot/);
 assert.match(ui,/selectProject\(null,true\)/);
 assert.match(ui,/if\(pendingImportOpenRef\.current\)/);
 assert.match(ui,/if\(pendingImport!==null\)/);
 assert.match(ui,/aria-labelledby="atlas-import-preview-title"/);
 assert.match(ui,/Заменить портфель в черновике/);
 assert.match(ui,/Отменить импорт/);
 assert.doesNotMatch(ui,/confirmAction\("Заменить текущий портфель импортированным JSON/);
});


test("R3 keyboard and sidebar navigation allow untouched forms, block changed fields",()=>{
 assert.match(ui,/if\(!editorDirtyRef\.current\)\{\s*const returnToPreview=inspectorEditorReturnRef\.current&&!embedded;\s*inspectorEditorReturnRef\.current=false;\s*setEditor\(null\);\s*if\(!returnToPreview&&\(embedded\|\|window\.innerWidth<=1220\)\)setInspector\(false\);\s*return true;/);
 const handlers=ui.slice(ui.indexOf(" const key=(event:KeyboardEvent)=>"),ui.indexOf('window.addEventListener("keydown",key)'));
 assert.equal((handlers.match(/if\(!requireClosedForm\(\)\)return/g)||[]).length,3);
 assert.doesNotMatch(handlers,/if\(editorOpenRef\.current\)\{issue\(Error\("Сначала примените или закройте/);
 assert.match(ui,/const goPortfolio=\(\)=>\{\s*if\(!requireClosedForm\(\)\)return;\s*selectProject\(null\)/);
 assert.match(ui,/onClick=\{embedded\?\(\)=>selectProject\(null\):goPortfolio\}/);
 assert.match(ui,/const goHome=\(\)=>\{\s*if\(!requireClosedForm\(\)\)return/);
});

test("R3 compact Windows layout exposes an inspector drawer without covering startup workspace",()=>{
 const css=readFileSync(new URL("../desktop/src/style.css",import.meta.url),"utf8");
 assert.match(css,/@media\(max-width:1220px\)/);
 assert.match(css,/\.app-shell \.inspector\{display:block;position:fixed/);
 assert.doesNotMatch(css,/\.app-shell\.editor-active \.inspector\{display:block/);
 assert.match(ui,/window\.innerWidth>1220/);
 assert.match(ui,/aria-label="Скрыть инспектор"/);
});

test("Escape is scoped to an open editor and does not consume fullscreen graph Escape",()=>{
 assert.match(ui,/if\(event\.key==="Escape"&&editorOpenRef\.current\)\{event\.preventDefault\(\);cancelEditor\(\);return\}/);
 assert.doesNotMatch(ui,/if\(event\.key==="Escape"\)\{event\.preventDefault\(\);cancelEditor\(\);return\}/);
});

test("review queue opens its associated forecast instead of leaving user to locate a change",()=>{
 assert.match(ui,/const openProjectTab=\(id:string,tabId:Tab,changeId:string\|null=null\)=>/);
 assert.match(ui,/if\(tabId==="changes"&&changeId\)\{\s*setForecastId\(changeId\);\s*setChangeJump\(\{projectId:id,changeId\}\);\s*\}/);
 assert.match(ui,/openProjectTab\(r\.projectId,"changes",r\.proposal\?\.id\|\|null\)/);
 assert.match(ui,/Показать сценарий плана/);
 assert.match(ui,/canApply=\{\["approved","in_progress"\]\.includes\(c\.status\)\}/);
});


test("Long edit forms keep Save/Cancel fixed and fields independently scrollable in installed Windows",()=>{
 const css=readFileSync(new URL("../desktop/src/style.css",import.meta.url),"utf8");
 assert.match(ui,/className=\{"inspector"\+\(editor\?" atlas-inspector-editing":""\)\}/);
 assert.match(ui,/<div className="atlas-editor-fields" role="region" aria-label="Поля редактора" tabIndex=\{0\}>/);
 const start=ui.indexOf('<div className="atlas-editor-fields"');
 const fields=ui.indexOf('{editor.spec.fields.map((f,index)=>',start);
 const end=ui.indexOf('<div className="form-footer">',fields);
 assert.ok(start>0&&fields>start&&end>fields);
 assert.match(ui.slice(fields,end),/<\/div>/);
 assert.match(css,/\.app-shell \.inspector\.atlas-inspector-editing\{\s*display:flex;flex-direction:column;overflow:hidden;padding-bottom:35px/);
 assert.match(css,/\.editor-panel form\{display:flex;flex-direction:column;flex:1 1 auto;min-height:0/);
 assert.match(css,/\.editor-panel \.atlas-editor-fields\{[\s\S]*?overflow-y:auto;overscroll-behavior:contain/);
 assert.match(css,/\.editor-panel \.form-footer\{flex:0 0 auto;position:relative;bottom:auto;margin-top:0/);
 // Do not lose the original explicit commit boundary or a form's dirty guard.
 assert.match(ui,/onDirtyChange\(editor\.spec\.fields\.some\(f=>String\(f\.value\?\?""\)!==\(next\[f\.name\]\?\?""\)\)\)/);
 assert.match(ui,/event\.currentTarget\.requestSubmit\(\)/);
});
