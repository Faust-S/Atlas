import React,{useEffect,useMemo,useRef,useState} from 'react';
import {dependencyDiagram,ganttViewport,ganttFocusOffset,ganttRowPage} from './visual-layout.mjs';
import {portfolioNetwork,portfolioNetworkContext} from '../../src/portfolio.mjs';
import {projectSourcePlanSearch,projectSourcePlanWorkContext,projectSourceFolderSearch} from '../../src/project-organization.mjs';
import {previewOperationCalendars} from '../../src/working-week-scenario.mjs';

type CPM={durationDays:number;rows:Array<{id:string;title:string;earlyStart:number;earlyFinish:number;durationDays:number;durationUnit?:'elapsed_days'|'working_days';critical:boolean;state:string;predecessors:string[];blockedBy:string[];floatDays:number;dueDate?:string|null;finishDate?:string|null}>};
type Mode='fit'|'30'|'90';
type CalendarBasis={id:string;version:number};
type WorkCalendarInput={name:string;weekdays:number[];excludedDates:string[];
 additionalWorkingDates:string[];source:{kind:'entered_by_user'|'document_reference';reference:string|null}};
type WorkCalendarRecord=WorkCalendarInput&CalendarBasis&{recordedAt:string};
type CalendarScenarioInput={id?:string;name:string;weekdays:number[];excludedDates:string[];
 additionalWorkingDates:string[];modeByWork:Record<string,'elapsed_days'|'working_days'>;
 calendarBasis?:CalendarBasis};
type SavedCalendarScenario=CalendarScenarioInput&{id:string;version:number;baseRevision:number};
const statusName:Record<string,string>={todo:'Запланировано',in_progress:'В работе',blocked:'Заблокировано',done:'Выполнено (заявлено)'};
const trim=(value:string,max=110)=>value.length>max?value.slice(0,max-1)+'…':value;
const ganttDurationLabel=(row:{durationDays:number;durationUnit?:string})=>
 row.durationDays+(row.durationUnit==='working_days'?' раб. дн.':' кал. дн.');

// Expanded charts keep their live view and scroll state, but must behave like
// the modal they advertise: background controls are inert and focus stays in it.
function useExpandedChart(expanded:boolean,setExpanded:(value:boolean)=>void){
 const panel=useRef<HTMLElement|null>(null);
 const opener=useRef<HTMLButtonElement|null>(null);
 useEffect(()=>{
  if(!expanded||!panel.current)return;
  const chart=panel.current;
  const root=chart.closest('.app-shell,.atlas-host-root');
  const changed:HTMLElement[]=[];
  if(root)for(let child:Element|null=chart;child&&child!==root;child=child.parentElement){
   for(const sibling of Array.from(child.parentElement?.children??[])){
    if(sibling!==child&&sibling instanceof HTMLElement&&!sibling.inert){
     sibling.inert=true;changed.push(sibling);
    }
   }
  }
  opener.current?.focus({preventScroll:true});
  return ()=>{for(const node of changed)node.inert=false};
 },[expanded]);
 const close=()=>{
  opener.current?.focus({preventScroll:true});
  setExpanded(false);
 };
 const keyDown=(event:React.KeyboardEvent<HTMLElement>)=>{
  if(!expanded||event.defaultPrevented)return;
  if(event.key==='Escape'){
   event.preventDefault();event.stopPropagation();close();return;
  }
  if(event.key!=='Tab')return;
  const stops=Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
   'button,input,select,textarea,a[href],summary,[tabindex]')).filter(el=>
    el.tabIndex>=0&&!el.matches(':disabled')&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden');
  const first=stops[0],last=stops.at(-1);
  if(event.shiftKey?event.target!==first:event.target!==last)return;
  event.preventDefault();
  (event.shiftKey?last:first)?.focus();
 };
 return {panel,opener,keyDown,close};
}

