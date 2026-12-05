// Read-only organization of the current portfolio, using the existing planning
// readiness, capacity and execution-input inspection. No second scheduler or Store.
import {portfolioPlanningProjection} from './portfolio-resources.mjs';
import {projectWorkPlanReadiness} from './work-plan-readiness.mjs';
import {recordedExecutionIssues} from './execution-forecast.mjs';
const DAY=86400000;
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
 Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const order={critical:0,high:1,normal:2,low:3};
const categories=['attention','progress','ready','waiting','later','recorded','inactive'];
export function localWorkdayDate(now=new Date()){
 return String(now.getFullYear()).padStart(4,'0')+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0');
}
/** @param {any} snapshot @param {{asOf:string,days?:number,projection?:any}} options */
export function portfolioWorkday(snapshot,{asOf,days=1,projection=null}){
 if(!date(asOf)||![1,7].includes(days))throw Error('Укажите действительную дату рабочего периода');
 const until=new Date(Date.parse(asOf+'T00:00:00Z')+(days-1)*DAY).toISOString().slice(0,10);
 if(!date(until))throw Error('Рабочий период выходит за допустимый календарь');
 const view=projection?.snapshot===snapshot?projection:portfolioPlanningProjection(snapshot);
 const rows=[];
 const totals=Object.fromEntries(categories.map(key=>[key,0]));
 for(const project of snapshot.projects){
  const readiness=projectWorkPlanReadiness(snapshot,project.id,{portfolio:view.schedule,resources:view.resources,scheduleMemo:view.memo});
  const plan=new Map(readiness.rows.map(row=>[row.id,row]));
  const facts=recordedExecutionIssues(project,asOf);
  const current=view.schedule.byId.get(project.id);
  const byId=new Map(project.items.map(w=>[w.id,w]));
  const predecessors=new Map();
  for(const edge of project.dependencies){
   if(!predecessors.has(edge.to))predecessors.set(edge.to,[]);
   predecessors.get(edge.to).push(byId.get(edge.from));
  }
  for(const w of project.items){
   const p=plan.get(w.id),f=facts.get(w.id),reasons=[];
   const factIssues=[...f.issues,...f.relations];
   const historical=Boolean(w.actualStartDate||w.actualFinishDate);
   const begun=w.state==='in_progress'||Boolean(w.actualStartDate);
   const missedStart=!begun&&Boolean(p.startDate&&p.startDate<asOf);
   const missedFinish=begun&&Boolean(p.startDate&&p.startDate<asOf&&p.finishDate&&p.finishDate<=asOf);
   const mismatch=Boolean(w.actualFinishDate&&w.state!=='done'||!w.actualFinishDate&&w.state==='done'||
    w.actualStartDate&&w.state==='todo'||w.state==='in_progress'&&!w.actualStartDate);
   if(w.actualFinishDate&&w.state!=='done')reasons.push('Введён финиш, но состояние работы не согласовано');
   if(w.state==='in_progress'&&!w.actualStartDate)reasons.push('Не введено фактическое начало');
   if(w.state==='todo'&&w.actualStartDate)reasons.push('Введено начало, но работа отмечена запланированной');
   const unconfirmed=(predecessors.get(w.id)??[]).filter(prev=>prev?.state==='done'&&(!prev.actualFinishDate||prev.actualFinishDate>asOf));
   if(unconfirmed.length&&!w.actualFinishDate)reasons.push('Уточнить дату завершения предшественников: '+unconfirmed.map(prev=>prev.title).join(', '));
   let category;
   if(project.status==='cancelled'||project.status==='paused'){
    category='inactive';reasons.push(project.status==='cancelled'?'Проект отменён':'Проект приостановлен');
   }else if(project.status==='completed'&&!w.actualFinishDate){
    category='attention';reasons.push('Завершение проекта заявлено, но финиш работы не введён');
   }else if(mismatch||factIssues.length){category='attention';reasons.push(...factIssues);if(w.state==='done'&&!w.actualFinishDate)reasons.push('Выполнение заявлено без фактического финиша')}
   else if(f.actualFinish){category='recorded';reasons.push('Введён фактический финиш; приёмка результата не установлена')}
   else if(w.dueDate&&w.dueDate<asOf){category='attention'}
   else if(!begun&&p.startDate&&p.startDate>until&&!(w.dueDate&&w.dueDate<=until)){category='later'}
   else if(p.status==='blocked'||p.status==='review'||p.status==='no_dates'||unconfirmed.length){category='attention';if(w.state==='blocked')reasons.push('Уточнить возможную дату возобновления')}
   else if(begun){
    category=missedFinish||p.predecessorWorks.length||p.waitingProjects.length||current.unavailableOrigins.length||p.resourceReview?'attention':'progress';
    reasons.push('Уточнить оставшуюся длительность на текущую дату оценки');
   }else if(p.status==='waiting'){category='waiting'}
   else if(p.status==='ready'){category=missedStart?'attention':'ready';if(!missedStart)reasons.push('Нет известных препятствий по записанному плану')}
   else{category='attention';reasons.push('Уточнить состояние работы')}
   if(!['recorded','inactive'].includes(category)){
    reasons.push(...p.reasons);
    if(w.dueDate&&w.dueDate<asOf)reasons.push('Контрольная дата работы прошла; финиш требует уточнения');
    if(missedStart&&!historical)reasons.push('Плановая дата начала прошла; фактическое начало не введено');
    if(missedFinish)reasons.push('Расчётный финиш по плану прошёл; уточните остаток');
   }
   totals[category]++;
   rows.push({projectId:project.id,projectName:project.name,workId:w.id,title:w.title,priority:w.priority??'normal',category,
    startDate:p.startDate,finishDate:p.finishDate,dueDate:w.dueDate??null,actualStart:f.actualStart,actualFinish:f.actualFinish,
    reasons:[...new Set(reasons)],resourceUnlinked:p.resourceUnlinked});
  }
 }
 rows.sort((a,b)=>categories.indexOf(a.category)-categories.indexOf(b.category)||order[a.priority]-order[b.priority]||
  (a.dueDate??a.startDate??'9999-12-31').localeCompare(b.dueDate??b.startDate??'9999-12-31')||
  a.projectName.localeCompare(b.projectName,'ru')||a.title.localeCompare(b.title,'ru')||a.projectId.localeCompare(b.projectId)||a.workId.localeCompare(b.workId));
 return {revision:snapshot.revision,asOf,until,days,rows,totals,periodCount:totals.attention+totals.progress+totals.ready+totals.waiting};
}
export function filterPortfolioWorkday(view,category,query=''){
 if(category!=='period'&&!categories.includes(category))throw Error('Неизвестный фильтр рабочего дня');
 const q=query.trim().toLocaleLowerCase('ru-RU');
 return view.rows.filter(r=>(category==='period'?categories.slice(0,4).includes(r.category):r.category===category)&&
  (!q||[r.projectName,r.title,r.projectId,r.workId].some(v=>v.toLocaleLowerCase('ru-RU').includes(q))));
}
