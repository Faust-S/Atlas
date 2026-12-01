// Only a saved-head navigation intent. The existing Atlas screens and
// Worker own every calculation and every subsequent ordinary plan proposal.
const invalid=()=>{throw Error("Недействительные условия предложения по плану.");};
const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const fields=(v,required,optional=[])=>obj(v)&&required.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>required.includes(k)||optional.includes(k));
const id=v=>typeof v==="string"&&v.length>0&&v.length<=256&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const rev=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&Number.isSafeInteger(Number(v));
const gen=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const date=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+"T00:00:00Z"))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
const int=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
const ids=(v,max,min=0)=>Array.isArray(v)&&v.length>=min&&v.length<=max&&v.every(id)&&new Set(v).size===v.length;
const work=v=>fields(v,["projectId","workId"])&&id(v.projectId)&&id(v.workId);
const key=w=>JSON.stringify([w.projectId,w.workId]);
export function parsePlanningReview(raw){
 if(!fields(raw,["kind","source","operation","optionId","input"])||raw.kind!=="ATLAS_PLANNING_REVIEW/1"||
  !fields(raw.source,["generation","revision","snapshotSha256"])||!gen(raw.source.generation)||!rev(raw.source.revision)||
  !sha(raw.source.snapshotSha256)||!id(raw.optionId))invalid();
 const i=raw.input;
 if(raw.operation==="project.recovery"){
  if(!fields(i,["projectId","options","changeIds","includeCombined"])||!id(i.projectId)||raw.optionId!=="combined"||
   i.includeCombined!==true||!ids(i.changeIds,2,2))invalid();
  const o=i.options;
  if(!fields(o,["asOf","remaining","usePlanForUnstarted","includePortfolioImpact","includeResources"])||!date(o.asOf)||
   !["usePlanForUnstarted","includePortfolioImpact","includeResources"].every(k=>typeof o[k]==="boolean")||
   !Array.isArray(o.remaining)||o.remaining.length>10000||!o.remaining.every(r=>fields(r,["workId"],["days","readyDate"])&&
   id(r.workId)&&(r.days==null||int(r.days,36500))&&(r.readyDate==null||date(r.readyDate)))||
   new Set(o.remaining.map(r=>r.workId)).size!==o.remaining.length)invalid();
 }else if(raw.operation==="resource.compare"){
  if(!fields(i,["resourceId","selection"])||!id(i.resourceId))invalid();
  const s=i.selection;
  if(!fields(s,["focus","targetResourceIds","workDelayDays","projectDelayDays","allowSequence"],
     ["companion","additionalWorks","companionTargetResourceIds"])||!work(s.focus)||
   (s.companion!=null&&!work(s.companion))||!ids(s.targetResourceIds,3)||
   !int(s.workDelayDays,7)||!int(s.projectDelayDays,7)||typeof s.allowSequence!=="boolean")invalid();
  const extra=s.additionalWorks??[],targets=s.companionTargetResourceIds??[];
  if(!Array.isArray(extra)||extra.length>2||!extra.every(work)||!ids(targets,3)||
   (!s.companion&&(extra.length||targets.length))||
   s.allowSequence&&(!s.companion||s.focus.projectId!==s.companion.projectId))invalid();
  const works=[s.focus,...(s.companion?[s.companion]:[]),...extra].map(key);
  if(new Set(works).size!==works.length||!(s.targetResourceIds.length||targets.length||s.workDelayDays||s.projectDelayDays||s.allowSequence))invalid();
 }else invalid();
 if(new TextEncoder().encode(JSON.stringify(raw)).length>256*1024)invalid();
 return structuredClone(raw);
}
export function assertPlanningReviewCurrent(snapshot,generation,raw){
 const request=parsePlanningReview(raw);
 if(request.source.generation!==generation||request.source.revision!==String(snapshot.revision))
  throw Error("Предложение относится к другой сохранённой редакции. Пересчитайте его в Agent.");
 const i=request.input;
 if(request.operation==="project.recovery"){
  const p=snapshot.projects.find(p=>p.id===i.projectId);
  if(!p||!i.changeIds.every(id=>(p.changes??[]).some(c=>c.id===id&&!c.planAppliedAt&&
    ["proposed","deferred","approved","in_progress"].includes(c.status)&&c.planAmendments?.length))||
   !i.options.remaining.every(r=>p.items.some(w=>w.id===r.workId)))invalid();
 }else{
  const refs=[i.selection.focus,...(i.selection.companion?[i.selection.companion]:[]),...(i.selection.additionalWorks??[])];
  if(!refs.every(r=>snapshot.projects.some(p=>p.id===r.projectId&&p.items.some(w=>w.id===r.workId))))invalid();
 }
 return request;
}