export function ProjectGantt({schedule,projectStart,recordedStart,projectDue,portfolioStart,shiftDays,projectStatus,unavailableOrigins,calendarDrafts,calendarLibrary,onRecordWorkCalendar,onSaveCalendarDraft,onRemoveCalendarDraft,onRepairCalendarDraft,onOpenWork,onOpenProject,onEditDates}:{
 schedule:CPM;projectStart:string|null;recordedStart:string|null;projectDue:string|null;portfolioStart:string|null;
 shiftDays:number|null;projectStatus:string;
 unavailableOrigins:Array<{id:string;name:string;status:string}>;
 calendarDrafts:SavedCalendarScenario[];
 calendarLibrary:WorkCalendarRecord[];
 onRecordWorkCalendar:(record:WorkCalendarInput,basis:CalendarBasis|null)=>WorkCalendarRecord|null;
 onSaveCalendarDraft:(draft:CalendarScenarioInput)=>SavedCalendarScenario|null;
 onRemoveCalendarDraft:(id:string)=>boolean;
 onRepairCalendarDraft:(id:string)=>number|null;
 onOpenWork:(id:string)=>void;onOpenProject:(id:string)=>void;onEditDates:()=>void
}){
 const [scale,setScale]=useState<Mode>('fit');
 const [offset,setOffset]=useState(0);
 const [query,setQuery]=useState('');
 const [matchIndex,setMatchIndex]=useState(0);
 const [criticalOnly,setCriticalOnly]=useState(false);
 const [deadlineOnly,setDeadlineOnly]=useState(false);
 const [rowPage,setRowPage]=useState(0);
 const [ganttFocusId,setGanttFocusId]=useState<string|null>(null);
 const [focusSerial,setFocusSerial]=useState(0);
 const focusedWorkButton=useRef<HTMLButtonElement|null>(null);
 const ganttScroller=useRef<HTMLDivElement|null>(null);
 const resetRowPage=()=>{setRowPage(0);setGanttFocusId(null)};
 const [expanded,setExpanded]=useState(false);
 const expandedChart=useExpandedChart(expanded,setExpanded);
 const [workingScenarioOpen,setWorkingScenarioOpen]=useState(false);
 const [weekPreset,setWeekPreset]=useState<'five'|'six'|'custom'>('five');
 const [customWeekdays,setCustomWeekdays]=useState<number[]>([1,2,3,4,5]);
 const [calendarDraftId,setCalendarDraftId]=useState('');
 const [loadedDraftContent,setLoadedDraftContent]=useState('');
 const [calendarDraftName,setCalendarDraftName]=useState('Рабочая неделя');
 const [libraryCalendarKey,setLibraryCalendarKey]=useState('');
 const [loadedLibraryContent,setLoadedLibraryContent]=useState('');
 const [libraryCalendarName,setLibraryCalendarName]=useState('Календарь организации');
 const [librarySourceKind,setLibrarySourceKind]=useState<'entered_by_user'|'document_reference'>('entered_by_user');
 const [librarySourceReference,setLibrarySourceReference]=useState('');
 const [calendarBasis,setCalendarBasis]=useState<CalendarBasis|null>(null);
 const [libraryFeedback,setLibraryFeedback]=useState('');
 const [calendarFeedback,setCalendarFeedback]=useState('');
 const [nonWorkingDates,setNonWorkingDates]=useState('');
 const [extraWorkingDates,setExtraWorkingDates]=useState('');
 const [continuousWorkIds,setContinuousWorkIds]=useState<Record<string,boolean>>({});
 const [workingLastToggledId,setWorkingLastToggledId]=useState<string|null>(null);
 const [workingQuery,setWorkingQuery]=useState('');
 const [workingShowAll,setWorkingShowAll]=useState(false);
 const [workingLimit,setWorkingLimit]=useState(12);
 const workingPanelRef=useRef<HTMLElement|null>(null);
 const workingRowsRef=useRef<HTMLDivElement|null>(null);
 useEffect(()=>{
  if(workingLastToggledId)workingRowsRef.current?.scrollTo({top:0,behavior:'auto'});
 },[workingLastToggledId,continuousWorkIds]);
 const workingToggleRef=useRef<HTMLButtonElement|null>(null);
 useEffect(()=>{
  if(workingScenarioOpen)workingPanelRef.current?.scrollIntoView({behavior:'auto',block:'start'});
 },[workingScenarioOpen]);
 const workingScenario=useMemo(()=>{
  if(!workingScenarioOpen)return {result:null as any,error:''};
  try{
   const holidays=nonWorkingDates.trim()?nonWorkingDates.split(/[,;\n]+/).map(x=>x.trim()).filter(Boolean):[];
   const additionalWorkingDates=extraWorkingDates.trim()?extraWorkingDates.split(/[,;\n]+/).map(x=>x.trim()).filter(Boolean):[];
   const validIds=new Set(schedule.rows.map(row=>row.id));
   const modeByWork=Object.fromEntries(Object.keys(continuousWorkIds)
    .filter(id=>continuousWorkIds[id]&&validIds.has(id))
    .map(id=>[id,'elapsed_days']));
   const result=previewOperationCalendars(schedule,{
    startDate:projectStart,weekdays:weekPreset==='five'?[1,2,3,4,5]:
     weekPreset==='six'?[1,2,3,4,5,6]:customWeekdays,
    holidays,additionalWorkingDates,defaultMode:'working_days',modeByWork
   });
   return {result,error:''};
  }catch(error){return {result:null as any,error:error instanceof Error?error.message:'Неверный рабочий календарь'};}
 },[schedule,projectStart,workingScenarioOpen,weekPreset,customWeekdays,nonWorkingDates,extraWorkingDates,continuousWorkIds]);
 const selectedLibrary=calendarLibrary.find(d=>d.id+'@'+d.version===libraryCalendarKey);
 const latestLibraryVersions=new Map<string,number>();
 for(const d of calendarLibrary){
  latestLibraryVersions.set(d.id,Math.max(d.version,latestLibraryVersions.get(d.id)||0));
 }
 // A history restore can reuse a nested version with different contents.
 const canReviseLibrary=Boolean(selectedLibrary&&loadedLibraryContent===JSON.stringify(selectedLibrary)&&
  latestLibraryVersions.get(selectedLibrary.id)===selectedLibrary.version);
 const applyCalendarRules=(draft:{weekdays:number[];excludedDates:string[];additionalWorkingDates:string[]})=>{
  const days=draft.weekdays.join(',');
  setWeekPreset(days==='1,2,3,4,5'?'five':days==='1,2,3,4,5,6'?'six':'custom');
  setCustomWeekdays([...draft.weekdays]);
  setNonWorkingDates(draft.excludedDates.join(', '));
  setExtraWorkingDates(draft.additionalWorkingDates.join(', '));
  setWorkingLimit(12);
 };
 const applyLibraryCalendar=()=>{
  if(!selectedLibrary){setLibraryFeedback('Выберите редакцию календаря.');return;}
  applyCalendarRules(selectedLibrary);
  setLoadedLibraryContent(JSON.stringify(selectedLibrary));
  setCalendarBasis({id:selectedLibrary.id,version:selectedLibrary.version});
  setLibraryCalendarName(selectedLibrary.name);
  setLibrarySourceKind(selectedLibrary.source.kind);
  setLibrarySourceReference(selectedLibrary.source.reference??'');
  setLibraryFeedback('Применена редакция '+selectedLibrary.version+' к сценарию. '+
    'Исходный план не изменён; запись в Store не выполнялась.');
 };
 const recordWorkCalendar=()=>{
  if(libraryCalendarKey&&!canReviseLibrary){
   setLibraryFeedback('Сначала примените последнюю редакцию календаря в сценарии.');return;
  }
  if(workingScenario.error||!workingScenario.result?.calendar){
   setLibraryFeedback('Исправьте календарные даты перед записью.');return;
  }
  const rules=workingScenario.result.calendar;
  const input:WorkCalendarInput={
   name:libraryCalendarName,weekdays:rules.weekdays,
   excludedDates:rules.excludedDates,additionalWorkingDates:rules.additionalWorkingDates,
   source:{kind:librarySourceKind,
    reference:librarySourceKind==='document_reference'?librarySourceReference:null}
  };
  const result=onRecordWorkCalendar(input,selectedLibrary?
   {id:selectedLibrary.id,version:selectedLibrary.version}:null);
  if(result){
   setLibraryCalendarKey(result.id+'@'+result.version);
   setLoadedLibraryContent(JSON.stringify(result));
   setCalendarBasis({id:result.id,version:result.version});
   setLibraryFeedback('Редакция '+result.version+' добавлена в черновик портфеля. '+
    'Для записи на диск используйте «Сохранить» или Ctrl+S. '+
    'Указание источника не означает официального утверждения.');
  }else setLibraryFeedback('Календарь не добавлен. Проверьте сообщение Atlas.');
 };
 const pinnedCalendar=calendarBasis?
  calendarLibrary.find(d=>d.id===calendarBasis.id&&d.version===calendarBasis.version):null;
 const libraryRulesMatch=Boolean(pinnedCalendar&&workingScenario.result?.calendar&&
  ['weekdays','excludedDates','additionalWorkingDates'].every(key=>
   JSON.stringify((workingScenario.result.calendar as any)[key])===
   JSON.stringify((pinnedCalendar as any)[key])));

 const selectedCalendarDraft=calendarDrafts.find(d=>d.id===calendarDraftId);
 const canSaveDraft=!calendarDraftId||Boolean(selectedCalendarDraft&&
  loadedDraftContent===JSON.stringify(selectedCalendarDraft));
 const currentWorkIds=new Set(schedule.rows.map(row=>row.id));
 const missingCalendarWorkRefs=selectedCalendarDraft?
  Object.keys(selectedCalendarDraft.modeByWork).filter(id=>!currentWorkIds.has(id)):[];
 const repairCalendarDraft=()=>{
  if(!calendarDraftId||!missingCalendarWorkRefs.length)return;
  const removed=onRepairCalendarDraft(calendarDraftId);
  if(removed!==null){
   setCalendarFeedback('Подтверждена очистка '+removed+' недействительных ссылок. '+
    'Новая редакция находится в черновике. Нажмите Ctrl+S для записи на диск.');
  }
 };
 const loadCalendarDraft=()=>{
  const draft=calendarDrafts.find(row=>row.id===calendarDraftId);
  if(!draft){setCalendarFeedback('Выберите сохранённый вариант.');return;}
  applyCalendarRules(draft);
  setLoadedDraftContent(JSON.stringify(draft));
  setLoadedLibraryContent('');
  setCalendarBasis(draft.calendarBasis??null);
  setLibraryCalendarKey(draft.calendarBasis?
   draft.calendarBasis.id+'@'+draft.calendarBasis.version:'');
  const ids=new Set(schedule.rows.map(row=>row.id));
  setContinuousWorkIds(Object.fromEntries(Object.entries(draft.modeByWork)
   .filter(([id,unit])=>ids.has(id)&&unit==='elapsed_days').map(([id])=>[id,true])));
  setWorkingLastToggledId(null);setWorkingQuery('');setWorkingLimit(12);
  setCalendarDraftName(draft.name);
  const missing=Object.keys(draft.modeByWork).filter(id=>!ids.has(id)).length;
  setCalendarFeedback('Загружен вариант, версия '+draft.version+'. Это только сценарный расчёт.'+
   (missing?' Есть '+missing+' ссылки на удалённые работы: они сохранены, но не участвуют в прогнозе.':''));
 };
 const saveCalendarDraft=()=>{
  if(!canSaveDraft){setCalendarFeedback('Сначала загрузите выбранный вариант.');return;}

  if(missingCalendarWorkRefs.length){
   setCalendarFeedback('Сохранённый вариант содержит '+missingCalendarWorkRefs.length+
    ' ссылки на удалённые работы. Их нельзя потерять при правке. '+
    'Подтвердите очистку ссылок либо создайте новый вариант.');
   return;
  }
  if(workingScenario.error||!workingScenario.result?.calendar){
   setCalendarFeedback('Исправьте календарь перед сохранением.');return;
  }
  const chosenIds=new Set(schedule.rows.map(row=>row.id));
  const modeByWork=Object.fromEntries(Object.entries(continuousWorkIds)
   .filter(([id,on])=>on&&chosenIds.has(id))
   .map(([id])=>[id,'elapsed_days' as const]));
  const calendar=workingScenario.result.calendar;
  if(calendarBasis&&!pinnedCalendar){
   setCalendarFeedback('Связанная редакция календаря недоступна. '+
    'Сначала выберите действительную редакцию либо создайте новый независимый вариант.');
   return;
  }
  const saved=onSaveCalendarDraft({
   ...(calendarDraftId?{id:calendarDraftId}:{}),
   name:calendarDraftName,
   weekdays:calendar.weekdays,excludedDates:calendar.excludedDates,
   additionalWorkingDates:calendar.additionalWorkingDates,modeByWork,
   ...(libraryRulesMatch&&calendarBasis?{calendarBasis}:{})
  });
  if(saved){
   setCalendarDraftId(saved.id);
   setLoadedDraftContent(JSON.stringify(saved));
   if(calendarBasis&&!libraryRulesMatch)setCalendarBasis(null);
   setCalendarFeedback('Вариант добавлен в черновик проекта. Нажмите Ctrl+S для записи на диск.'+
    (calendarBasis&&!libraryRulesMatch?
     ' Календарные правила изменены: связь с исходной редакцией не присвоена.':''));
  }else setCalendarFeedback('Не удалось записать вариант в черновик. Проверьте сообщение Atlas.');
 };
 const deleteCalendarDraft=()=>{
  if(!calendarDraftId){setCalendarFeedback('Выберите сохранённый вариант.');return;}
  if(onRemoveCalendarDraft(calendarDraftId)){
   setCalendarDraftId('');
   setCalendarFeedback('Вариант удалён из черновика. Нажмите Ctrl+S для сохранения.');
  }
 };

 const workingDifferences=useMemo(()=>{
  const rows=workingScenario.result?.rows||[];
  const affected=rows.filter((row:any)=>row.shiftDays!=null&&row.shiftDays!==0);
  const selected=workingShowAll?rows:rows.filter((row:any)=>
   row.shiftDays!=null&&row.shiftDays!==0||
   row.durationMode==='elapsed_days'||row.id===workingLastToggledId);
  const q=workingQuery.trim().toLocaleLowerCase('ru-RU');
  const matching=selected.filter((row:any)=>
   !q||row.title.toLocaleLowerCase('ru-RU').includes(q));
  matching.sort((a:any,b:any)=>
   Number(b.id===workingLastToggledId)-Number(a.id===workingLastToggledId)||
   Number(b.durationMode==='elapsed_days')-Number(a.durationMode==='elapsed_days')||
   Number(b.wouldMissDueDate)-Number(a.wouldMissDueDate)||
   Math.abs(b.shiftDays||0)-Math.abs(a.shiftDays||0)||
   Number(b.critical)-Number(a.critical)||
   a.title.localeCompare(b.title,'ru'));
  return {shifted:affected.length,matching,visible:matching.slice(0,workingLimit)};
 },[workingScenario,workingShowAll,workingQuery,workingLimit,workingLastToggledId]);
 const view=useMemo(()=>ganttViewport(schedule,{scale,offset,startDate:projectStart,dueDate:projectDue} as any),
  [schedule,scale,offset,projectStart,projectDue]);
 const missedDeadlineTotal=useMemo(()=>view.rows.filter((row:any)=>row.missedDeadline).length,[view]);
 const matching=useMemo(()=>{
  const q=query.trim().toLocaleLowerCase('ru-RU');
  return view.rows.filter((r:any)=>(!criticalOnly||r.critical)&&(!deadlineOnly||r.missedDeadline)&&r.title.toLocaleLowerCase('ru-RU').includes(q));
 },[view,query,criticalOnly,deadlineOnly]);
 const focusMatch=(index:number)=>{
  const row=matching[index];
  if(!row)return;
  const targetScale:Mode=scale==='fit'?'30':scale;
  setMatchIndex(index);
  setScale(targetScale);
  setOffset(ganttFocusOffset(schedule,row.id,targetScale));
  setRowPage(0);setGanttFocusId(row.id);setFocusSerial(n=>n+1);
 };
 const inWindow=matching.filter((r:any)=>r.visible);
 // In zoomed mode list work intersecting the calendar viewport, not the
 // first 160 items (which may all be off screen in a large project).
 const candidates=scale==='fit'?matching:inWindow;
 const pageView=ganttRowPage(candidates,{page:rowPage,focusId:ganttFocusId});
 const displayed=pageView.rows;
 const changeRowPage=(page:number)=>{setGanttFocusId(null);setRowPage(page);ganttScroller.current?.scrollTo({top:0,behavior:'auto'})};
 useEffect(()=>{
  if(!ganttFocusId||!pageView.focusFound||!focusedWorkButton.current)return;
  focusedWorkButton.current.scrollIntoView({block:'nearest',inline:'nearest',behavior:'auto'});
  focusedWorkButton.current.focus({preventScroll:true});
 },[ganttFocusId,focusSerial,pageView.focusFound,pageView.page,view.from]);
 const nearest=matching.reduce((best:any,row:any)=>
  !best||Math.abs(row.earlyStart-view.from)<Math.abs(best.earlyStart-view.from)?row:best,null);
 const guide=(key:string)=><>
  {view.ticks.map((tick:any)=><span className="atlas-gantt-guide" aria-hidden="true" key={key+'-tick-'+tick.day} style={{left:tick.positionPct+'%'}}/>)}
  {view.deadline&&<span className="atlas-gantt-deadline" aria-hidden="true" title={'Контрольный срок: '+view.deadline.label} style={{left:view.deadline.positionPct+'%'}}/>}
 </>;
 return <section ref={expandedChart.panel} onKeyDown={expandedChart.keyDown} className={'surface atlas-gantt-panel'+(expanded?' is-expanded':'')} role={expanded?'dialog':undefined}
  aria-label={expanded?'Развёрнутый график работ':undefined} aria-modal={expanded?'true':undefined}>
  <div className="section-heading"><div><h2>График работ</h2>
   <p>Даты рассчитаны по связям работ. Выполнение не означает приёмку результата.</p></div>
   <div className="button-row"><span className="status-chip">{schedule.rows.length} работ · {schedule.durationDays} дн.</span>
    <button type="button" className="action-button" onClick={()=>{setExpanded(false);onEditDates()}}>Плановые даты</button>
    <button type="button" ref={expandedChart.opener} className="action-button" aria-expanded={expanded}
     onClick={()=>expanded?expandedChart.close():setExpanded(true)}>{expanded?'Свернуть график':'Развернуть график'}</button></div></div>
  <div className="atlas-gantt-tools">
   <label>Масштаб <select value={scale} onChange={e=>{setScale(e.target.value as Mode);setOffset(0);resetRowPage()}}>
    <option value="fit">Весь проект</option><option value="30">30 дней</option><option value="90">90 дней</option>
   </select></label>
   {scale!=='fit'&&<>
    <button type="button" className="action-button" disabled={view.from===0}
     onClick={()=>{setOffset(Math.max(0,view.from-view.days));resetRowPage()}}>← Ранее</button>
    <button type="button" className="action-button" disabled={view.from>=view.maxOffset}
     onClick={()=>{setOffset(Math.min(view.maxOffset,view.from+view.days));resetRowPage()}}>Позднее →</button>
   </>}
   <span className="atlas-range">{view.windowLabel}</span>
   <button type="button" ref={workingToggleRef} className="action-button atlas-gantt-scenario-toggle"
    aria-expanded={workingScenarioOpen} aria-controls="atlas-working-week-preview"
    onClick={()=>setWorkingScenarioOpen(value=>!value)}>
    {workingScenarioOpen?'Скрыть сценарий':'Сценарий: рабочая неделя'}
   </button>
   <label className="atlas-gantt-query">Поиск <input type="search" value={query} onChange={e=>{setQuery(e.target.value);setMatchIndex(0);resetRowPage()}} placeholder="Название работы"/></label>
   <label className="atlas-check"><input type="checkbox" checked={criticalOnly} onChange={e=>{setCriticalOnly(e.target.checked);setMatchIndex(0);resetRowPage()}}/> Критический путь</label>
   <label className="atlas-check"><input type="checkbox" aria-label="Только работы позже контрольного срока"
    checked={deadlineOnly} onChange={e=>{setDeadlineOnly(e.target.checked);setMatchIndex(0);resetRowPage()}}/>
    Позже срока ({missedDeadlineTotal})</label>
   {!!query.trim()&&<div className="atlas-gantt-matches">
    <span className="atlas-range">{matching.length?String(Math.min(matchIndex+1,matching.length))+' из '+matching.length+' работ':'Нет совпадений'}</span>
    {matching.length>0&&<small className="atlas-gantt-match-dates" role="status">
     {"Расчёт выбранной работы: "+matching[Math.min(matchIndex,matching.length-1)].dateStart+" → "+matching[Math.min(matchIndex,matching.length-1)].dateFinish}
    </small>}
    {matching.length>0&&<>
     <button type="button" className="action-button" disabled={matchIndex<=0} onClick={()=>focusMatch(Math.max(0,matchIndex-1))} title="Предыдущая найденная работа">←</button>
     <button type="button" className="action-button" disabled={matchIndex>=matching.length-1} onClick={()=>focusMatch(Math.min(matching.length-1,matchIndex+1))} title="Следующая найденная работа">→</button>
     <button type="button" className="action-button" onClick={()=>focusMatch(Math.min(matchIndex,matching.length-1))}>Показать на шкале</button>
    </>}
   </div>}
  </div>
  {(projectStatus==='paused'||projectStatus==='cancelled')&&<p className="atlas-schedule-warning" role="status">
   {projectStatus==='cancelled'?'Проект отменён':'Проект приостановлен'}.
   Ниже показан первоначальный план работ. Пока проект приостановлен или отменён, эти даты нельзя считать действующими сроками выполнения.
   Возобновление или корректировка плана требует отдельного решения человека.
  </p>}
  {projectStatus!=='paused'&&projectStatus!=='cancelled'&&unavailableOrigins.length>0&&
   <div className="atlas-schedule-warning" role="status">
    Поставка этого проекта не имеет расчётной даты: один или несколько предшественников приостановлены или отменены.
    Ниже показан собственный план работ, а не доступная дата начала проекта.
    <div className="button-row">
     {unavailableOrigins.slice(0,5).map(origin=>
      <button type="button" className="action-button" key={origin.id}
       onClick={()=>{setExpanded(false);onOpenProject(origin.id)}}>
       {origin.name} ({origin.status==='cancelled'?'отменён':'приостановлен'})
      </button>)}
     {unavailableOrigins.length>5&&<small>И ещё {unavailableOrigins.length-5} причин в портфеле</small>}
    </div>
   </div>}
  {(shiftDays!=null&&shiftDays>0)&&projectStart===portfolioStart&&
   <p className="atlas-schedule-warning" role="status">
    {'Прогноз по портфелю: начало '+portfolioStart+', сдвиг на +'+shiftDays+
     ' календарных дней относительно записанного начала '+(recordedStart||'не задано')+
     '. Записанный план и даты проекта не изменены.'}
   </p>}
  {!recordedStart&&projectStart&&unavailableOrigins.length===0&&<p className="atlas-schedule-warning" role="status">Начало {projectStart} вычислено по межпроектным зависимостям, но ещё не записано как дата начала проекта.</p>}
  {!projectStart&&<p className="minor">Начальная дата не задана: на оси показаны относительные дни, не календарные даты.</p>}
  {workingScenarioOpen&&<section id="atlas-working-week-preview" className="atlas-working-scenario"
   ref={workingPanelRef} aria-label="Необязательное сравнение рабочих календарей">
   {workingScenario.error&&<p className="atlas-schedule-warning" role="alert">Ошибка календаря: {workingScenario.error}</p>}
   {workingScenario.result&&!workingScenario.result.available&&
    <p className="minor" role="status">Для расчёта рабочих дат задайте начало проекта в плановых датах.</p>}
   {workingScenario.result?.available&&<>
    <div className="atlas-working-scenario-summary" role="status" aria-live="polite">
     <span>Календарный план: <strong>{workingScenario.result.projectBaselineLastDate||'Нет даты'}</strong></span>
     <span>Рабочая неделя: <strong>{workingScenario.result.projectScenarioLastDate||'Нет даты'}</strong></span>
     <span>Разница: <strong>{workingScenario.result.shiftDays==null?'Не определить':
      (workingScenario.result.shiftDays>0?'+':'')+workingScenario.result.shiftDays+' дн.'}</strong></span>
     <span>Затронуто: <strong>{workingDifferences.shifted} работ</strong></span>
     <span>{'Непрерывных операций: '+workingScenario.result.continuousTotal}</span>
    </div>
    <p className="atlas-working-scenario-first">
     {'Первый рабочий день: '+(workingScenario.result.firstEligibleDate||'Не определён')}
     {workingScenario.result.startAdjusted?' (позже планового начала)':''}
    </p>
   </>}
   <div className="atlas-gantt-tools">
    <label>Рабочие дни <select value={weekPreset} onChange={event=>{setWeekPreset(event.target.value as 'five'|'six'|'custom');setWorkingLimit(12)}}>
     <option value="five">Пн–Пт</option><option value="six">Пн–Сб</option>
     <option value="custom">Другой график</option>
    </select></label>
    {weekPreset==='custom'&&<div className="atlas-working-scenario-custom" role="group" aria-label="Дни рабочей недели">
     {['Вс','Пн','Вт','Ср','Чт','Пт','Сб'].map((label,day)=>
      <label key={day}><input type="checkbox" checked={customWeekdays.includes(day)}
       onChange={event=>{
        setCustomWeekdays(previous=>event.target.checked?
         [...previous,day].sort((a,b)=>a-b):previous.filter(x=>x!==day));
       }}/>{label}</label>)}
    </div>}
    <label className="atlas-working-scenario-dates">Исключить даты
     <input type="text" value={nonWorkingDates} onChange={event=>{setNonWorkingDates(event.target.value);setWorkingLimit(12)}}
      placeholder="2026-12-31, 2027-01-01" aria-label="Дополнительные нерабочие дни через запятую"/>
    </label>
   </div>
   <details className="atlas-working-scenario-explanation">
    <summary>Как рассчитывается сценарий</summary>
    <p className="minor">Исходный план остаётся в календарных днях. Здесь можно сравнить
     рабочий график с непрерывной технологической операцией: в списке работ переключите
     её на «Без выходных». Календарные исключения действуют только на рабочие операции.
     Нулевые контрольные точки не требуют рабочего дня. Это гипотеза, не принятый график;
     изменения не записываются, праздники не подставляются автоматически.</p>
    <label className="atlas-working-scenario-dates">Дополнительные рабочие даты
     <input type="text" value={extraWorkingDates} onChange={event=>{setExtraWorkingDates(event.target.value);setWorkingLimit(12)}}
      placeholder="2026-11-21" aria-label="Дополнительные рабочие даты через запятую"/>
    </label>
   </details>
   <details className="atlas-working-scenario-library">
    <summary>Календари портфеля ({latestLibraryVersions.size})</summary>
    <p className="minor">Это локальная библиотека рабочих дат для нескольких проектов.
     Источник указывается пользователем, но Atlas не подтверждает его юридическую силу.
     Редакции сохраняются отдельно; новая редакция не изменяет прежние сценарии.</p>
    <div className="atlas-gantt-tools">
     <label>Редакция календаря
      <select aria-label="Редакция календаря портфеля" value={libraryCalendarKey}
       onChange={event=>{setLibraryCalendarKey(event.target.value);setLoadedLibraryContent('');setLibraryFeedback('');}}>
       <option value="">Новый календарь</option>
       {calendarLibrary.map(d=><option key={d.id+'@'+d.version} value={d.id+'@'+d.version}>
        {d.name+' · редакция '+d.version}
       </option>)}
      </select>
     </label>
     <button type="button" className="action-button" disabled={!selectedLibrary}
      onClick={applyLibraryCalendar}>Применить редакцию в сценарии</button>
    </div>
    <div className="atlas-gantt-tools">
     <label className="atlas-working-scenario-search">Название календаря
      <input type="text" aria-label="Название календаря портфеля"
       value={libraryCalendarName} maxLength={120}
       onChange={event=>setLibraryCalendarName(event.target.value)}/>
     </label>
     <label>Основание
      <select aria-label="Основание календаря портфеля" value={librarySourceKind}
       onChange={event=>setLibrarySourceKind(event.target.value as 'entered_by_user'|'document_reference')}>
       <option value="entered_by_user">Введён пользователем</option>
       <option value="document_reference">Указан документ</option>
      </select>
     </label>
     {librarySourceKind==='document_reference'&&<label className="atlas-working-scenario-search">
      Ссылка или реквизиты документа
      <input type="text" aria-label="Источник календаря портфеля"
       maxLength={320} value={librarySourceReference}
       onChange={event=>setLibrarySourceReference(event.target.value)}/>
     </label>}
    </div>
    <div className="atlas-gantt-tools">
     <button type="button" className="action-button"
      disabled={!!workingScenario.error||!libraryCalendarName.trim()||
       Boolean(libraryCalendarKey&&!canReviseLibrary)||
       (librarySourceKind==='document_reference'&&!librarySourceReference.trim())}
      onClick={recordWorkCalendar}>
      {selectedLibrary?'Создать новую редакцию календаря':'Добавить календарь в портфель'}
     </button>
     {selectedLibrary&&<span className="minor">После записи редакции {latestLibraryVersions.get(selectedLibrary.id)!==selectedLibrary.version?
      'выберите последнюю редакцию для изменения':'предыдущие редакции останутся доступными'}.</span>}
    </div>
    {selectedLibrary&&!canReviseLibrary&&latestLibraryVersions.get(selectedLibrary.id)===selectedLibrary.version&&
     <p className="minor">Сначала нажмите «Применить редакцию в сценарии», чтобы загрузить её правила и основание.</p>}
    {calendarBasis&&<p className="minor">
     Основа сценария: редакция {calendarBasis.version}.
     {libraryRulesMatch?' Правила совпадают с источником.':
      ' Правила отличаются; при сохранении варианта ссылка на источник не присваивается.'}
    </p>}
    {libraryFeedback&&<p className="minor" role="status">{libraryFeedback}</p>}
   </details>
   <details className="atlas-working-scenario-saved">
    <summary>Сохранённые календарные варианты ({calendarDrafts.length})</summary>
    <p className="minor">Варианты сохраняются в проекте, но не меняют утверждённый план.
     После изменения черновика используйте «Сохранить» или Ctrl+S для записи на диск.</p>
    <div className="atlas-gantt-tools">
     <label>Вариант
      <select aria-label="Сохранённый календарный вариант" value={calendarDraftId}
       onChange={event=>{setCalendarDraftId(event.target.value);setLoadedDraftContent('');setCalendarFeedback('')}}>
       <option value="">Новый вариант</option>
       {calendarDrafts.map(draft=><option key={draft.id} value={draft.id}>
        {draft.name+' · версия '+draft.version}</option>)}
      </select>
     </label>
     <button type="button" className="action-button" disabled={!calendarDraftId}
      onClick={loadCalendarDraft}>Загрузить вариант</button>
    </div>
    <div className="atlas-gantt-tools">
     <label className="atlas-working-scenario-search">Название
      <input type="text" value={calendarDraftName} maxLength={120}
       aria-label="Название календарного варианта"
       onChange={event=>setCalendarDraftName(event.target.value)}/>
     </label>
     <button type="button" className="action-button" disabled={!canSaveDraft||!!workingScenario.error||!calendarDraftName.trim()}
      onClick={saveCalendarDraft}>Сохранить вариант в проект</button>
     {calendarDraftId&&<button type="button" className="action-button"
      onClick={deleteCalendarDraft}>Удалить вариант из проекта</button>}
    </div>
    {calendarDraftId&&!canSaveDraft&&<p className="minor">Для правки сначала нажмите «Загрузить вариант».</p>}
    {!!missingCalendarWorkRefs.length&&<div className="atlas-schedule-warning"
      role="alert" aria-label="Календарный вариант содержит удалённые работы">
     В варианте сохранились ссылки на {missingCalendarWorkRefs.length} удалённых работ.
     Пока они не исправлены, вариант доступен для чтения, но не для перезаписи.
     <button type="button" className="action-button" onClick={repairCalendarDraft}>
      Подтвердить очистку недействительных ссылок
     </button>
    </div>}
    {calendarFeedback&&<p className="minor" role="status">{calendarFeedback}</p>}
   </details>
   {workingScenario.result?.available&&workingScenario.result.rows.length>0&&<>
    <div className="atlas-gantt-tools atlas-working-scenario-filters">
     <label className="atlas-working-scenario-search">Найти работу
      <input type="search" value={workingQuery} onChange={event=>{setWorkingQuery(event.target.value);setWorkingLimit(12)}}
       placeholder="Название работы" aria-label="Поиск по работам календарного сценария"/>
     </label>
     <label className="atlas-check">
      <input type="checkbox" checked={workingShowAll} onChange={event=>{setWorkingShowAll(event.target.checked);setWorkingLimit(12)}}/>
      Все работы ({workingScenario.result.rows.length})
     </label>
     <span className="minor">Показано {workingDifferences.visible.length} из {workingDifferences.matching.length}</span>
     <span className="minor">Рабочие дни по умолчанию. Нажмите «Рабочие дни» у технологической операции, чтобы изменить её режим.</span>
    </div>
    {!!workingDifferences.visible.length&&<div className="atlas-working-scenario-rows"
      ref={workingRowsRef} role="region" aria-label="Работы календарного сценария" tabIndex={0}>
     {workingDifferences.visible.map((row:any)=><div className="atlas-working-scenario-row" key={row.id}>
      <button type="button" className="action-button" title={row.title}
       onClick={()=>{setExpanded(false);onOpenWork(row.id)}}>{trim(row.title,65)}</button>
      <span>{row.baselineLastDate||'Нет даты'} → <strong>{row.completionDate||'Нет даты'}</strong></span>
      <small>{row.shiftDays===null?'Вне диапазона':(row.shiftDays>0?'+':'')+row.shiftDays+' дн.'}
       {row.wouldMissDueDate?' · Позже срока':''}</small>
      <button type="button" className="action-button atlas-working-scenario-mode"
       aria-pressed={row.durationMode==='elapsed_days'}
       aria-label={'Операция '+row.title+': '+(row.durationMode==='elapsed_days'?'без выходных':'по рабочим дням')+'. Переключить длительность'}
       onClick={()=>{
        setWorkingLastToggledId(row.id);
        workingRowsRef.current?.scrollTo({top:0,behavior:'auto'});
        setContinuousWorkIds(previous=>({...previous,[row.id]:!previous[row.id]}));
       }}>
       {row.durationMode==='elapsed_days'?'Без выходных':'Рабочие дни'}
      </button>
     </div>)}
    </div>}
    {workingDifferences.visible.length<workingDifferences.matching.length&&
     <button type="button" className="action-button"
      onClick={()=>setWorkingLimit(n=>Math.min(workingDifferences.matching.length,n+24))}>
      Показать ещё работы
     </button>}
    {!workingDifferences.matching.length&&<p className="minor">По выбранному фильтру работ нет.</p>}
   </>}
   {workingScenario.result?.available&&!workingScenario.result.rows.length&&
    <p className="minor">Для сравнения нужно добавить хотя бы одну работу.</p>}

   <div className="atlas-working-scenario-footer">
    <span>Предварительный расчёт без изменения проекта.</span>
    <button type="button" className="action-button" aria-label="Закрыть календарный сценарий"
     onClick={()=>{setWorkingScenarioOpen(false);workingToggleRef.current?.focus()}}>
     Закрыть сценарий
    </button>
   </div>
  </section>}
  {pageView.pages>1&&<div className="button-row atlas-gantt-page-tools">
   <span role="status" className="atlas-range">{"Работы графика: "+(pageView.offset+1)+"–"+(pageView.offset+displayed.length)+" из "+candidates.length+"."}</span>
   <button type="button" className="action-button" disabled={!pageView.page} onClick={()=>changeRowPage(pageView.page-1)}>Предыдущие работы графика</button>
   <label>Страница <select aria-label="Страница работ графика" value={pageView.page}
    onChange={e=>changeRowPage(Number(e.target.value))}>{Array.from({length:pageView.pages},(_,i)=><option value={i} key={i}>{i+1} из {pageView.pages}</option>)}</select></label>
   <button type="button" className="action-button" disabled={pageView.page+1>=pageView.pages} onClick={()=>changeRowPage(pageView.page+1)}>Следующие работы графика</button>
  </div>}
  <div ref={ganttScroller} className="atlas-gantt-scroller" role="region" aria-label="График работ с прокруткой" tabIndex={0}>
   <div className="atlas-gantt-axis">
    <strong className="atlas-gantt-name">Работа</strong><div className="atlas-gantt-track atlas-gantt-scale">
     {guide('axis')}{view.ticks.map((tick:any)=><span key={tick.day} className="atlas-gantt-tick" style={{left:tick.positionPct+'%'}}>{tick.label}</span>)}
    </div><strong>Дл.</strong>
   </div>
   {displayed.map((row:any)=><div className="atlas-gantt-row" key={row.id}>
    <button ref={row.id===ganttFocusId?focusedWorkButton:undefined} className="atlas-gantt-work" title={row.title}
     aria-label={"\u0412\u044b\u0431\u0440\u0430\u0442\u044c \u0440\u0430\u0431\u043e\u0442\u0443 "+row.title}
     onClick={()=>{setExpanded(false);onOpenWork(row.id)}}>{trim(row.title,65)}
     <small>{statusName[row.state]||row.state}{row.critical?' · критическая':''}</small>
     {row.missedDeadline&&<small className="atlas-gantt-work-overdue">
      Расчётный финиш позже срока {row.dueDate}</small>}</button>
    <div className="atlas-gantt-track">
     {guide(row.id)}
     {row.visible&&<button type="button" onClick={()=>{setExpanded(false);onOpenWork(row.id)}}
      title={row.title+' · '+row.dateStart+' → '+row.dateFinish+' · '+ganttDurationLabel(row)+' · '+(statusName[row.state]||row.state)+(row.missedDeadline?' · Расчётный финиш позже срока '+row.dueDate:'')}
      aria-label={'Открыть работу '+row.title}
      className={'atlas-gantt-bar'+(row.isMilestone?' is-milestone':'')+(row.critical?' is-critical':'')+(row.state==='done'?' is-done':'')+(row.state==='blocked'?' is-blocked':'')}
      style={{left:row.leftPct+'%',width:row.isMilestone?'10px':Math.max(0.45,row.widthPct)+'%'}}/>}
    </div><span className="atlas-gantt-days">{ganttDurationLabel(row)}</span>
   </div>)}
  </div>
  <div className="atlas-gantt-key" aria-label="Условные обозначения"><span><i className="key-normal"/>Плановая работа</span>
   <span><i className="key-critical"/>Критический путь</span><span><i className="key-done"/>Заявлено выполнение</span>
   <span><i className="key-milestone"/>Работа 0 дней</span>{view.deadline&&<span><i className="key-deadline"/>Контрольный срок</span>}</div>
  {!matching.length&&<p className="minor">По выбранному фильтру работ нет.</p>}
  {scale!=='fit'&&<p className="minor">В выбранном периоде: {inWindow.length} из {matching.length} работ по текущему фильтру.</p>}
  {scale!=='fit'&&matching.length>0&&!inWindow.length&&nearest&&
   <p className="minor">На этом участке календаря нет работ из выборки.{' '}
    <button type="button" className="action-button"
     onClick={()=>{setOffset(Math.min(view.maxOffset,Math.max(0,nearest.earlyStart)));resetRowPage()}}>
     Перейти к ближайшей работе
    </button></p>}
  {candidates.length>0&&pageView.pages===1&&<p className="minor" role="status">{"Работы графика: "+(pageView.offset+1)+"–"+(pageView.offset+displayed.length)+" из "+candidates.length+"."}</p>}

  <p className="minor">Расчёт не распределяет загрузку сотрудников, не подтверждает фактическое исполнение и не переносит автоматически сроки. Изменение плана оформляется отдельно через вкладку «Изменения».</p>
 </section>;
}

