import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {empty,createProject,editProject,createItem,editItem,connect,createWorkCalendar,serialize} from '../src/core.mjs';
import {addPortfolioLink} from '../src/portfolio.mjs';
import {addPlanningResource} from '../src/resource-planning.mjs';
import {portfolioPlanningProjection} from '../src/portfolio-resources.mjs';
import {portfolioWorkday,filterPortfolioWorkday,localWorkdayDate} from '../src/portfolio-workday.mjs';
import {restoreAtlasDashboardLayout,normalizeAtlasDashboardLayout,DEFAULT_ATLAS_DASHBOARD} from '../src/dashboard-layout.mjs';
import {desktopLoadPortfolio} from './fixtures/desktop-portfolio-120.mjs';
const asOf='2026-12-05';
const source=path=>readFileSync(new URL(path,import.meta.url),'utf8');
function setup(name='Installation',startDate='2026-12-01',status='active'){
 const p=createProject(empty(),{name});return {p:p.id,s:editProject(p.state,p.id,{startDate,status})};
}
function add(f,title,patch={}){
 const r=createItem(f.s,f.p,{title});f.s=editItem(r.state,f.p,r.id,patch);return r.id;
}
function row(view,id,pid){return view.rows.find(r=>r.workId===id&&(!pid||r.projectId===pid))}
const overview=(f,days=1)=>portfolioWorkday(f.s,{asOf,days});
test('Daily overview separates current activity, missing facts, conditional readiness, waits, and later work',()=>{
 const f=setup();const ready=add(f,'Prepare',{estimateDays:0,notBeforeDate:asOf}),waiting=add(f,'Mount'),later=add(f,'Inspect later',{notBeforeDate:'2026-12-08'}),
  progress=add(f,'Fabricate',{estimateDays:8,state:'in_progress',actualStartDate:'2026-12-02'}),done=add(f,'Receipt',{state:'done',actualFinishDate:'2026-12-04'}),
  declared=add(f,'Reported finish',{state:'done'}),blocked=add(f,'Blocked',{state:'blocked'}),late=add(f,'Missed control',{dueDate:'2026-12-04'});
 f.s=connect(f.s,f.p,ready,waiting);const before=serialize(f.s),day=overview(f),week=overview(f,7);
 assert.equal(day.until,asOf);assert.equal(week.until,'2026-12-11');
 assert.deepEqual(day.totals,{attention:3,progress:1,ready:1,waiting:1,later:1,recorded:1,inactive:0});
 assert.equal(row(day,progress).category,'progress');assert.match(row(day,progress).reasons.join(' '),/оставшуюся длительность/);
 assert.equal(row(day,declared).category,'attention');assert.match(row(day,declared).reasons.join(' '),/без фактического финиша/);
 assert.equal(row(day,blocked).category,'attention');assert.equal(row(day,late).category,'attention');
 assert.equal(row(day,ready).category,'ready');assert.equal(row(day,ready).resourceUnlinked,true);assert.match(row(day,ready).reasons.join(' '),/Нет плановой привязки/);
 assert.equal(row(day,waiting).category,'waiting');assert.equal(row(day,done).category,'recorded');assert.match(row(day,done).reasons.join(' '),/приёмка результата не установлена/);
 assert.equal(row(day,later).category,'later');assert.equal(row(week,later).category,'ready');assert.equal(serialize(f.s),before);
});
test('Past planned dates require a new assessment rather than implying readiness now',()=>{
 const f=setup();const a=add(f,'Past start'),b=add(f,'Past finish',{state:'in_progress',actualStartDate:'2026-12-01'});
 const view=overview(f);assert.equal(row(view,a).category,'attention');assert.match(row(view,a).reasons.join(' '),/Плановая дата начала прошла/);
 assert.equal(row(view,b).category,'attention');assert.match(row(view,b).reasons.join(' '),/Расчётный финиш по плану прошёл/);
});
test('Declared predecessor completion without a dated finish never appears as ready',()=>{
 const f=setup('Installation','2026-12-04');const a=add(f,'Delivery',{state:'done'}),b=add(f,'Assembly');f.s=connect(f.s,f.p,a,b);
 assert.equal(row(overview(f),b).category,'attention');assert.match(row(overview(f),b).reasons.join(' '),/Уточнить дату завершения предшественников/);
 f.s=editItem(f.s,f.p,a,{actualFinishDate:'2026-12-03'});assert.equal(row(overview(f),b).category,'ready');
 f.s=editItem(f.s,f.p,a,{actualFinishDate:'2026-12-06'});assert.equal(row(overview(f),b).category,'attention');
});
test('Shared original fact inspection detects conflicting dates and edges without changing the plan',()=>{
 const f=setup(),a=add(f,'Predecessor',{state:'done',actualFinishDate:'2026-12-04'}),b=add(f,'Successor',{state:'in_progress',actualStartDate:'2026-12-03'}),c=add(f,'Inconsistent finish',{actualFinishDate:'2026-12-04'}),d=add(f,'Started without date',{state:'in_progress'});
 f.s=connect(f.s,f.p,a,b);const view=overview(f);
 assert.equal(row(view,b).category,'attention');assert.match(row(view,b).reasons.join(' '),/не согласуется с предшественником/);
 assert.equal(row(view,c).category,'attention');assert.equal(row(view,d).category,'attention');
});
test('Inactive projects cannot supply ready works, and declared project completion is not Work completion',()=>{
 const f=setup(),a=add(f,'Work');f.s=editProject(f.s,f.p,{status:'paused'});assert.equal(row(overview(f),a).category,'inactive');
 f.s=editProject(f.s,f.p,{status:'cancelled'});assert.equal(row(overview(f),a).category,'inactive');
 f.s=editProject(f.s,f.p,{status:'completed'});assert.equal(row(overview(f),a).category,'attention');
});
test('Missing project dates and unavailable predecessor projects are never ready',()=>{
 const f=setup('Supply',null),a=add(f,'Supply kit');assert.equal(row(overview(f),a).category,'attention');
 const other=createProject(f.s,{name:'Assembly'});let s=editProject(other.state,other.id,{startDate:'2026-12-01',status:'active'});
 const target=createItem(s,other.id,{title:'Mount'});s=addPortfolioLink(target.state,{from:f.p,to:other.id});
 assert.equal(row(portfolioWorkday(s,{asOf}),target.id).category,'waiting');
});
test('Use actual canonical resource intervals, and do not reuse a stale calculated projection',()=>{
 const f=setup('Installation',asOf);const resource=addPlanningResource(f.s,{label:'Crane',capacityPct:100});f.s=resource.state;
 const a=add(f,'Assembly A',{resourceId:resource.id,allocationPct:100}),b=add(f,'Assembly B',{resourceId:resource.id,allocationPct:100});
 const cached=portfolioPlanningProjection(f.s),v=portfolioWorkday(f.s,{asOf,projection:cached});
 assert.equal(row(v,a).category,'attention');assert.match(row(v,a).reasons.join(' '),/Перегрузка этой работы/);
 f.s=editItem(f.s,f.p,b,{notBeforeDate:'2026-12-07'});
 const recalculated=portfolioWorkday(f.s,{asOf,projection:cached});assert.equal(row(recalculated,a).category,'ready');assert.equal(row(recalculated,b).category,'later');
});
test('Seven civil dates use the existing pinned working calendar and retain future milestones',()=>{
 const f=setup('Calendar','2026-12-05');const calendar=createWorkCalendar(f.s,{name:'Weekdays',weekdays:[1,2,3,4,5],excludedDates:['2026-12-07'],source:{kind:'entered_by_user',reference:null}});f.s=calendar.state;
 const a=add(f,'Working days',{estimateDays:1,durationUnit:'working_days',calendarBasis:{id:calendar.id,version:1}});
 assert.equal(row(overview(f),a).category,'later');assert.equal(row(overview(f,7),a).startDate,'2026-12-08');assert.equal(row(overview(f,7),a).category,'ready');
 const week=portfolioWorkday(f.s,{asOf:'2026-12-29',days:7});assert.equal(week.until,'2027-01-04');
 for(const opts of [{asOf:'2026-02-30'},{asOf,days:8},{asOf:'9999-12-30',days:7}])assert.throws(()=>portfolioWorkday(f.s,opts),/период/);
 assert.equal(localWorkdayDate(new Date(2026,11,5,12)),'2026-12-05');
});
test('Every one of 120 projects and 1520 works is represented exactly once; searches retain both project and Work IDs',()=>{
 const s=desktopLoadPortfolio(),p=s.projects[118];for(let i=10;i<330;i++)p.items.push({...p.items[9],id:'load-work-118-'+i,title:'Dense Work '+String(i).padStart(4,'0')});
 s.portfolioLinks=Array.from({length:119},(_,i)=>({id:'link-'+i,kind:'blocks',from:'load-project-0',to:'load-project-'+(i+1),note:'Dependency'}));
 const cached=portfolioPlanningProjection(s),before=serialize(s),at=performance.now();
 const view=portfolioWorkday(s,{asOf,projection:cached});
 assert.equal(view.rows.length,1520);assert.equal(Object.values(view.totals).reduce((a,b)=>a+b,0),1520);
 assert.equal(new Set(view.rows.map(r=>JSON.stringify([r.projectId,r.workId]))).size,1520);
 const exact=filterPortfolioWorkday(view,'period','Dense Work 0329');assert.equal(exact.length,1);assert.equal(exact[0].projectId,p.id);assert.equal(exact[0].workId,'load-work-118-329');
 assert.equal(filterPortfolioWorkday(view,'period','not found').length,0);assert.equal(serialize(s),before);
 assert.deepEqual(portfolioWorkday(s,{asOf,projection:cached}),view);
 console.log('ATLAS_WORKDAY_SCALE_PASS works='+view.rows.length+' ms='+Math.round(performance.now()-at));
});
test('Project and Work form a pair even when different projects use the same Work identity',()=>{
 const f=setup('First'),id=add(f,'Shared work');const second=createProject(f.s,{name:'Second'});let s=editProject(second.state,second.id,{startDate:'2026-12-01',status:'active'});
 const another=createItem(s,second.id,{title:'Shared work'});s=another.state;s.projects.find(p=>p.id===second.id).items[0].id=id;
 const view=portfolioWorkday(s,{asOf}),rows=filterPortfolioWorkday(view,'period','Shared work');assert.equal(rows.length,2);
 assert.deepEqual(new Set(rows.map(r=>r.projectId)),new Set([f.p,second.id]));assert.ok(rows.every(r=>r.workId===id));
});
test('Dashboard layout only migrates the old default, preserves custom or intentionally hidden workday on restart',()=>{
 const prior=DEFAULT_ATLAS_DASHBOARD.filter(id=>id!=='workday');assert.deepEqual(restoreAtlasDashboardLayout(prior),[...DEFAULT_ATLAS_DASHBOARD]);
 assert.deepEqual(restoreAtlasDashboardLayout(['resources','metrics']),['resources','metrics']);assert.deepEqual(restoreAtlasDashboardLayout([]),[]);
 assert.deepEqual(normalizeAtlasDashboardLayout(prior),prior);
 const home=source('../desktop/src/AtlasDashboard.tsx');assert.match(home,/localStorage.getItem\(LAYOUT_REVISION\)==="1"\?normalizeAtlasDashboardLayout/);
 assert.match(home,/localStorage.setItem\(LAYOUT_REVISION,"1"\)/);
});
test('Workday navigates by exact project and work identity to original Work and execution review without mutations',()=>{
 const home=source('../desktop/src/AtlasDashboard.tsx'),widget=source('../desktop/src/AtlasWorkday.tsx'),main=source('../desktop/src/main.tsx'),forecast=source('../desktop/src/ExecutionForecast.tsx');
 assert.match(home,/case "workday":return <AtlasWorkday/);assert.match(widget,/onReview\(row.projectId,row.workId\)/);assert.match(widget,/onWork\(row.projectId,row.workId\)/);
 assert.match(main,/onWork=\{\(pid,wid\)=>openPortfolioWorkResults\(pid,"",wid\)\} onReviewWork=\{openDailyExecution\}/);
 const route=main.slice(main.indexOf('const openDailyExecution='),main.indexOf('const inspectPortfolioSignal='));
 assert.match(route,/requireClosedForm\(\)/);assert.match(route,/setTab\("reality"\);setExecutionWorkJump\(\{projectId:id,workId\}\)/);assert.doesNotMatch(route,/mutate\(|save\(|nativeInvoke\(/);
 assert.match(forecast,/!focusedWorkId\|\|r.id===focusedWorkId/);assert.match(forecast,/Все работы проекта/);assert.match(forecast,/workHeading.current\?\.scrollIntoView\(\{block:"start",behavior:"auto"\}\)/);
 assert.match(widget,/onView\(\{asOf,days,category,query,page:current,expanded\}\)/);assert.match(main,/workdayView.current=view/);
 assert.doesNotMatch(widget,/localStorage|mutate\(|save\(|nativeInvoke\(|scheduleProject\(/);
});
