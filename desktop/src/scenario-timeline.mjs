// Presentation of existing amendment preview dates. Not CPM or occupancy.
// Both lanes share the exact same civil-date scale. Unknown dates never
// acquire a synthetic bar; a zero-duration milestone remains a point.
const DAY=86400000;
const civil=value=>{
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
 const n=Date.parse(value+"T00:00:00Z")/DAY;
 return Number.isSafeInteger(n)&&new Date(n*DAY).toISOString().slice(0,10)===value?n:null;
};
const date=n=>new Date(n*DAY).toISOString().slice(0,10);
function interval(row){
 if(!row)return {kind:"absent",start:null,finish:null};
 const start=civil(row.start),finish=civil(row.finish);
 if(start===null||finish===null||finish<start)return {kind:"unknown",start:null,finish:null};
 return {kind:start===finish?"milestone":"interval",start,finish};
}
/**
 * @param {any[]} workRows Exact workRows from an existing amendment preview.
 * @param {{offset?:number,limit?:number}} [options]
 */
export function scenarioTimeline(workRows,{offset=0,limit=6}={}){
 if(!Array.isArray(workRows)||!Number.isSafeInteger(offset)||offset<0||
    !Number.isSafeInteger(limit)||limit<1||limit>12)throw Error("Invalid scenario viewport");
 const page=workRows.slice(offset,offset+limit).map(w=>({
  projectId:w.projectId,projectName:w.projectName,workId:w.workId,title:w.title,
  before:interval(w.before),after:interval(w.after),
  beforeCritical:w.before?.critical===true,afterCritical:w.after?.critical===true,
  beforeResource:w.beforeResource??null,afterResource:w.afterResource??null
 }));
 const known=page.flatMap(r=>[r.before,r.after]).filter(r=>r.start!==null);
 const from=known.length?Math.min(...known.map(r=>r.start)):null;
 const until=known.length?Math.max(...known.map(r=>r.finish)):null;
 const span=from===null?1:Math.max(1,until-from);
 const lane=r=>r.start===null?{kind:r.kind,startDate:null,finishDate:null,left:null,width:null}:{
  kind:r.kind,startDate:date(r.start),finishDate:date(r.finish),
  left:(r.start-from)/span*100,width:(r.finish-r.start)/span*100
 };
 return {total:workRows.length,offset,limit,from:from===null?null:date(from),until:until===null?null:date(until),
  rows:page.map(r=>({...r,before:lane(r.before),after:lane(r.after)}))};
}


/** Exact existing baseline comparison rows, not a second execution model. */
export function filterPlanFactRows(rows,{filter="changed",query=""}={}){
 if(!["all","changed","forecast-late","actual-late","partial","no-fact","structural"].includes(filter))
  throw Error("Некорректный фильтр контрольного плана");
 const q=query.trim().toLocaleLowerCase("ru-RU");
 return rows.filter(row=>{
  if(q&&!row.title.toLocaleLowerCase("ru-RU").includes(q)&&!row.id.toLocaleLowerCase("ru-RU").includes(q))return false;
  switch(filter){
   case "changed":return row.changed;
   case "forecast-late":return row.shiftDays>0;
   case "actual-late":return row.actualShiftDays>0;
   case "partial":return !row.removed&&Boolean(row.actualStart)!==Boolean(row.actualFinish);
   case "no-fact":return !row.removed&&!row.actualStart&&!row.actualFinish;
   case "structural":return row.added||row.removed;
   default:return true;
  }
 });
}
function factInterval(row){
 if(row.removed)return interval(null);
 const start=civil(row.actualStart),finish=civil(row.actualFinish);
 if(start===null&&finish===null)return {kind:"unknown",start:null,finish:null};
 if(finish===null)return {kind:"start-only",start,finish:null};
 if(start===null)return {kind:"finish-only",start:null,finish};
 return interval({start:row.actualStart,finish:row.actualFinish});
}
/** Common scale across ALL matching rows; only page geometry is materialized.
 * A single recorded endpoint is a marker, never an implied duration.
 * @param {any[]} rows Canonical comparePlanBaseline().rows (optionally filtered).
 * @param {{offset?:number,limit?:number,anchorDate?:string|null}} [options]
 */
export function planFactTimeline(rows,{offset=0,limit=6,anchorDate=null}={}){
 if(!Array.isArray(rows)||!Number.isSafeInteger(offset)||offset<0||
    !Number.isSafeInteger(limit)||limit<1||limit>12)throw Error("Invalid plan/fact viewport");
 const tracks=row=>[
  interval(row.added?null:{start:row.referenceStart,finish:row.referenceFinish}),
  interval(row.removed?null:{start:row.forecastStart,finish:row.forecastFinish}),
  factInterval(row)
 ];
 const anchor=civil(anchorDate);
 let from=anchor,until=anchor;
 for(const row of rows)for(const track of tracks(row))for(const n of [track.start,track.finish]){
  if(n===null)continue;
  from=from===null?n:Math.min(from,n);until=until===null?n:Math.max(until,n);
 }
 const span=from===null?1:Math.max(1,until-from);
 function geometry(t){
  const first=t.start??t.finish;
  return {kind:t.kind,startDate:t.start===null?null:date(t.start),finishDate:t.finish===null?null:date(t.finish),
   left:first===null?null:(first-from)/span*100,width:t.start===null||t.finish===null?null:(t.finish-t.start)/span*100};
 }
 return {total:rows.length,from:from===null?null:date(from),until:until===null?null:date(until),anchorLeft:anchor===null?null:(anchor-from)/span*100,
  rows:rows.slice(offset,offset+limit).map(row=>{
   const [reference,forecast,actual]=tracks(row).map(geometry);
   return {row,reference,forecast,actual};
  })};
}

/** Read-only adapter for exact residual CPM dates; reuse plan/fact geometry.
 * @param {any[]} rows
 * @param {{asOf:string,offset?:number,limit?:number}} options
 */
export function executionTimeline(rows,{asOf,offset=0,limit=8}){
 if(!Array.isArray(rows)||civil(asOf)===null)throw Error("Invalid execution viewport");
 return planFactTimeline(rows.map(row=>({...row,
  referenceStart:row.currentPlanStart,referenceFinish:row.currentPlanFinish,
  forecastStart:row.projectedStart,forecastFinish:row.projectedFinish,
  added:false,removed:false
 })),{offset,limit,anchorDate:asOf});
}