export function ProjectDependencyDiagram({schedule,onOpenWork,focusWorkId=null}:{schedule:CPM;onOpenWork:(id:string)=>void;focusWorkId?:string|null}){
 const [query,setQuery]=useState('');
 const [matchIndex,setMatchIndex]=useState(0);
 const [expanded,setExpanded]=useState(false);
 const expandedChart=useExpandedChart(expanded,setExpanded);
 const graphViewportRef=useRef<HTMLDivElement|null>(null);
 const matches=useMemo(()=>query.trim()?schedule.rows.filter(row=>row.title.toLocaleLowerCase('ru-RU').includes(query.trim().toLocaleLowerCase('ru-RU'))):[],[schedule,query]);
 const activeMatch=matches[Math.min(matchIndex,Math.max(0,matches.length-1))];
 const focusedId=activeMatch?.id||(!query.trim()?focusWorkId:null);
 const display=useMemo(()=>dependencyDiagram(schedule,{limit:80,focusId:focusedId} as any),[schedule,focusedId]);
 useEffect(()=>{
  if(!focusWorkId||focusedId!==focusWorkId)return;
  const node=display.nodes.find((item:any)=>item.id===focusWorkId);
  const scroller=graphViewportRef.current;
  if(!node||!scroller)return;
  scroller.scrollLeft=Math.max(0,node.x+node.width/2-scroller.clientWidth/2);
  scroller.scrollTop=Math.max(0,node.y+node.height/2-scroller.clientHeight/2);
 },[focusWorkId,focusedId,display]);
 return <div ref={node=>{expandedChart.panel.current=node}} onKeyDown={expandedChart.keyDown} className={'atlas-dag-panel'+(expanded?' is-expanded':'')} role={expanded?'dialog':undefined}
  aria-label={expanded?'Развёрнутый граф зависимостей':undefined} aria-modal={expanded?'true':undefined}>
  <div className="atlas-graph-tools">
   <button type="button" ref={expandedChart.opener} className="action-button" aria-expanded={expanded}
    onClick={()=>expanded?expandedChart.close():setExpanded(true)}>{expanded?'Свернуть граф':'Развернуть граф'}</button><label>Найти работу <input type="search" value={query} placeholder="Название или фрагмент" onChange={e=>{setQuery(e.target.value);setMatchIndex(0)}}/></label>
   {!!query.trim()&&<><span className="atlas-range">{matches.length?String(Math.min(matchIndex+1,matches.length))+' из '+matches.length+' совпадений':'Нет совпадений'}</span>
    <button type="button" className="action-button" disabled={matchIndex<=0} onClick={()=>setMatchIndex(i=>Math.max(0,i-1))}>←</button>
    <button type="button" className="action-button" disabled={matchIndex>=matches.length-1} onClick={()=>setMatchIndex(i=>Math.min(matches.length-1,i+1))}>→</button>
    <button type="button" className="action-button" onClick={()=>{setQuery('');setMatchIndex(0)}}>Сбросить</button></>}
  </div>
  {!schedule.rows.length?<p className="minor">Работ пока нет. Добавьте их в таблице.</p>:
   query.trim()&&!matches.length?<p className="minor">Не найдено ни одной работы с таким названием.</p>:<>
    <p className="minor">Слева показаны предшественники, справа зависимые работы. Красные линии обозначают связи на критическом пути. Нажмите на работу, чтобы открыть её.</p>
    <div ref={graphViewportRef} className="atlas-dependency-scroll" role="region" tabIndex={0} aria-label="Ориентированный граф работ с прокруткой">
     <div className="atlas-dependency-layout" style={{width:display.width,height:display.height}}>
      <svg className="atlas-dependency-lines" width={display.width} height={display.height} viewBox={'0 0 '+display.width+' '+display.height} aria-hidden="true">
       <defs><marker id="atlas-dag-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#7394bb"/></marker>
        <marker id="atlas-dag-critical-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#c2615b"/></marker></defs>
       {display.edges.map((edge:any)=><path key={edge.from+'-'+edge.to} d={edge.path}
        className={'atlas-dependency-edge'+(edge.critical?' critical':'')}
        markerEnd={edge.critical?'url(#atlas-dag-critical-arrow)':'url(#atlas-dag-arrow)'}/>)}
      </svg>
      {display.nodes.map((node:any)=><button key={node.id} type="button" title={node.title}
       onClick={()=>{setExpanded(false);onOpenWork(node.id)}}
       className={'atlas-dependency-node'+(node.critical?' critical':'')+(node.state==='done'?' done':'')+(focusedId===node.id?' focused':'')}
       style={{left:node.x,top:node.y,width:node.width,height:node.height}}>
       <strong>{trim(node.title,66)}</strong><small>{statusName[node.state]||node.state}
        {node.critical?' · критическая':' · резерв '+node.floatDays+' дн.'}</small>
      </button>)}
     </div>
    </div>
    {display.partial&&<p className="minor">Визуально показано {display.shown} из {display.total} работ. {focusedId?'Это окружение выбранной работы (до двух связей в каждую сторону).':'Для большого проекта найдите работу, чтобы увидеть её окружение.'} Полный список связей находится в таблице ниже.</p>}
   </>}
 </div>;
}

