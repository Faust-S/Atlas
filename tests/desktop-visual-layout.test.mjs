import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ganttViewport,dependencyDiagram,ganttFocusOffset,ganttRowPage} from '../desktop/src/visual-layout.mjs';
const rows=[
 {id:'A',title:'A',state:'done',critical:true,earlyStart:0,earlyFinish:3,durationDays:3,floatDays:0,predecessors:[]},
 {id:'B',title:'B',state:'todo',critical:false,earlyStart:0,earlyFinish:2,durationDays:2,floatDays:1,predecessors:[]},
 {id:'C',title:'C',state:'blocked',critical:true,earlyStart:3,earlyFinish:7,durationDays:4,floatDays:0,blockedBy:['A'],predecessors:['A','B']},
 {id:'D',title:'D',state:'todo',critical:true,earlyStart:7,earlyFinish:7,durationDays:0,floatDays:0,predecessors:['C']}
];
const schedule={durationDays:7,rows};
test('calendar Gantt follows original CPM without inventing progress',()=>{
 const original=JSON.stringify(schedule);
 const view=ganttViewport(schedule,{startDate:'2026-11-01',dueDate:'2026-11-06'});
 assert.equal(view.rows[2].dateStart,'2026-11-04');
 assert.equal(view.rows[2].dateFinish,'2026-11-08');
 assert.equal(view.deadline.day,5);
 assert.equal(view.rows[3].isMilestone,true);
 assert.equal(view.rows[3].leftPct,100);
 assert.equal(JSON.stringify(schedule),original);
});
test('relative Gantt zoom clips spans and clamps navigation',()=>{
 const view=ganttViewport({rows:[{id:'X',earlyStart:40,earlyFinish:80,durationDays:40}],durationDays:150},
  {scale:'30',offset:44,dueDate:'2026-11-01'});
 assert.equal(view.dated,false);
 assert.equal(view.from,44);
 assert.equal(view.until,74);
 assert.equal(view.rows[0].leftPct,0);
 assert.equal(view.rows[0].widthPct,100);
 assert.equal(view.deadline,null);
 assert.match(view.windowLabel,/День 44/);
 assert.equal(ganttViewport({rows:[],durationDays:150},{scale:'90',offset:999}).from,60);
});
test('zoomed Gantt selects the current work window instead of offscreen first rows',()=>{
 const long={durationDays:300,rows:Array.from({length:210},(_,i)=>({
  id:'task-'+i,title:'Work '+i,earlyStart:i,earlyFinish:i+1
 }))};
 const window=ganttViewport(long,{scale:'30',offset:170});
 assert.equal(window.rows[0].visible,false);
 assert.equal(window.rows[170].visible,true);
 assert.equal(window.rows.filter(row=>row.visible).length,30);
 const ui=readFileSync(new URL('../desktop/src/ProjectVisuals.tsx',import.meta.url),'utf8');
 assert.match(ui,/const inWindow=matching\.filter\(\(r:any\)=>r\.visible\)/);
 assert.match(ui,/scale==='fit'\?matching:inWindow/);
 assert.match(ui,/Перейти к ближайшей работе/);
 assert.match(ui,/const focusMatch=\(index:number\)=>/);
 assert.match(ui,/ganttFocusOffset\(schedule,row\.id,targetScale\)/);
 assert.match(ui,/Показать на шкале/);
});
test('Gantt search jumps to real work at zoom and near schedule end',()=>{
 const schedule={durationDays:240,rows:Array.from({length:240},(_,i)=>({id:'w-'+i,title:'Work '+i,earlyStart:i,earlyFinish:i+1}))};
 const before=JSON.stringify(schedule);
 assert.equal(ganttFocusOffset(schedule,'w-170','30'),164);
 assert.equal(ganttFocusOffset(schedule,'w-170','90'),150);
 assert.equal(ganttFocusOffset(schedule,'w-0','30'),0);
 assert.equal(ganttFocusOffset(schedule,'w-239','30'),210);
 assert.equal(ganttViewport(schedule,{scale:'30',offset:ganttFocusOffset(schedule,'w-170','30')}).rows[170].visible,true);
 assert.throws(()=>ganttFocusOffset(schedule,'missing','30'),/not found/);
 assert.throws(()=>ganttFocusOffset(schedule,'w-170','fit'),/Unsupported/);
 assert.equal(JSON.stringify(schedule),before);
});
test('dependency layout follows DAG and highlights critical links only',()=>{
 const graph=dependencyDiagram(schedule);
 assert.equal(graph.nodes.length,4);
 assert.equal(graph.edges.length,3);
 assert.ok(graph.nodes.find(x=>x.id==='C').x>graph.nodes.find(x=>x.id==='A').x);
 assert.ok(graph.nodes.find(x=>x.id==='D').x>graph.nodes.find(x=>x.id==='C').x);
 assert.equal(graph.edges.find(e=>e.from==='B'&&e.to==='C').critical,false);
 assert.equal(graph.edges.find(e=>e.from==='C'&&e.to==='D').critical,true);
 assert.ok(graph.edges.every(e=>/^M \d+/.test(e.path)));
});
test('large graph limits display but focus keeps a local DAG neighborhood',()=>{
 const many=[];
 for(let i=0;i<160;i++)many.push({id:String(i),title:'Work '+i,critical:false,
  earlyStart:i,earlyFinish:i+1,predecessors:i?[String(i-1)]:[]});
 const first=dependencyDiagram({rows:many},{limit:20});
 assert.equal(first.shown,20);assert.equal(first.total,160);assert.equal(first.partial,true);
 const focused=dependencyDiagram({rows:many},{limit:20,focusId:'100'});
 assert.equal(focused.shown,5);
 assert.deepEqual(new Set(focused.nodes.map(n=>n.id)),new Set(['98','99','100','101','102']));
 assert.equal(focused.edges.length,4);
});
test('empty portfolio and zero-day schedule can render without invented dates',()=>{
 assert.deepEqual(dependencyDiagram({rows:[]}).nodes,[]);
 const value=ganttViewport({rows:[],durationDays:0});
 assert.equal(value.days,1);assert.equal(value.visibleCount,0);
});

