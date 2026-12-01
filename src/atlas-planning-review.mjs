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
 if(!fields(raw,["kind","source","operation","optionId","input"],["reviewRef"])||raw.kind!=="ATLAS_PLANNING_REVIEW/1"||
  !fields(raw.source,["generation","revision","snapshotSha256"])||!gen(raw.source.generation)||!rev(raw.source.revision)||
  !sha(raw.source.snapshotSha256)||!id(raw.optionId)||(Object.hasOwn(raw,"reviewRef")&&!sha(raw.reviewRef)))invalid();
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

const referencePrefix=ref=>"iwxa:atlas:review:"+ref+":";
const canonical=value=>JSON.stringify(value,(_key,v)=>obj(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const same=(a,b)=>canonical(a)===canonical(b);
const normalizedForecast=o=>({...o,remaining:o.remaining.filter(r=>r.days!=null||r.readyDate!=null).map(r=>({workId:r.workId,days:r.days??null,readyDate:r.readyDate??null})).sort((a,b)=>a.workId<b.workId?-1:a.workId>b.workId?1:0)});
const normalizedSelection=s=>({...s,companion:s.companion??null,additionalWorks:s.additionalWorks??[],companionTargetResourceIds:s.companionTargetResourceIds??[]});
function equivalentInput(request,input){
 if(request.operation==="project.recovery"){
  return request.input.projectId===input.projectId&&same(request.input.changeIds,input.changeIds)&&input.includeCombined===true&&
   same(normalizedForecast(request.input.options),normalizedForecast(input.options));
 }
 return request.input.resourceId===input.resourceId&&same(normalizedSelection(request.input.selection),normalizedSelection(input.selection));
}

// Use the existing Change.reference. Only new ordinary proposals prepared
// from the exact selected calculation are linked. No new Store or write API.
export function linkPlanningReview(before,next,refs,raw,actual){
 if(!raw?.reviewRef)return {state:next,linked:false};
 const request=parsePlanningReview(raw);
 if(request.source.revision!==String(before.revision)||request.operation!==actual.operation||
    request.optionId!==actual.optionId||!equivalentInput(request,actual.input))return {state:next,linked:false};
 if(!Array.isArray(refs)||refs.length<1||refs.length>4||
    new Set(refs.map(r=>JSON.stringify([r.projectId,r.changeId]))).size!==refs.length)invalid();
 const prefix=referencePrefix(request.reviewRef);
 if(before.projects.some(p=>(p.changes??[]).some(c=>typeof c.reference==="string"&&c.reference.startsWith(prefix))))
  throw Error("По этому предложению уже есть связанные заявки.");
 const state=structuredClone(next);
 for(const [index,r] of refs.entries()){
  const old=before.projects.find(p=>p.id===r.projectId),p=state.projects.find(p=>p.id===r.projectId);
  const c=p?.changes?.find(c=>c.id===r.changeId);
  if(!old||old.changes?.some(c=>c.id===r.changeId)||!c||c.status!=="proposed"||
     c.planAppliedAt||!c.planAmendments?.length||c.reference!=null)invalid();
  c.reference=prefix+request.source.revision+":"+refs.length+":"+(index+1);
 }
 return {state,linked:true};
}

// Report ordinary saved changes and original decision records. Application
// is historical, not proof that later edits still match or work is complete.
export function inspectPlanningReview(snapshot,input){
 if(!fields(input,["reviewRef","sourceRevision","installationSha256"])||!sha(input.reviewRef)||
    !rev(input.sourceRevision)||!sha(input.installationSha256))invalid();
 const prefix=referencePrefix(input.reviewRef),rows=[];
 let inconsistent=false,count=null;
 for(const p of snapshot.projects)for(const c of p.changes??[]){
  if(typeof c.reference!=="string"||!c.reference.startsWith(prefix))continue;
  const parts=c.reference.slice(prefix.length).split(":");
  if(parts.length!==3||parts[0]!==input.sourceRevision||!/^[1-4]$/.test(parts[1])||
     !/^[1-4]$/.test(parts[2])||Number(parts[2])>Number(parts[1])||
     count!==null&&count!==Number(parts[1])||rows.some(r=>r.ordinal===Number(parts[2]))||
     !c.planAmendments?.length){inconsistent=true;continue;}
  count=Number(parts[1]);
  const decisions=(p.decisions??[]).filter(d=>d.changeId===c.id);
  const approval=decisions.filter(d=>d.status==="approved"&&typeof d.text==="string"&&d.text.trim()&&Number.isFinite(Date.parse(d.at))).at(-1);
  const last=decisions.filter(d=>["approved","rejected","deferred","in_progress","implemented"].includes(d.status)).at(-1);
  const application=decisions.filter(d=>d.kind==="plan_application"&&d.at===c.planAppliedAt&&Number.isFinite(Date.parse(d.at))).at(-1);
  const approved=["approved","in_progress","implemented"].includes(c.status)&&!!approval&&last?.status===c.status;
  const applied=approved&&!!c.planAppliedAt&&!!application&&Date.parse(application.at)>=Date.parse(approval.at);
  let state="UNCONFIRMED";
  if(c.planAppliedAt)state=applied?"APPLIED":"UNCONFIRMED";
  else if(approved)state="APPROVED";
  else if(c.status==="proposed")state="PROPOSED";
  else if(["rejected","deferred"].includes(c.status)&&last?.status===c.status)state=c.status.toUpperCase();
  rows.push({ordinal:Number(parts[2]),projectId:p.id,projectName:p.name,changeId:c.id,title:c.title,
   status:c.status,state,amendmentCount:c.planAmendments.length,approvalRecorded:approved,
   applicationRecorded:applied,approvedAt:approved?approval.at:null,appliedAt:applied?application.at:null,
   applicationDecisionId:applied?application.id:null});
 }
 rows.sort((a,b)=>a.ordinal-b.ordinal);
 const complete=!inconsistent&&count!==null&&rows.length===count&&Number(snapshot.revision)>Number(input.sourceRevision);
 const state=inconsistent?"INCONSISTENT":!rows.length?"NOT_OBSERVED":!complete?"INCOMPLETE":
  rows.some(r=>r.state==="UNCONFIRMED")?"UNCONFIRMED":rows.every(r=>r.state===rows[0].state)?rows[0].state:"MIXED";
 return {reviewRef:input.reviewRef,sourceRevision:input.sourceRevision,currentRevision:String(snapshot.revision),state,
  complete,expectedCount:count,proposals:rows,allApplied:complete&&state==="APPLIED",historicalApplication:true};
}
