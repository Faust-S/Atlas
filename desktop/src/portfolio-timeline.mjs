// A read-only viewport of the ORIGINAL portfolioSchedule projection.
// Neither a second planner nor a factual progress estimate. Dates are civil
// boundaries; local planned finish and dependency-adjusted finish are distinct.
const DAY=86400000,MIN=Date.parse("0000-01-01T00:00:00Z")/DAY,MAX=Date.parse("9999-12-31T00:00:00Z")/DAY;
function civil(value){
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
 const n=Date.parse(value+"T00:00:00Z")/DAY;
 return Number.isSafeInteger(n)&&n>=MIN&&n<=MAX&&date(n)===value?n:null;
}
const date=n=>new Date(n*DAY).toISOString().slice(0,10);
const knownInterval=(start,finish)=>{
 const a=civil(start),b=civil(finish);
 return a!==null&&b!==null&&b>=a?{a,b}:null;
};
/**
 * @param {any} schedule The existing exact projection (not a snapshot).
 * @param {{query?:string,filter?:"all"|"risk"|"unknown"|"shifted",sort?:"finish"|"risk"|"name"}} [options]
 */
export function portfolioTimelineModel(schedule,{query="",filter="all",sort="finish"}={}){
 if(!["all","risk","unknown","shifted"].includes(filter)||!["finish","risk","name"].includes(sort))
  throw Error("Некорректный фильтр графика портфеля");
 const q=query.trim().toLocaleLowerCase("ru-RU"),rows=[];
 let first=null,last=null;
 for(const source of schedule.rows){
  if(q&&!source.name.toLocaleLowerCase("ru-RU").includes(q)&&!source.id.toLocaleLowerCase("ru-RU").includes(q))continue;
  if(filter==="risk"&&!(source.deadlineSlipDays>0)||filter==="unknown"&&source.projectedFinish!==null||
   filter==="shifted"&&!(source.shiftDays>0))continue;
  const plan=knownInterval(source.declaredStart,source.plannedFinish);
  const forecast=knownInterval(source.projectedStart,source.projectedFinish);
  const deadline=civil(source.deadline);
  for(const n of [plan?.a,plan?.b,forecast?.a,forecast?.b,deadline]){
   if(n==null)continue;first=first===null?n:Math.min(first,n);last=last===null?n:Math.max(last,n);
  }
  rows.push({source,plan,forecast,deadline});
 }
 const byName=(a,b)=>a.source.name.localeCompare(b.source.name,"ru-RU",{numeric:true})||a.source.id.localeCompare(b.source.id);
 const byFinish=(a,b)=>(a.forecast?.b??Infinity)-(b.forecast?.b??Infinity)||byName(a,b);
 rows.sort(sort==="name"?byName:sort==="risk"?(a,b)=>(b.source.deadlineSlipDays??-1)-(a.source.deadlineSlipDays??-1)||byFinish(a,b):byFinish);
 return {rows,total:schedule.rows.length,from:first===null?null:date(first),until:last===null?null:date(last)};
}
/** Shift/clamp a fixed-width window within supported civil dates.
 * @param {string} value @param {number} delta @param {number} days
 */
export function shiftPortfolioTimelineDate(value,delta,days){
 const n=civil(value);
 if(n===null||!Number.isSafeInteger(delta)||!Number.isSafeInteger(days)||days<1||days>366)
  throw Error("Некорректный период графика портфеля");
 return date(Math.max(MIN,Math.min(MAX-days,n+delta)));
}
/**
 * The time scale is fixed across all pages of the same matching set.
 * Out-of-window intervals stay in the list; unknown intervals never create
 * a bar; clipped intervals and exact zero-duration milestones stay distinct.
 * @param {ReturnType<typeof portfolioTimelineModel>} model
 * @param {{offset?:number,limit?:number,startDate?:string|null,days?:number|null}} [options]
 */
export function portfolioTimelinePage(model,{offset=0,limit=8,startDate=null,days=null}={}){
 if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>12)
  throw Error("Некорректная страница графика портфеля");
 if(days!==null&&(!Number.isSafeInteger(days)||days<1||days>366))
  throw Error("Некорректный период графика портфеля");
 const requestedStart=startDate??model.from;
 const dateStart=days===null?model.from:requestedStart===null?null:shiftPortfolioTimelineDate(requestedStart,0,days);
 const from=civil(dateStart),to=from===null?null:days===null?civil(model.until):from+days;
 const span=from===null?1:Math.max(1,to-from);
 const percent=n=>(n-from)/span*100;
 function interval(pair){
  if(!pair)return {kind:"unknown",start:null,finish:null,left:null,width:null,clippedStart:false,clippedFinish:false};
  const {a,b}=pair,start=date(a),finish=date(b),clippedStart=a<from,clippedFinish=b>to;
  const kind=a===b?"milestone":"interval";
  const outside=from===null||to===null||b<from||a>to||
   (kind==="interval"&&(b===from||a===to));
  if(outside)return {kind:b<=from?"before":"after",start,finish,left:null,width:null,clippedStart,clippedFinish};
  const left=Math.max(from,a),right=Math.min(to,b);
  return {kind,start,finish,left:percent(left),width:percent(right)-percent(left),clippedStart,clippedFinish};
 }
 function marker(n){
  if(n===null)return {date:null,kind:"unknown",left:null};
  if(n<from)return {date:date(n),kind:"before",left:null};
  if(n>to)return {date:date(n),kind:"after",left:null};
  return {date:date(n),kind:"visible",left:percent(n)};
 }
 return {from:dateStart,until:to===null?null:date(to),total:model.total,matching:model.rows.length,offset,limit,
  rows:model.rows.slice(offset,offset+limit).map(row=>({source:row.source,plan:interval(row.plan),forecast:interval(row.forecast),deadline:marker(row.deadline)}))};
}
