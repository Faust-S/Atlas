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