/** Interactive projection of the existing portfolio dependency DAG.
 * A planning arrow never certifies a product release or grants task execution. */
export function PortfolioNetworkMap({snapshot,onOpenProject}:{
 snapshot:any;onOpenProject:(projectId:string)=>void
}){
 const network=useMemo(()=>portfolioNetwork(snapshot),[snapshot]);
 const markerId=React.useId().replace(/:/g,'');
 const [focusId,setFocusId]=useState<string|null>(null),[radius,setRadius]=useState(2);
 const [query,setQuery]=useState(""),[page,setPage]=useState(0),[linksPage,setLinksPage]=useState(0);
 const labels:Record<string,string>={planned:'Запланирован',active:'В работе',
  paused:'Приостановлен',completed:'Завершён (заявлено)',cancelled:'Отменён'};
 const focus=focusId&&network.nodes.some(n=>n.id===focusId)?focusId:null;
 const view=useMemo(()=>portfolioNetworkContext(network,{focusId:focus,radius,limit:48}),[network,focus,radius]);
 const matching=useMemo(()=>{
  const q=query.trim().toLocaleLowerCase("ru-RU");
  return network.nodes.filter(n=>!q||n.name.toLocaleLowerCase("ru-RU").includes(q)||n.id.toLowerCase().includes(q));
 },[network,query]);
 const currentPage=Math.min(page,Math.max(0,Math.ceil(matching.length/40)-1));
 const candidatePage=matching.slice(currentPage*40,(currentPage+1)*40);
 const current=network.nodes.find(n=>n.id===view.focusId);
 const focusOn=(id:string|null)=>{setFocusId(id);setLinksPage(0)};
 const linkPage=Math.min(linksPage,Math.max(0,Math.ceil(view.focusLinks.length/8)-1));
 if(!network.links.length)return <p className="minor">Межпроектные зависимости ещё не заданы.
  Свяжите проекты, чтобы видеть, чей результат необходим следующему продукту.</p>;
 const byId=new Map<string,any>(view.nodes.map(node=>[node.id,node]));
 const width=Math.max(340,...view.nodes.map(node=>node.x+230));
 const height=Math.max(150,...view.nodes.map(node=>node.y+104));
 return <div className="atlas-portfolio-dependency-map" aria-label="Карта зависимостей проектов">
  <p className="minor">Стрелка показывает плановую зависимость, а не подтверждённую передачу результата.
   Нажмите на продукт, чтобы открыть его требования, работы и источники.</p>
  <div className="atlas-network-controls">
   <label>Найти проект<input type="search" aria-label="Найти проект на карте связей" value={query}
    onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
   <label>Центр карты<select aria-label="Центр карты связей" value={view.focusId??""}
    onChange={e=>focusOn(e.target.value||null)}>
    {network.nodes.length<=48&&<option value="">Все проекты</option>}
    {current&&!candidatePage.some(n=>n.id===current.id)&&<option value={current.id}>{current.name} (текущий)</option>}
    {candidatePage.map(n=><option key={n.id} value={n.id}>{n.name}</option>)}
   </select></label>
   {matching.length>40&&<div className="button-row">
    <button type="button" className="action-button" disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>Предыдущие проекты</button>
    <small>{currentPage*40+1}–{Math.min((currentPage+1)*40,matching.length)} из {matching.length}</small>
    <button type="button" className="action-button" disabled={(currentPage+1)*40>=matching.length} onClick={()=>setPage(currentPage+1)}>Следующие проекты</button>
   </div>}
   {view.focusId&&<label>Глубина связей<select aria-label="Глубина карты связей" value={radius}
    onChange={e=>{setRadius(Number(e.target.value));setLinksPage(0)}}>
    <option value={1}>Прямые</option><option value={2}>До двух связей</option><option value={3}>До трёх связей</option>
   </select></label>}
  </div>
  {!matching.length&&<p className="minor">По запросу нет проектов. Текущий центр карты сохранён.</p>}
  <p role="status" className="minor">{"На карте: "+view.nodes.length+" из "+view.totalProjects+
   " проектов, связей: "+view.links.length+" из "+view.totalLinks+"."}
   {view.boundaryLinks>0&&" Связей за границей карты: "+view.boundaryLinks+"."}
   {view.omittedInContext>0&&" Ещё в выбранной глубине: "+view.omittedInContext+" проектов. Уточните центр карты."}
   {view.outsideContext>0&&" Вне выбранного контекста: "+view.outsideContext+" проектов."}</p>
  <div className="atlas-dependency-scroll" role="region" tabIndex={0}
   aria-label="Карта зависимостей продуктов с прокруткой">
   <div className="atlas-dependency-layout" style={{width,height}}>
    <svg className="atlas-dependency-lines" width={width} height={height}
     viewBox={'0 0 '+width+' '+height} aria-hidden="true">
     <defs><marker id={markerId} viewBox="0 0 10 10" refX="9" refY="5"
      markerWidth="7" markerHeight="7" orient="auto">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="#7394bb"/>
     </marker></defs>
     {view.links.map(link=>{
      const from=byId.get(link.from),to=byId.get(link.to);
      const x1=from.x+204,y1=from.y+39,x2=to.x,y2=to.y+39,middle=(x1+x2)/2;
      return <path key={link.id} className="atlas-dependency-edge"
       d={'M '+x1+' '+y1+' C '+middle+' '+y1+' '+middle+' '+y2+' '+x2+' '+y2}
       markerEnd={'url(#'+markerId+')'}/>;
     })}
    </svg>
    {view.nodes.map(node=><button key={node.id} type="button"
     className={'atlas-dependency-node'+(node.status==='completed'?' done':'')+(node.focused?' focused':'')}
     style={{left:node.x,top:node.y,width:204,height:78}}
     title={node.name+(node.incoming||node.outgoing?'; вне карты: входящих '+node.incoming+', исходящих '+node.outgoing:'')}
     aria-label={'Открыть проект: '+node.name}
     onClick={()=>onOpenProject(node.id)}>
     <strong>{trim(node.name,30)}</strong>
     <small>{labels[node.status]||node.status} · требований: {node.targets}</small>
     {(node.incoming>0||node.outgoing>0)&&<small>{"Вне карты: "+node.incoming+" вход. / "+node.outgoing+" исх."}</small>}
    </button>)}
   </div>
  </div>
  {current&&<div className="atlas-network-neighbors">
   <div className="section-heading"><div><h3>{current.name}</h3><p>{"Прямых связей: "+view.focusLinks.length+". Все доступны независимо от размера карты."}</p></div>
    <button className="action-button" type="button" onClick={()=>onOpenProject(current.id)}>Открыть центральный проект</button></div>
   {view.focusLinks.length===0&&<p className="minor">У проекта нет прямых межпроектных связей.</p>}
   {view.focusLinks.slice(linkPage*8,(linkPage+1)*8).map(link=><div className="atlas-amendment-row" key={link.id}>
    <strong>{(link.direction==="incoming"?"Предшественник: ":"Зависимый проект: ")+link.name}</strong>
    {link.note&&<small>{link.note}</small>}
    {!link.visible&&<small>За границей текущей карты</small>}
    <div className="button-row">
     <button className="action-button" type="button" aria-label={"Центрировать карту на проекте "+link.name} onClick={()=>focusOn(link.projectId)}>В центр карты</button>
     <button className="action-button" type="button" aria-label={"Открыть связанный проект "+link.name} onClick={()=>onOpenProject(link.projectId)}>Открыть проект</button>
    </div>
   </div>)}
   {view.focusLinks.length>8&&<div className="button-row">
    <button className="action-button" type="button" disabled={!linkPage} onClick={()=>setLinksPage(linkPage-1)}>Предыдущие связи</button>
    <small>{linkPage*8+1}–{Math.min((linkPage+1)*8,view.focusLinks.length)} из {view.focusLinks.length}</small>
    <button className="action-button" type="button" disabled={(linkPage+1)*8>=view.focusLinks.length} onClick={()=>setLinksPage(linkPage+1)}>Следующие связи</button>
   </div>}
  </div>}
  <p className="minor">Зависимых проектов: {network.affected}.
   {" "}Ожидают результата предшественника: {network.pending}.
   {" "}Заявленное завершение предшественника требует проверки: {network.needsReview}.</p>
 </div>;
}