test('desktop workbench actually mounts existing Gantt/DAG and preserves real editing actions',()=>{
 const entry=readFileSync(new URL('../desktop/src/main.tsx',import.meta.url),'utf8');
 const component=readFileSync(new URL('../desktop/src/ProjectVisuals.tsx',import.meta.url),'utf8');
 assert.match(entry,/import\s*\{ProjectGantt,ProjectDependencyDiagram(?:,PortfolioNetworkMap)?\}\s*from\s*["']\.\/ProjectVisuals["']/);
 assert.match(entry,/tab==="timeline"[\s\S]*?<ProjectGantt/);
 assert.match(entry,/tab==="graph"[\s\S]*?<ProjectDependencyDiagram/);
 assert.match(entry,/onEditDates=\{\(\)=>openEditor\("dates"\)\}/);
 assert.match(entry,/onOpenWork=\{id=>openEditor\("work:"\+id\)\}/);
 assert.match(component,/onEditDates:\(\)=>void/);
 assert.match(component,/projectStatus==='paused'\|\|projectStatus==='cancelled'/);
 assert.match(component,/Пока проект приостановлен или отменён, эти даты нельзя считать действующими сроками выполнения/);
 assert.doesNotMatch(component,/исходный календарный план CPM/);
 assert.match(entry,/projectStatus=\{project.status\}/);
 assert.match(entry,/unavailableOrigins=\{projected\?\.unavailableOrigins\|\|\[\]\}/);
 assert.match(entry,/onOpenProject=\{id=>selectProject\(id\)\}/);
 assert.match(component,/unavailableOrigins\.slice\(0,5\)\.map/);
 assert.match(component,/Поставка этого проекта не имеет расчётной даты/);
 assert.match(component,/onClick=\{\(\)=>\{setExpanded\(false\);onOpenProject\(origin.id\)\}\}/);
 assert.match(component,/onClick=\{\(\)=>\{setExpanded\(false\);onEditDates\(\)\}\}/);
 assert.match(entry,/getCurrentWindow\(\)\.setTitle\("IWXA Atlas — "/);
 assert.match(entry,/\[native,embedded,ready,project\?\.name,tab,editor\?\.spec\.title,dirty,savedRefPreview\?\.label\]/);
 assert.match(entry,/Форма: /);
 assert.match(entry,/Не сохранено/);
 assert.match(entry,/Digit1:"work",Digit2:"timeline",Digit3:"graph"/);
 assert.match(entry,/openEditor\(code==="KeyN"\?"item":"dep"\)/);
 assert.match(entry,/code==="KeyL"&&project\.items\.length<2/);
 assert.match(entry,/title="Ctrl\+Shift\+N"/);
 assert.match(entry,/title="Ctrl\+Shift\+L"/);
 assert.match(entry,/reviewRows\.slice\(0,reviewLimit\)/);
 assert.match(entry,/sourceQueue\.rows\.slice\(0,sourceLimit\)/);
 assert.match(entry,/recheckRows\.slice\(0,recheckLimit\)/);
 assert.match(entry,/Показать ещё решения/);
 assert.match(entry,/Показать ещё источники/);
 assert.match(entry,/Показать ещё проверки/);
 assert.doesNotMatch(entry,/\.slice\(0,20\)\.map\(\(r:any,i:number\)=>/);
 assert.match(component,/ganttRowPage\(candidates,\{page:rowPage,focusId:ganttFocusId\}\)/);
 assert.match(component,/Следующие работы графика/);
 assert.match(component,/const displayed=pageView\.rows/);
 assert.doesNotMatch(component,/setVisibleLimit|Показать ещё 160 работ/);
 assert.doesNotMatch(entry,/className="graph-list"/);
 assert.doesNotMatch(entry,/className="timeline-line"/);
});

test("R3 impact preview exposes all affected projects, works and resources",()=>{
 const main=readFileSync(new URL("../desktop/src/main.tsx",import.meta.url),"utf8");
 const ui=readFileSync(new URL("../desktop/src/PlanAlternativesComparison.tsx",import.meta.url),"utf8");
 assert.match(main,/<AmendmentAnalysis key=\{changeId\} result=\{calculation.result\}\/>/);
 assert.match(ui,/result\.rows\.slice\(0,projects\)/);
 assert.match(ui,/result\.workRows\.slice\(0,works\)/);
 assert.match(ui,/result\.resourceRows\.slice\(0,resources\)/);
 assert.match(ui,/Ещё проекты/);
 assert.match(ui,/Ещё работы/);
 assert.match(ui,/Ещё ресурсы/);
 assert.match(ui,/result\.rows\.length/);
});

test("R4 plan amendments show concrete before/after changes and allow removal before approval",()=>{
 const ui=readFileSync(new URL("../desktop/src/main.tsx",import.meta.url),"utf8");
 assert.match(ui,/c\.planAmendments\.map\(\(a:any,i:number\)=>/);
 assert.match(ui,/const key=planAmendmentKey\(a\)/);
 assert.match(ui,/removeAmendment\(c\.id,key\)/);
 assert.match(ui,/\["proposed","deferred"\]\.includes\(c\.status\)&&!c\.planAppliedAt/);
 assert.match(ui,/if\(!confirmAction\("Убрать выбранную корректировку/);
 assert.match(ui,/Применить утверждённый план/);
});

test("R3 fullscreen workspace remains within the installed window and supports Escape",()=>{
 const ts=readFileSync(new URL("../desktop/src/ProjectVisuals.tsx",import.meta.url),"utf8");
 const css=readFileSync(new URL("../desktop/src/style.css",import.meta.url),"utf8");
 assert.match(ts,/Развернуть график/);
 assert.match(ts,/Свернуть график/);
 assert.match(ts,/Развернуть граф/);
 assert.match(ts,/Свернуть граф/);
 assert.match(ts,/aria-expanded=\{expanded\}/);
 assert.match(ts,/role=\{expanded\?'dialog':undefined\}/);
 assert.match(ts,/if\(event\.key==='Escape'\)/);
 assert.equal((ts.match(/onKeyDown=\{expandedChart\.keyDown\}/g)||[]).length,2);
 assert.match(ts,/sibling\.inert=true;changed\.push\(sibling\)/);
 assert.match(ts,/for\(const node of changed\)node\.inert=false/);
 assert.match(ts,/opener\.current\?\.focus\(\{preventScroll:true\}\)/);
 assert.match(css,/\.atlas-gantt-panel\.is-expanded,\.atlas-dag-panel\.is-expanded/);
 assert.match(css,/position:fixed;inset:10px;z-index:900/);
 assert.match(css,/\.atlas-dag-panel\.is-expanded \.atlas-dependency-scroll/);
});

test("fullscreen views release overlay before invoking project/work editors",()=>{
 const ts=readFileSync(new URL("../desktop/src/ProjectVisuals.tsx",import.meta.url),"utf8");
 assert.match(ts,/onClick=\{\(\)=>\{setExpanded\(false\);onEditDates\(\)\}\}/);
 assert.match(ts,/onClick=\{\(\)=>\{setExpanded\(false\);onOpenProject\(origin\.id\)\}\}/);
 assert.equal((ts.match(/setExpanded\(false\);onOpenWork\(row\.id\)/g)||[]).length,3,
  "Gantt and optional preview each release fullscreen before opening a work");
 assert.match(ts,/Сценарий: рабочая неделя/);
 assert.match(ts,/previewOperationCalendars/);
 assert.match(ts,/setExpanded\(false\);onOpenWork\(node\.id\)/);
});

test('working-week preview puts the result first, supports full work search, and never edits Store',()=>{
 const ts=readFileSync(new URL('../desktop/src/ProjectVisuals.tsx',import.meta.url),'utf8');
 const block=ts.slice(ts.indexOf('id="atlas-working-week-preview"'),ts.indexOf('<div className="atlas-gantt-key"'));
 assert.ok(block.includes('workingPanelRef')&&ts.includes('scrollIntoView'),
  'The scenario must scroll into the native workspace viewport on opening');
 assert.ok(block.indexOf('atlas-working-scenario-summary')<block.indexOf('Исключить даты'),
  'Date comparison must be before the controls in small Windows views');
 assert.match(block,/Первый рабочий день:/);
 assert.match(block,/aria-label="Поиск по работам календарного сценария"/);
 assert.match(block,/Все работы \(/);
 assert.match(block,/Показать ещё работы/);
 assert.match(block,/aria-pressed=\{row\.durationMode==='elapsed_days'\}/);
 assert.match(block,/Без выходных/);
 assert.match(block,/ref=\{workingRowsRef\}/);
 assert.match(block,/setWorkingLastToggledId\(row\.id\)/);
 assert.match(block,/workingRowsRef\.current\?\.scrollTo\(\{top:0,behavior:'auto'\}\)/);
 assert.match(ts,/Number\(b\.id===workingLastToggledId\)-Number\(a\.id===workingLastToggledId\)/);
 assert.match(ts,/Number\(b\.durationMode==='elapsed_days'\)-Number\(a\.durationMode==='elapsed_days'\)/);
 assert.match(block,/Дополнительные рабочие даты/);
 assert.match(block,/aria-label="Закрыть календарный сценарий"/);
 assert.match(block,/setWorkingScenarioOpen\(false\);workingToggleRef\.current\?\.focus\(\)/);
 assert.match(ts,/ref=\{workingToggleRef\}/);
 const style=readFileSync(new URL('../desktop/src/style.css',import.meta.url),'utf8');
 assert.match(style,/\.atlas-working-scenario\{scroll-margin-top:146px\}/);
 assert.match(style,/\.atlas-working-scenario-footer\{position:sticky;bottom:0/);
 assert.match(ts,/setExpanded\(false\);onOpenWork\(row\.id\)/);
 assert.doesNotMatch(block,/nativeInvoke\(|\.save\(|localStorage|setData\(/,
  'A hypothetical calendar scenario must never write to authoritative storage');
});

test('Gantt exposes saved typed calendars through native project drafts without changing canonical CPM',()=>{
 const ui=readFileSync(new URL('../desktop/src/ProjectVisuals.tsx',import.meta.url),'utf8');
 const desktop=readFileSync(new URL('../desktop/src/main.tsx',import.meta.url),'utf8');
 const core=readFileSync(new URL('../src/core.mjs',import.meta.url),'utf8');
 assert.match(ui,/Сохранённые календарные варианты/);
 assert.match(ui,/Календари портфеля/);
 assert.match(ui,/Применить редакцию в сценарии/);
 assert.match(ui,/Добавить календарь в портфель/);
 assert.match(ui,/Создать новую редакцию календаря/);
 assert.match(ui,/Указание источника не означает официального утверждения/);
 assert.match(ui,/calendarBasis/);
 assert.match(ui,/libraryRulesMatch/);
 assert.match(ui,/onRecordWorkCalendar\(input,selectedLibrary/);
 const loader=ui.slice(ui.indexOf(' const applyCalendarRules='),ui.indexOf(' const applyLibraryCalendar='));
 assert.match(loader,/setWeekPreset\(/);
 assert.match(loader,/setCustomWeekdays\(/);
 assert.match(loader,/setNonWorkingDates\(/);
 assert.match(loader,/setExtraWorkingDates\(/);
 assert.doesNotMatch(loader,/applyCalendarRules\(draft\)/,
  'The shared calendar loader must never recurse into itself');
 const scenarioLoader=ui.slice(ui.indexOf(' const loadCalendarDraft='),ui.indexOf(' const saveCalendarDraft='));
 assert.match(scenarioLoader,/applyCalendarRules\(draft\)/);
 assert.match(scenarioLoader,/setCalendarBasis\(draft.calendarBasis\?\?null\)/);
 assert.match(desktop,/calendarLibrary=\{data.calendarLibrary\|\|\[\]\}/);
 assert.match(desktop,/createWorkCalendar\(source,record\)/);
 assert.match(desktop,/reviseWorkCalendar\(source,basis.id,basis.version,record\)/);
 assert.match(core,/export function createWorkCalendar\(/);
 assert.match(core,/export function reviseWorkCalendar\(/);
 assert.match(core,/export function workCalendarRevision\(/);
 assert.ok(ui.indexOf('className="atlas-working-scenario-saved"')<
  ui.indexOf('workingScenario.result?.available&&workingScenario.result.rows.length>0'),
  "Saved variants must appear before the long scrollable work list in compact Windows");
 const style=readFileSync(new URL('../desktop/src/style.css',import.meta.url),'utf8');
 assert.match(style,/\.atlas-working-scenario\{container-type:inline-size\}/);
 assert.match(style,/@container \(max-width:680px\)/);
 assert.match(style,/\.atlas-working-scenario-row>\.atlas-working-scenario-mode\{/);
 assert.match(style,/grid-column:2;grid-row:1/);
 assert.match(style,/@media \(min-width:681px\) and \(max-width:1080px\)/);
 assert.match(style,/\.atlas-working-scenario:has\(\.atlas-working-scenario-saved\[open\]\) \.atlas-working-scenario-footer\{/);
 assert.match(style,/position:static/);
 assert.match(ui,/Сохранить вариант в проект/);
 assert.match(ui,/Загрузить вариант/);
 assert.match(ui,/Удалить вариант из проекта/);
 assert.match(ui,/Подтвердить очистку недействительных ссылок/);
 assert.match(ui,/missingCalendarWorkRefs/);
 assert.match(ui,/onRepairCalendarDraft\(calendarDraftId\)/);
 assert.match(ui,/onSaveCalendarDraft\(\{/);
 assert.match(ui,/setCustomWeekdays\(\[\.\.\.draft.weekdays\]\)/);
 assert.match(ui,/additionalWorkingDates:calendar.additionalWorkingDates,modeByWork/);
 assert.match(ui,/Нажмите Ctrl\+S для записи на диск/);
 assert.match(desktop,/calendarDrafts=\{project.calendarDrafts\|\|\[\]\}/);
 assert.match(desktop,/upsertCalendarDraft\(latestSnapshot.current,project.id,draft\)/);
 assert.match(desktop,/removeCalendarDraft\(latestSnapshot.current,project.id,id\)/);
 assert.match(desktop,/resolveCalendarDraftMissingWorkRefs\(latestSnapshot.current,project.id,id\)/);
 assert.match(desktop,/confirmAction\("Удалить только недействительные ссылки календарного варианта\?/);
 assert.match(desktop,/mutate\(result.state,/);
 assert.match(core,/export function upsertCalendarDraft\(/);
 assert.match(core,/export function removeCalendarDraft\(/);
 assert.match(core,/export function missingCalendarDraftWorkIds\(/);
 assert.match(core,/export function resolveCalendarDraftMissingWorkRefs\(/);
 assert.equal(core.includes('export const SCHEMA="atlas.project/1"'),true);
 assert.doesNotMatch(core,/export const SCHEMA="atlas.project\/2"/);
 const panel=ui.slice(ui.indexOf('id="atlas-working-week-preview"'),
  ui.indexOf('<div className="atlas-gantt-key"'));
 assert.doesNotMatch(panel,/nativeInvoke\(|\.save\(|localStorage|setData\(/);
});

test('Gantt exposes dated work deadline overruns and can filter to the real affected work',()=>{
 const source={durationDays:4,rows:[
  {id:'on-time',title:'В срок',earlyStart:0,earlyFinish:2,dueDate:'2026-11-03',finishDate:'2026-11-03'},
  {id:'missed',title:'Позже срока',earlyStart:2,earlyFinish:4,dueDate:'2026-11-04',finishDate:'2026-11-05'},
  {id:'unknown',title:'Без календаря',earlyStart:1,earlyFinish:3,dueDate:'2026-11-03',finishDate:null}
 ]};
 const original=JSON.stringify(source);
 const view=ganttViewport(source,{startDate:'2026-11-01'});
 assert.deepEqual(view.rows.filter(r=>r.missedDeadline).map(r=>r.id),['missed']);
 assert.equal(view.rows.find(r=>r.id==='missed').dueDate,'2026-11-04');
 assert.equal(view.rows.find(r=>r.id==='unknown').missedDeadline,false);
 assert.equal(ganttViewport({...source,rows:source.rows.map(r=>({...r,finishDate:null}))},
  {startDate:null}).rows.some(r=>r.missedDeadline),false);
 assert.equal(JSON.stringify(source),original);
 const ui=readFileSync(new URL('../desktop/src/ProjectVisuals.tsx',import.meta.url),'utf8');
 assert.match(ui,/aria-label="Только работы позже контрольного срока"/);
 assert.ok(ui.includes('(!deadlineOnly||r.missedDeadline)'));
 assert.ok(ui.includes('Расчётный финиш позже срока {row.dueDate}'));
});

test('the project plan has plain-language navigation without exposing algorithm jargon',()=>{
 const chart=readFileSync(new URL('../desktop/src/ProjectVisuals.tsx',import.meta.url),'utf8');
 const home=readFileSync(new URL('../desktop/src/main.tsx',import.meta.url),'utf8');
 const installed=readFileSync(new URL('../desktop/tests/installed-atlas06-visual-scale.py',import.meta.url),'utf8');
 assert.match(chart,/<h2>График работ<\/h2>/);
 assert.match(chart,/Даты рассчитаны по связям работ/);
 assert.match(home,/Сроки рассчитаны по связям работ/);
 assert.doesNotMatch(chart,/<h2>План-график CPM<\/h2>/);
 assert.doesNotMatch(home,/>CPM по календарным дням/);
 assert.match(installed,/d\.wait_text\("График работ",35\)/);
});

test('the installed project Gantt explains paused plans and portfolio shifts without algorithm jargon',()=>{
 const chart=readFileSync(new URL('../desktop/src/ProjectVisuals.tsx',import.meta.url),'utf8');
 const main=readFileSync(new URL('../desktop/src/main.tsx',import.meta.url),'utf8');
 assert.match(chart,/Развёрнутый график работ/);
 assert.match(chart,/Пока проект приостановлен или отменён/);
 assert.match(chart,/Прогноз по портфелю: начало/);
 assert.match(chart,/Записанный план и даты проекта не изменены/);
 assert.match(main,/recordedStart=\{project\.startDate\|\|null\}/);
 assert.doesNotMatch(chart,/Развёрнутый график CPM/);
 assert.doesNotMatch(chart,/календарный план CPM/);
 assert.doesNotMatch(chart,/исходный CPM от планового старта/);
 assert.match(main,/Удалить связь между работами\? Atlas пересчитает график/);
 assert.match(main,/Изменение останется в черновике до сохранения/);
});

test('Atlas 0.10 shows Gantt work bars before optional scenario and legend',()=>{
 const ts=readFileSync(new URL('../desktop/src/ProjectVisuals.tsx',import.meta.url),'utf8');
 const css=readFileSync(new URL('../desktop/src/style.css',import.meta.url),'utf8');
 const installed=readFileSync(new URL('../desktop/tests/installed-atlas10-portfolio-forecast.py',import.meta.url),'utf8');
 const timeline=ts.indexOf('className="atlas-gantt-scroller"');
 const scenario=ts.indexOf('id="atlas-working-week-preview"');
 const legend=ts.indexOf('className="atlas-gantt-key"');
 assert.ok(scenario>0&&timeline>scenario&&legend>timeline,
  'Only an explicitly opened calendar scenario may precede Gantt bars');
 assert.match(ts,/workingScenarioOpen&&<section id="atlas-working-week-preview"/);
 assert.match(ts,/setWorkingScenarioOpen\(value=>!value\)/);
 assert.match(ts,/ref=\{workingToggleRef\}/);
 assert.match(ts,/aria-controls="atlas-working-week-preview"/);
 assert.match(ts,/scale!=='fit'&&<>/);
 assert.ok(ts.indexOf('ref={workingToggleRef}')<ts.indexOf('className="atlas-gantt-query"'),
  'Compact calendar/scenario controls precede search and avoid a third toolbar row');
 assert.match(css,/\.atlas-gantt-panel>\.atlas-gantt-scroller/);
 assert.match(css,/\.atlas-gantt-panel \.section-heading\{display:flex;align-items:center;justify-content:space-between;gap:5px;flex-wrap:nowrap;margin-bottom:4px\}/);
 assert.match(css,/\.atlas-gantt-panel \.section-heading \.button-row\{[\s\S]*justify-content:flex-end;gap:4px;margin-top:0/);
 assert.match(css,/\.atlas-gantt-panel \.atlas-gantt-row\{min-height:42px\}/);
 assert.match(installed,/for width,height in \(\(1024,710\),\(820,650\)\)/);
 assert.match(installed,/types=\{"Button"\},scroll=False/);
 assert.match(installed,/ATLAS10_INSTALLED_GANTT_FIRST_FOLD_PASS/);
});

test("Large Gantt bounds every page, keeps the exact simultaneous focus and reaches all Work",()=>{
 const schedule={durationDays:1,rows:Array.from({length:5000},(_,i)=>({id:"w"+i,title:"Simultaneous "+i,earlyStart:0,earlyFinish:1}))};
 const window=ganttViewport(schedule,{scale:"30"}),rows=window.rows.filter(r=>r.visible);
 assert.equal(rows.length,5000);
 const page=ganttRowPage(rows,{focusId:"w4999"});
 assert.equal(page.page,31);assert.equal(page.rows.length,40);
 assert.equal(page.rows.at(-1).id,"w4999");
 assert.equal(page.focusFound,true);assert.equal(page.total,5000);
 const all=[];
 for(let p=0;p<page.pages;p++){
  const next=ganttRowPage(rows,{page:p});assert.ok(next.rows.length<=160);all.push(...next.rows.map(r=>r.id));
 }
 assert.deepEqual(all,schedule.rows.map(r=>r.id));
 assert.equal(ganttRowPage(rows,{page:99}).page,31);
 assert.equal(ganttRowPage(rows,{page:3,focusId:"removed"}).page,3);
 assert.equal(ganttRowPage([],{page:3}).rows.length,0);
 assert.equal(ganttFocusOffset(schedule,"w4999","30"),0);
 assert.throws(()=>ganttRowPage(rows,{limit:161}));
 const ui=readFileSync(new URL("../desktop/src/ProjectVisuals.tsx",import.meta.url),"utf8");
 assert.match(ui,/ganttRowPage\(candidates,\{page:rowPage,focusId:ganttFocusId\}\)/);
 assert.match(ui,/focusedWorkButton\.current\.focus\(\{preventScroll:true\}\)/);
});

test("selecting a saved calendar or variant cannot overwrite it without loading its contents",()=>{
 const ui=readFileSync(new URL("../desktop/src/ProjectVisuals.tsx",import.meta.url),"utf8");
 assert.match(ui,/if\(libraryCalendarKey&&!canReviseLibrary\)/);
 assert.match(ui,/loadedLibraryContent===JSON\.stringify\(selectedLibrary\)/);
 assert.match(ui,/latestLibraryVersions\.get\(selectedLibrary.id\)===selectedLibrary.version/);
 assert.match(ui,/if\(!canSaveDraft\)/);
 assert.match(ui,/loadedDraftContent===JSON\.stringify\(selectedCalendarDraft\)/);
 assert.match(ui,/setCalendarDraftId\(event.target.value\);setLoadedDraftContent\(''\)/);
 assert.match(ui,/setLibraryCalendarKey\(event.target.value\);setLoadedLibraryContent\(''\)/);
});