// A navigable projection of saved GitHub observations and existing Atlas work.
// The connectors illustrate only confirmed user-created work/stage assignments.
// No component or dependency is created by opening the diagram.
export function ProjectSourcePlanMap({projection,project,restoreSearch,onOpenWork,onEditStage,onSuggestFolder,onLinkExistingWork,
 onOpenTimeline,onOpenGraph,onOpenWorks,onOpenSources,onRefreshSource,onOpenLinkedSource,onOpenStages,
 onCreateStage,onCreateWork,onAddDependency,
 expanded,hasMoreLinks,onToggleExpansion,busy=false}:{
 projection:any;project:any;restoreSearch:{workId:string;query:string}|null;
 onOpenWork:(id:string)=>void;onEditStage:(id:string)=>void;
 onSuggestFolder:(sourceId:string,commitSha:string,folder:string)=>void;
 onLinkExistingWork:(sourceId:string,commitSha:string,folder:string)=>void;
 onOpenTimeline:()=>void;onOpenGraph:(workId?:string,query?:string)=>void;
 onOpenWorks:()=>void;onOpenSources:()=>void;onRefreshSource:(sourceId:string)=>void;
 onOpenStages:()=>void;busy?:boolean;
 onOpenLinkedSource:(workId:string,query:string)=>void;
 onCreateStage:()=>void;onCreateWork:()=>void;onAddDependency:()=>void;
 expanded:boolean;hasMoreLinks:boolean;onToggleExpansion:()=>void;
}){
 const [searchOpen,setSearchOpen]=useState(false);
 const [searchQuery,setSearchQuery]=useState("");
 const [detailWorkId,setDetailWorkId]=useState<string|null>(null);
 const inputRef=useRef<HTMLInputElement|null>(null);
 const triggerRef=useRef<HTMLButtonElement|null>(null);
 useEffect(()=>{
  setSearchOpen(false);setSearchQuery("");setDetailWorkId(null);
 },[projection.projectId]);
 useEffect(()=>{
  if(!restoreSearch?.workId)return;
  const work=project?.items?.find((item:any)=>item.id===restoreSearch.workId);
  if(!work)return;
  const previous=restoreSearch.query.trim();
  // A search can match many identical names. Pin the previously selected
  // work ahead of the eight-item preview when returning from sources.
  const valid=previous&&projectSourcePlanSearch(project,previous,{
   limit:8,priorityWorkId:work.id
  }).matches.some((hit:any)=>hit.kind==="work"&&hit.id===work.id);
  setSearchQuery(valid?previous:work.title);
  setDetailWorkId(work.id);setSearchOpen(true);
 },[projection.projectId,restoreSearch?.workId,restoreSearch?.query]);
 useEffect(()=>{if(searchOpen)inputRef.current?.focus()},[searchOpen]);
 const found=useMemo(()=>projectSourcePlanSearch(project,searchQuery,{
  limit:8,priorityWorkId:detailWorkId||""
 }),[project,searchQuery,detailWorkId]);
 const catalogHits=useMemo(()=>projectSourceFolderSearch(project,searchQuery,{limit:8}),
  [project,searchQuery]);
 const detail=useMemo(()=>detailWorkId?
  projectSourcePlanWorkContext(project,detailWorkId):null,[project,detailWorkId]);
 const closeSearch=()=>{
  setSearchOpen(false);setSearchQuery("");setDetailWorkId(null);
 };
 const openFound=(hit:any)=>{
  closeSearch();
  if(hit.kind==="work")onOpenWork(hit.id);
  else onEditStage(hit.id);
 };
 return <div className="atlas-source-plan-map"
  aria-label={projection.sources.length?"Схема каталогов, работ и этапов":
   "Схема работ, этапов и зависимостей"}>
  <div className="section-heading"><div><h3>Как связаны части проекта</h3>
   <p>{projection.sources.length?
    "Каталог, работа и этап показаны рядом, если связь уже есть в плане.":
    "Работы, этапы и зависимости показаны по сохранённому плану."}</p></div>
   <div className="button-row">
    {(projection.workTotal>0||projection.stageTotal>0||projection.sourceCount>0)&&<div className="atlas-source-plan-find">
     <button type="button" ref={triggerRef} className="action-button"
      aria-expanded={searchOpen} onClick={()=>setSearchOpen(open=>!open)}>Найти</button>
     {searchOpen&&<div className="atlas-source-plan-find-panel" role="search"
      onKeyDown={event=>{
       if(event.key==="Escape"){
        event.preventDefault();event.stopPropagation();closeSearch();
        triggerRef.current?.focus();
       }
      }}>
      <label>Работа, этап или каталог
       <input ref={inputRef} type="search" aria-label="Найти работу или этап"
        aria-description="Также ищет каталоги исходников"
        placeholder="Название, этап или каталог" value={searchQuery}
        onChange={event=>{
         setSearchQuery(event.target.value);setDetailWorkId(null);
        }}/>
      </label>
      {searchQuery.trim()?<>
       <p className="minor" role="status">{found.total+catalogHits.total?
        "Найдено: "+(found.total+catalogHits.total):"Совпадений нет"}</p>
       <div className="atlas-source-plan-find-results">
        {found.matches.map((hit:any)=><div className="atlas-source-plan-find-item"
         key={hit.kind+":"+hit.id}>
         <button type="button" className="atlas-source-plan-find-hit" title={hit.title}
          aria-label={(hit.kind==="work"?"Открыть работу ":"Открыть этап ")+hit.title}
          onClick={()=>openFound(hit)}>
          <small>{hit.kind==="work"?"Работа":"Этап"}</small>
          <strong>{hit.title}</strong>
          {hit.kind==="work"&&<small className="atlas-source-plan-find-stage"
           title={hit.stageName}>{hit.stageName}</small>}
         </button>
         {hit.kind==="work"&&<button type="button" className="text-link"
          aria-label={"Связи работы "+hit.title}
          aria-expanded={detailWorkId===hit.id}
          onClick={()=>setDetailWorkId(current=>current===hit.id?null:hit.id)}>
          {detailWorkId===hit.id?"Скрыть связи":"Связи работы"}
         </button>}
         {detailWorkId===hit.id&&detail&&<div className="atlas-source-plan-find-context"
          role="group" aria-label="Связи выбранной работы">
          {(detail.predecessorTotal>detail.predecessors.length||
            detail.successorTotal>detail.successors.length)&&
           <button type="button" className="text-link"
            onClick={()=>{closeSearch();onOpenGraph(detail.id,searchQuery)}}>
            Все зависимости на схеме</button>}
          {detail.predecessorTotal>0&&<div className="atlas-source-plan-find-relation">
           <small>Предшествующих работ: {detail.predecessorTotal}</small>
           {detail.predecessors.map((related:any)=><button key={related.id}
            type="button" className="text-link" title={related.title}
            aria-label={"Открыть предшествующую работу "+related.title}
            onClick={()=>openFound({kind:"work",id:related.id})}>
            {related.title}</button>)}
          </div>}
          {detail.successorTotal>0&&<div className="atlas-source-plan-find-relation">
           <small>Зависящих работ: {detail.successorTotal}</small>
           {detail.successors.map((related:any)=><button key={related.id}
            type="button" className="text-link" title={related.title}
            aria-label={"Открыть зависящую работу "+related.title}
            onClick={()=>openFound({kind:"work",id:related.id})}>
            {related.title}</button>)}
          </div>}
          {detail.stage&&<div className="atlas-source-plan-find-relation">
           <small>Этап</small>
           <button type="button" className="text-link"
            aria-label={"Открыть этап работы "+detail.stage.title}
            onClick={()=>{if(detail.stage)openFound({kind:"stage",id:detail.stage.id})}}>
            {detail.stage.title}</button>
          </div>}
          {detail.source&&<div className="atlas-source-plan-find-relation">
           <small>Исходники</small>
           <span title={(detail.source.repository||"Источник не найден")+
            (detail.source.folder?" / "+detail.source.folder:"")}>
            {detail.source.repository||"Подключённый источник отсутствует"}
            {detail.source.folder?" / "+detail.source.folder:""}</span>
           <small>{detail.source.status==="missing"?
            "Источник больше не подключён":detail.source.status==="unavailable"?
            "Сведения об источнике сейчас недоступны":
            detail.source.revisionCurrent?"Сохранённые редакции совпадают":
            "Работа связана с прежней редакцией исходников"}</small>
           <div className="atlas-source-plan-find-links">
            <button type="button" className="text-link"
             onClick={()=>onOpenLinkedSource(detail.id,searchQuery)}>
             Показать каталог в Atlas</button>
            {detail.source.url&&<a className="text-link"
             href={detail.source.url} target="_blank" rel="noopener noreferrer">
             Открыть каталог GitHub</a>}
           </div>
          </div>}
          {!detail.source&&!detail.stage&&!detail.predecessorTotal&&
           !detail.successorTotal&&<small>Связи пока не записаны.</small>}
         </div>}
        </div>)}
       </div>
       {catalogHits.matches.length>0&&<div className="atlas-source-plan-find-results"
        role="group" aria-label="Найденные каталоги исходников">
        {catalogHits.matches.map((folder:any)=><div className="atlas-source-plan-find-item"
         key={folder.sourceId+"/"+folder.folder}>
         <div className="atlas-source-plan-found-folder">
          <small>Каталог</small>
          <strong title={folder.repository+" / "+folder.folder}>
           {folder.repository+" / "+folder.folder}</strong>
          <small>{folder.role}</small>
         </div>
         {project?.items?.length>0?
         <button type="button" className="text-link"
          aria-label={"Связать существующую работу с найденным каталогом "+folder.repository+" / "+folder.folder}
          disabled={busy}
          onClick={()=>{closeSearch();onLinkExistingWork(folder.sourceId,folder.commitSha,folder.folder)}}>
          Связать работу</button>:
         <button type="button" className="text-link"
          aria-label={"Создать работу по найденному каталогу "+folder.repository+" / "+folder.folder}
          disabled={busy}
          onClick={()=>{closeSearch();onSuggestFolder(folder.sourceId,folder.commitSha,folder.folder)}}>
          Создать работу</button>}
        </div>)}
       </div>}
       {(found.hidden>0||catalogHits.hidden>0)&&<p className="minor">
        Показаны первые результаты. Уточните название, чтобы найти остальные.</p>}
       {(catalogHits.incompleteSources||0)>0&&<p className="minor" role="note">
        По {catalogHits.incompleteSources} источникам известны не все каталоги.
        Поиск показывает только полученные сведения.
        {" "}<button type="button" className="text-link"
          onClick={()=>{closeSearch();onOpenSources()}}>Сверить источники</button>
       </p>}
      </>:<p className="minor">Поиск по всем работам, этапам и актуальным каталогам проекта.</p>}
     </div>}
    </div>}
    {projection.workTotal>0&&<button type="button" className="action-button"
     onClick={onOpenTimeline}>План-график</button>}
    {projection.workTotal>0&&<button type="button" className="action-button"
     onClick={()=>onOpenGraph()}>Зависимости работ</button>}
    {(hasMoreLinks||expanded)&&<button type="button" className="action-button"
     aria-expanded={expanded} onClick={onToggleExpansion}>
     {expanded?"Свернуть схему":"Показать больше связей"}</button>}
   </div>
  </div>
  {projection.sources.map((source:any)=><div className="atlas-source-plan-source" key={source.sourceId}>
   <div className="atlas-source-plan-source-title">
    <strong>{source.repository}</strong>
    <small>{source.branch||"Ветка не указана"}</small>
    {source.status==="current"&&<a className="text-link"
     href={"https://github.com/"+source.repository+"/tree/"+source.commitSha}
     target="_blank" rel="noopener noreferrer">Все каталоги в GitHub</a>}
   </div>
   {source.status==="current"?<>
    <div className="atlas-source-plan-legend" aria-hidden="true">
     <span>Каталог исходников</span><span>Работа</span><span>Этап</span>
    </div>
    {source.folders.map((folder:any)=><div className="atlas-source-plan-flow"
     key={source.sourceId+"/"+folder.name}>
     <div className="atlas-source-plan-folder">
      <strong title={folder.name}>{folder.name}</strong>
      <small>{folder.role}</small>
      <a className="text-link" href={folder.url} target="_blank"
       rel="noopener noreferrer">Открыть в GitHub</a>
      {project?.items?.length>0&&<button type="button" className="text-link"
       aria-label={"Связать существующую работу с каталогом "+source.repository+" / "+folder.name}
       disabled={busy}
       onClick={()=>onLinkExistingWork(source.sourceId,folder.commitSha,folder.name)}>
       Связать работу</button>}
     </div>
     <span className="atlas-source-plan-arrow" aria-hidden="true">→</span>
     <div className="atlas-source-plan-works">
      {folder.works.length?folder.works.map((work:any)=><div
       className="atlas-source-plan-assignment" key={work.id}>
       <div className="atlas-source-plan-work">
        <button type="button" className="text-link" title={work.title}
         onClick={()=>onOpenWork(work.id)}>{work.title}</button>
        {!work.sameRevision&&<small>Работа связана с прежней редакцией исходников</small>}
        {work.predecessorTotal>0&&<details className="atlas-source-plan-dependencies">
         <summary>Предшествующих работ: {work.predecessorTotal}</summary>
         {work.predecessors.map((previous:any)=><button key={previous.id} type="button"
          className="text-link" title={previous.title}
          onClick={()=>onOpenWork(previous.id)}>{previous.title}</button>)}
         {work.predecessorTotal>work.predecessors.length&&<button type="button"
          className="text-link" onClick={()=>onOpenGraph()}>Открыть остальные зависимости</button>}
        </details>}
       </div>
       <span className="atlas-source-plan-arrow" aria-hidden="true">→</span>
       <div className="atlas-source-plan-stage">
        {work.stageId?
         <button type="button" className="text-link" title={work.stageName}
          onClick={()=>onEditStage(work.stageId)}>{work.stageName}</button>:
         <button type="button" className="action-button"
          onClick={()=>onOpenWork(work.id)}>Выбрать этап</button>}
       </div>
      </div>):
      <div className="atlas-source-plan-unassigned">
       <small>Работ по этому каталогу ещё нет.</small>
       <button type="button" className="action-button"
        aria-label={"Создать работу по каталогу "+folder.name}
        onClick={()=>onSuggestFolder(source.sourceId,folder.commitSha,folder.name)}>
        Создать работу</button>
      </div>}
      {folder.hiddenWorks>0&&<p className="minor">Ещё {folder.hiddenWorks} работ.
       {" "}<button type="button" className="text-link"
        onClick={onOpenWorks}>Открыть все работы</button></p>}
     </div>
    </div>)}
    {!source.folders.length&&<p className="minor">На верхнем уровне этой ветки каталоги не найдены.</p>}
    {source.hiddenKnownFolders>0&&<p className="minor">
     В кратком обзоре скрыто каталогов: {source.hiddenKnownFolders}.
     {" "}Показать больше можно вверху схемы.</p>}
    {source.observationIncomplete&&<p className="minor">
     Сведения об исходниках неполные. Не все каталоги удалось определить.
     {" "}<button type="button" className="text-link" onClick={onOpenSources}>
      Проверить источник</button></p>}
   </>:<div className="atlas-source-plan-unavailable">
    <p className="minor">{source.status==="stale"?
     "Сведения о каталогах относятся к прежней редакции исходников.":
     "Структуру каталогов этой ветки пока не удалось получить."}
     {" "}Существующие работы остаются в плане.</p>
    {source.branch?
     <button type="button" className="action-button"
      aria-label={"Проверить каталоги "+source.repository}
      onClick={()=>onRefreshSource(source.sourceId)} disabled={busy}>
      Проверить каталоги</button>:
     <button type="button" className="action-button"
      aria-label={"Указать ветку для "+source.repository}
      onClick={onOpenSources}>Указать ветку</button>}
   </div>}
  </div>)}
  {!!projection.otherWorks.length&&<div className="atlas-source-plan-other">
   <h4>{projection.sources.length?"Работы без показанной связи с каталогом":
    "Работы и этапы"}</h4>
   {projection.sources.length>0&&<p className="minor">
    Эти работы остаются в плане, даже если каталог не показан.</p>}
   <div className="atlas-source-plan-other-list">
    {projection.otherWorks.map((work:any)=><div key={work.id} className="atlas-source-plan-other-row">
     <div className="atlas-source-plan-other-work">
      <button type="button" className="text-link" title={work.title}
       onClick={()=>onOpenWork(work.id)}>{work.title}</button>
      {projection.sources.length>0&&<small>{work.reason}.</small>}
      {work.predecessorTotal>0&&<details className="atlas-source-plan-dependencies">
       <summary>Предшествующих работ: {work.predecessorTotal}</summary>
       {work.predecessors.map((previous:any)=><button key={previous.id}
        type="button" className="text-link" title={previous.title}
        onClick={()=>onOpenWork(previous.id)}>{previous.title}</button>)}
       {work.predecessorTotal>work.predecessors.length&&<button type="button"
        className="text-link" onClick={()=>onOpenGraph()}>Открыть остальные зависимости</button>}
      </details>}
     </div>
     <div className="atlas-source-plan-other-stage">
      {work.stageId?<button type="button" className="text-link" title={work.stageName}
       onClick={()=>onEditStage(work.stageId)}>{work.stageName}</button>:
       <small>Без этапа</small>}
     </div>
    </div>)}
   </div>
   {projection.hiddenOtherWorks>0&&<p className="minor">
    Ещё {projection.hiddenOtherWorks} работ. {" "}
    <button type="button" className="text-link" onClick={onOpenWorks}>
     Открыть все работы</button></p>}
  </div>}
  {projection.unassignedStages.length>0&&<div className="atlas-source-plan-unused-stages">
   <h4>Этапы без работ</h4>
   <p className="minor">Эти этапы уже записаны в проекте. Работы к ним пока не привязаны.</p>
   <div className="atlas-source-plan-unused-stage-list">
    {projection.unassignedStages.map((stage:any)=><button type="button" key={stage.id}
     className="text-link" title={stage.name} onClick={()=>onEditStage(stage.id)}>
     {stage.name}</button>)}
   </div>
   {projection.hiddenUnassignedStages>0&&<p className="minor">
    Ещё {projection.hiddenUnassignedStages} этапов. {" "}
    <button type="button" className="text-link" onClick={onOpenStages}>
     Открыть все этапы</button>
   </p>}
  </div>}
  {projection.hiddenSources>0&&<p className="minor">Ещё {projection.hiddenSources} источников.
   {" "}<button type="button" className="text-link" onClick={onOpenSources}>
    Открыть все источники</button></p>}
  <div className="atlas-source-plan-actions">
   {projection.workTotal===0&&projection.sources.length===0&&<button type="button"
    className="action-button" onClick={onCreateWork}>Добавить работу</button>}
   <button type="button" className="action-button"
    onClick={onCreateStage}>Добавить этап</button>
   {projection.workTotal>=2&&<button type="button" className="action-button"
    onClick={onAddDependency}>Связать работы</button>}
   {projection.workTotal>0&&<span className="minor">Связей между работами в плане: {projection.dependencyTotal}.
    Изменения появятся только после вашего подтверждения.</span>}
  </div>
 </div>;
}
