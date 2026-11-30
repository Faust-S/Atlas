// Concrete, human-approved plan amendments stored on existing Atlas change records.
// Preview reuses the single CPM / portfolio dependency projection; no task execution.
import {validate,planAmendmentKey as key,isUnstartedWork as pendingWork} from "./core.mjs";
import {planChange} from "./trace.mjs";
import {portfolioSchedule} from "./portfolio-schedule.mjs";
import {portfolioPlanningProjection,portfolioResources,planningResourceTotals,comparePlanningResourceScopes,comparePlanningResourceGroups} from "./portfolio-resources.mjs";
import {scheduleProject} from "./planning.mjs";
import {planReviewQueue} from "./plan-review.mjs";
import {recordedWorkAssignment,recordedAssignmentChanges} from "./plan-baseline.mjs";

const esc = x => String(x ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
const text = (x,name,max=500) => {
 if(typeof x!=="string"||!x.trim()||x.length>max)throw Error("Invalid "+name);
 return x.trim();
};
const amendableWorkFields = item => ({estimateDays:item.estimateDays??1,
 assignee:item.assignee||"",dueDate:item.dueDate||null,
 resourceId:item.resourceId||null,allocationPct:item.allocationPct??100,
 ...(item.notBeforeDate!=null?{notBeforeDate:item.notBeforeDate}:{})});
// Pin the meaning of a planned duration in the proposed decision. An
// authorized Work edit may change its calendar, so checking only numeric
// estimateDays before approval would silently change the proposal's meaning.
const workFields = item => ({
 ...amendableWorkFields(item),
 durationUnit:item.durationUnit??"elapsed_days",
 calendarBasis:item.calendarBasis??null
});
const dateFields = project => ({startDate:project.startDate||null,dueDate:project.dueDate||null});
const eligible = c => c && ["proposed","deferred"].includes(c.status) && !c.planAppliedAt;

function pinnedSource(snapshot,project,change) {
 if(!change.planReviewDecisionId)return;
 const decision=project.decisions.find(d=>d.id===change.planReviewDecisionId&&d.kind==="plan_review");
 if(!decision)throw Error("Связанное решение по плану не найдено");
 const row=planReviewQueue(snapshot).rows.find(r=>r.projectId===project.id&&
  r.rootProjectId===decision.upstreamProjectId&&r.findingId===decision.reviewOfFindingId&&
  r.revision===decision.reviewRevision);
 if(!row||row.sourceState!=="current_revision")
  throw Error("Исходная Git-ревизия устарела: сначала обновите проверку и решение");
}
function find(snapshot,projectId,changeId) {
 const project=snapshot.projects.find(p=>p.id===projectId);
 const change=(project?.changes||[]).find(c=>c.id===changeId);
 if(!project||!change)throw Error("Заявка на изменение не найдена");
 return {project,change};
}
function mutableDraft(snapshot,projectId,changeId,fn) {
 validate(snapshot);
 const old=find(snapshot,projectId,changeId);
 if(!eligible(old.change))throw Error("Уточнять корректировку можно только до утверждения");
 pinnedSource(snapshot,old.project,old.change);
 const next=structuredClone(snapshot),{project,change}=find(next,projectId,changeId);
 change.planAmendments??=[];
 fn(project,change);
 next.revision++;
 validate(next);
 return {state:next};
}
function upsert(change,action) {
 const actions=change.planAmendments,position=actions.findIndex(x=>key(x)===key(action));
 if(position<0)actions.push(action);else actions[position]=action;
 if(actions.length>60)throw Error("Не более 60 корректировок в одной заявке");
}
export function setPlanDates(snapshot,projectId,changeId,{startDate,dueDate,levelingGuard=undefined}) {
 return mutableDraft(snapshot,projectId,changeId,(project,change)=>{
  const before=dateFields(project),after={startDate:startDate||null,dueDate:dueDate||null};
  if(same(before,after))throw Error("Укажите даты, которые действительно изменятся");
  assertExistingActionCurrent(project,change,"dates");
  const existing=change.planAmendments.find(a=>a.kind==="dates")?.levelingGuard;
  if(existing&&levelingGuard!==undefined&&!same(existing,levelingGuard))
   throw Error("Условия ресурсного переноса нельзя заменять без нового расчёта");
  const guard=existing??levelingGuard;
  if(guard!==undefined&&!canShiftUnstartedProject(project))
   throw Error("Проект уже начат или недоступен для ресурсного переноса");
  upsert(change,{kind:"dates",before,after,...(guard!==undefined?{levelingGuard:structuredClone(guard)}:{})});
 });
}
export function setPlanWork(snapshot,projectId,changeId,{itemId,estimateDays,assignee,dueDate,resourceId,allocationPct,notBeforeDate,levelingGuard=undefined}) {
 return mutableDraft(snapshot,projectId,changeId,(project,change)=>{
  const item=project.items.find(x=>x.id===itemId);
  if(!item)throw Error("Работа для изменения не найдена");
  const before=workFields(item),after={estimateDays,
   assignee:assignee===undefined?item.assignee||"":String(assignee??"").trim(),
   dueDate:dueDate===undefined?item.dueDate??null:dueDate||null,
   resourceId:resourceId===undefined?item.resourceId??null:resourceId||null,
   allocationPct:allocationPct??item.allocationPct??100};
  const startLimit=notBeforeDate===undefined?item.notBeforeDate??null:notBeforeDate||null;
  if(startLimit!==(item.notBeforeDate??null)){
   if(!pendingWork(item))throw Error("Ограничение начала уже начатой работы не меняется");
   if(!project.startDate&&startLimit)throw Error("Установите дату начала проекта");
  }
  const priorFields=amendableWorkFields(item);
  if(startLimit!==null||item.notBeforeDate!=null){
   before.notBeforeDate=item.notBeforeDate??null;priorFields.notBeforeDate=before.notBeforeDate;
   after.notBeforeDate=startLimit;
  }
  if(same(priorFields,after))throw Error("Укажите изменение срока, длительности, ответственного или планового ресурса либо ограничения начала");
  assertExistingActionCurrent(project,change,"work:"+itemId);
  const existing=change.planAmendments.find(a=>a.kind==="work"&&a.itemId===itemId);
  if(existing?.levelingGuard&&(!same(existing.after,after)||levelingGuard!==undefined&&!same(existing.levelingGuard,levelingGuard)))
   throw Error("Ресурсный перенос работы нельзя изменять без нового расчёта");
  const guard=existing?.levelingGuard??levelingGuard;
  if(guard!==undefined&&(!pendingWork(item)||!["planned","active"].includes(project.status)))
   throw Error("Работа недоступна для ресурсного переноса");
  upsert(change,{kind:"work",itemId,before,after,...(guard!==undefined?{levelingGuard:structuredClone(guard)}:{})});
  change.targetIds=[...new Set([...(change.targetIds||[]),...(item.targetIds||[])])];
 });
}
/**
 * Transfer a chosen resource into an ordinary unapplied amendment.
 * A new proposal is an existing planChange; an existing proposal keeps its
 * previously entered duration, assignee, control date and other actions.
 * The current Work, baseline and Store never change at this stage.
 * @param {any} snapshot
 * @param {string} projectId
 * @param {string} workId
 * @param {{changeId?:string|null,title?:string,description?:string,resourceId:string}} choice
 */
export function addResourcePlanChoice(snapshot,projectId,workId,{changeId=null,title="",description="",resourceId}){
 validate(snapshot);
 const project=snapshot.projects.find(p=>p.id===projectId);
 const work=project?.items?.find(w=>w.id===workId);
 if(!work||project.status==="cancelled"||work.state==="done")
  throw Error("Работа недоступна для ресурсной корректировки");
 if(!resourceId||resourceId===(work.resourceId??null)||!(snapshot.resources??[]).some(r=>r.id===resourceId))
  throw Error("Выберите другой действующий плановый ресурс");
 let next=snapshot,previous=null;
 if(changeId){
  const {change}=find(snapshot,projectId,changeId);
  if(!eligible(change))throw Error("Заявку нельзя уточнить после утверждения");
  pinnedSource(snapshot,project,change);
  // Do not silently rebase a pending duration or other stale Work change.
  if(change.planAmendments?.length)checkPlanAmendment(snapshot,projectId,changeId);
  previous=(change.planAmendments??[]).find(a=>a.kind==="work"&&a.itemId===workId)??null;
  if(previous?.after.resourceId===resourceId)throw Error("Этот ресурс уже указан в заявке");
 }else{
  const result=planChange(snapshot,projectId,{title:text(title,"название заявки"),
   description:String(description??"").trim(),targetIds:[...(work.targetIds??[])]});
  next=result.state;changeId=result.id;
 }
 const fields=previous?.after??amendableWorkFields(work);
 const result=setPlanWork(next,projectId,changeId,{itemId:workId,...fields,resourceId});
 return {state:result.state,changeId};
}
const edgePresent=(project,from,to)=>project.dependencies.some(e=>e.from===from&&e.to===to);
export const canShiftUnstartedProject=p=>Boolean(p&&["planned","active"].includes(p.status)&&p.startDate&&p.items.length&&p.items.every(pendingWork));
function dependencyEndpoints(project,from,to){
 if(!project||["completed","cancelled"].includes(project.status)||!from||!to||from===to)
  throw Error("Выберите две разные работы действующего проекта");
 const a=project.items.find(w=>w.id===from),b=project.items.find(w=>w.id===to);
 if(!a||!b)throw Error("Работы зависимости должны принадлежать одному проекту");
 if(!pendingWork(a)||!pendingWork(b))
  throw Error("Порядок можно изменить в заявке только для ещё не начатых работ");
 return {a,b};
}
/** One explicit addition or removal of an ordinary dependency in a proposal.
 * The existing DAG validator checks the complete combined scenario.
 */
export function setPlanDependency(snapshot,projectId,changeId,{from,to,present}){
 const original=find(snapshot,projectId,changeId);
 if(original.change.planAmendments?.length)checkPlanAmendment(snapshot,projectId,changeId);
 const result=mutableDraft(snapshot,projectId,changeId,(project,change)=>{
  const {a,b}=dependencyEndpoints(project,from,to);
  const before=edgePresent(project,from,to);
  if(typeof present!=="boolean"||before===present)
   throw Error("Укажите действительное добавление или удаление зависимости");
  const action={kind:"dependency",from,to,before,after:present};
  if((change.planAmendments??[]).some(x=>key(x)===key(action)))
   throw Error("Эта зависимость уже указана в заявке");
  upsert(change,action);
  change.targetIds=[...new Set([...(change.targetIds??[]),...(a.targetIds??[]),...(b.targetIds??[])])];
 });
 checkPlanAmendment(result.state,projectId,changeId);
 return result;
}
/** Transfer the selected order to a new or existing unapplied proposal. */
export function addSequencePlanChoice(snapshot,projectId,{from,to,changeId=null,title="",description=""}){
 validate(snapshot);
 const project=snapshot.projects.find(p=>p.id===projectId);
 dependencyEndpoints(project,from,to);
 let next=snapshot;
 if(!changeId){
  const created=planChange(snapshot,projectId,{title:text(title,"название заявки"),description:String(description??"").trim()});
  next=created.state;changeId=created.id;
 }
 const result=setPlanDependency(next,projectId,changeId,{from,to,present:true});
 return {state:result.state,changeId};
}
export function addPlanWork(snapshot,projectId,changeId,{title,estimateDays,assignee="",dueDate=null,stageId=null,targetId=null,resourceId=null,allocationPct=100}) {
 const id=crypto.randomUUID();
 return mutableDraft(snapshot,projectId,changeId,(project,change)=>{
  const stage=stageId||null,target=targetId||null;
  if(stage&&!project.stages.some(x=>x.id===stage))throw Error("Этап не найден");
  if(target&&!(project.targets||[]).some(x=>x.id===target))throw Error("Требование не найдено");
  change.planAmendments.push({kind:"new_work",id,title:text(title,"new work title"),
   estimateDays,assignee:String(assignee??"").trim(),dueDate:dueDate||null,
   stageId:stage,targetIds:target?[target]:[],resourceId:resourceId||null,allocationPct});
  if(target)change.targetIds=[...new Set([...(change.targetIds||[]),target])];
  if(change.planAmendments.length>60)throw Error("Не более 60 корректировок в одной заявке");
 });
}
export function removePlanAmendment(snapshot,projectId,changeId,actionKey) {
 return mutableDraft(snapshot,projectId,changeId,(_project,change)=>{
  const before=change.planAmendments.length;
  change.planAmendments=change.planAmendments.filter(x=>key(x)!==actionKey);
  if(before===change.planAmendments.length)throw Error("Корректировка не найдена");
 });
}
// The same source checks drive both application and the review screen.
function assertPlanActionCurrent(project,action){
 if(action.kind==="dates"&&action.levelingGuard&&!canShiftUnstartedProject(project))
  throw Error("Проект уже начат или недоступен для ресурсного переноса: нужен новый расчёт");
 if(action.kind==="dates"&&!same(dateFields(project),action.before))
  throw Error("Даты проекта изменились после подготовки заявки: требуется пересмотр");
 if(action.kind==="work"){
  const item=project.items.find(w=>w.id===action.itemId);
  if(!item||!Object.entries(action.before).every(([k,v])=>same(k==="notBeforeDate"?item.notBeforeDate??null:workFields(item)[k],v)))
   throw Error("Исходная работа изменилась после подготовки заявки: требуется пересмотр");
  if(Object.hasOwn(action.after,"notBeforeDate")&&(item.notBeforeDate??null)!==(action.after.notBeforeDate??null)&&!pendingWork(item))
   throw Error("Ограничение начала уже начатой работы не меняется");
  if(action.levelingGuard&&(!pendingWork(item)||!["planned","active"].includes(project.status)))
   throw Error("Работа недоступна для ресурсного переноса: нужен новый расчёт");
 }
 if(action.kind==="dependency"){
  dependencyEndpoints(project,action.from,action.to);
  if(edgePresent(project,action.from,action.to)!==action.before)
   throw Error("Исходная зависимость изменилась после подготовки заявки: требуется пересмотр");
 }
 if(action.kind==="new_work"&&project.items.some(w=>w.id===action.id))
  throw Error("Предлагаемая работа уже существует: применение остановлено");
}
function assertExistingActionCurrent(project,change,actionKey){
 const existing=(change.planAmendments??[]).find(a=>key(a)===actionKey);
 if(existing)assertPlanActionCurrent(project,existing);
}
const REVIEW_LABELS={startDate:"Плановое начало",dueDate:"Контрольный срок",
 estimateDays:"Длительность",assignee:"Ответственный",resourceId:"Плановый ресурс",
 allocationPct:"Доля ресурса",notBeforeDate:"Начало не ранее",durationUnit:"Единица длительности",calendarBasis:"Редакция календаря"};
const REVIEW_WORK_FIELDS=["estimateDays","assignee","dueDate","resourceId","allocationPct"];
const REVIEW_DATE_FIELDS=["startDate","dueDate"];
function reviewValueLabel(snapshot,name,value,context={}){
 if(name==="resourceId")return value?snapshot.resources?.find(r=>r.id===value)?.label??"Ресурс недоступен":"Не назначен";
 if(name==="durationUnit")return value==="working_days"?"Рабочие дни":"Календарные дни";
 if(name==="calendarBasis"){
  if(!value)return "Без рабочего календаря";
  const c=snapshot.calendarLibrary?.find(r=>r.id===value.id&&r.version===value.version);
  return (c?.name??"Недоступный календарь")+" · редакция "+value.version;
 }
 if(name==="estimateDays")return value+(context.durationUnit==="working_days"?" раб. дн.":" кал. дн.");
 if(name==="allocationPct")return value+"%";
 return value==null||value===""?"Не задано":String(value);
}
function reviewField(snapshot,name,before,current,proposed,{oldContext={},currentContext={},contextChanged=false}={}){
 const changedNow=!same(before,current),changedProposal=!same(before,proposed);
 const interpretation=name==="estimateDays"&&contextChanged&&changedProposal;
 const state=interpretation?"CONFLICT":!changedProposal?"CURRENT_ONLY":
  same(current,proposed)?"CONVERGED":changedNow?"CONFLICT":"PROPOSED_ONLY";
 if(!changedNow&&!changedProposal&&!interpretation)return null;
 const selectable=state==="CONFLICT"||state==="PROPOSED_ONLY";
 return {name,label:REVIEW_LABELS[name],before,current,proposed,state,selectable,
  required:state==="CONFLICT",defaultChoice:state==="CONFLICT"?"":selectable?"proposed":"current",
  beforeLabel:reviewValueLabel(snapshot,name,before,oldContext),
  currentLabel:reviewValueLabel(snapshot,name,current,currentContext),
  proposedLabel:reviewValueLabel(snapshot,name,proposed,oldContext),
  proposedInCurrentLabel:reviewValueLabel(snapshot,name,proposed,currentContext),interpretation};
}
function inspectAction(snapshot,project,action){
 let reason=null;
 try{assertPlanActionCurrent(project,action)}catch(error){reason=error instanceof Error?error.message:String(error)}
 if(!reason)return null;
 const item=action.kind==="work"?project.items.find(w=>w.id===action.itemId):null;
 const title=action.kind==="dates"?"Даты проекта":action.kind==="work"?item?.title??"Работа недоступна":
  action.kind==="dependency"?(project.items.find(w=>w.id===action.from)?.title??"Работа")+" → "+
   (project.items.find(w=>w.id===action.to)?.title??"Работа"):action.title;
 const row={key:key(action),kind:action.kind,title,reason,fields:[],canReview:false,alreadySatisfied:false};
 if(action.levelingGuard)return {...row,reason:reason+". Исключите устаревшую корректировку и выполните новый ресурсный расчёт."};
 if(action.kind==="dates"||action.kind==="work"&&item){
  const current=action.kind==="dates"?dateFields(project):workFields(item);
  const hasLimit=action.kind==="work"&&Object.hasOwn(action.after,"notBeforeDate");
  const fieldsForReview=action.kind==="dates"?REVIEW_DATE_FIELDS:[...REVIEW_WORK_FIELDS,...(hasLimit?["notBeforeDate"]:[])];
  if(hasLimit){
   current.notBeforeDate=item.notBeforeDate??null;
   if(!pendingWork(item))return row;
  }
  const known=action.kind==="dates"?REVIEW_DATE_FIELDS:[...fieldsForReview,"durationUnit","calendarBasis"];
  if(Object.keys(action.before).some(k=>!known.includes(k))||Object.keys(action.after).some(k=>!fieldsForReview.includes(k)))
   return {...row,reason:"В заявке есть неподдерживаемые поля. Исключите эту корректировку и создайте её заново."};
  const oldContext={durationUnit:action.before.durationUnit??current.durationUnit,
   calendarBasis:Object.hasOwn(action.before,"calendarBasis")?action.before.calendarBasis:current.calendarBasis};
  const contextChanged=action.kind==="work"&&(!same(oldContext.durationUnit,current.durationUnit)||!same(oldContext.calendarBasis,current.calendarBasis));
  const fields=fieldsForReview.map(name=>reviewField(snapshot,name,action.before[name],current[name],action.after[name],{
   oldContext,currentContext:current,contextChanged})).filter(Boolean);
  if(contextChanged)for(const name of ["durationUnit","calendarBasis"]){
   if(same(oldContext[name],current[name]))continue;
   fields.push({name,label:REVIEW_LABELS[name],state:"CONTEXT_CHANGED",selectable:false,
    beforeLabel:reviewValueLabel(snapshot,name,oldContext[name]),currentLabel:reviewValueLabel(snapshot,name,current[name]),
    proposedLabel:reviewValueLabel(snapshot,name,oldContext[name])});
  }
  return {...row,fields,canReview:true};
 }
 if(action.kind==="dependency"){
  const current=edgePresent(project,action.from,action.to);
  const present=value=>value?"Связь есть":"Связи нет";
  const alreadySatisfied=current===action.after;
  return {...row,alreadySatisfied,canReview:alreadySatisfied,
   fields:[{name:"presence",label:"Зависимость",state:alreadySatisfied?"CONVERGED":"BLOCKED",selectable:false,
    beforeLabel:present(action.before),currentLabel:present(current),proposedLabel:present(action.after)}]};
 }
 return row;
}
/** Read-only explanation of stale actions; no forecast, rebase or writes. */
export function inspectPlanAmendment(snapshot,projectId,changeId){
 validate(snapshot);
 const {project,change}=find(snapshot,projectId,changeId);
 let sourceIssue=null;
 try{pinnedSource(snapshot,project,change)}catch(error){sourceIssue=error instanceof Error?error.message:String(error)}
 const editable=eligible(change)&&!sourceIssue;
 const rows=change.planAppliedAt?[]:(change.planAmendments??[]).map(a=>inspectAction(snapshot,project,a)).filter(Boolean);
 return {projectId,changeId,revision:snapshot.revision,status:change.status,editable,sourceIssue,
  needsDeferral:!change.planAppliedAt&&["approved","in_progress"].includes(change.status),rows};
}
export function planAmendmentReviewAction(changeId,actionKey,revision){
 return "amend-review:"+encodeURIComponent(changeId)+":"+encodeURIComponent(actionKey)+":"+revision;
}
export function parsePlanAmendmentReviewAction(action){
 const parts=action.slice("amend-review:".length).split(":");
 if(!action.startsWith("amend-review:")||parts.length!==3||!parts[0]||!parts[1]||!/^\d+$/.test(parts[2])||!Number.isSafeInteger(Number(parts[2])))
  throw Error("Неверная ссылка на пересмотр заявки");
 return {changeId:decodeURIComponent(parts[0]),actionKey:decodeURIComponent(parts[1]),revision:Number(parts[2])};
}
export function planAmendmentReviewContext(snapshot,projectId,request){
 if(snapshot.revision!==request.revision)throw Error("План изменился после открытия пересмотра. Откройте его заново.");
 const view=inspectPlanAmendment(snapshot,projectId,request.changeId);
 if(!view.editable)throw Error(view.sourceIssue??"Уточнять корректировку можно только до утверждения");
 const row=view.rows.find(r=>r.key===request.actionKey);
 if(!row?.canReview)throw Error("Корректировка не требует такого пересмотра или должна быть исключена вручную");
 return row;
}
/** Explicit three-way review of ONE existing action in the ordinary draft.
 * Independent current edits survive, conflicting values require a choice.
 * Other actions, approval history, actual Work and Store are untouched.
 */
export function reviewPlanAmendmentAction(snapshot,projectId,request,choices){
 const row=planAmendmentReviewContext(snapshot,projectId,request);
 const allowed=new Set(row.fields.filter(f=>f.selectable).map(f=>f.name));
 if(!choices||typeof choices!=="object"||Array.isArray(choices)||Object.keys(choices).some(k=>!allowed.has(k)))
  throw Error("Недопустимые поля пересмотра");
 let removed=false;
 const result=mutableDraft(snapshot,projectId,request.changeId,(project,change)=>{
  const position=change.planAmendments.findIndex(a=>key(a)===request.actionKey);
  const old=change.planAmendments[position];
  if(old.kind==="dependency"&&row.alreadySatisfied){change.planAmendments.splice(position,1);removed=true;return;}
  const current=old.kind==="dates"?dateFields(project):workFields(project.items.find(w=>w.id===old.itemId));
  const hasLimit=old.kind==="work"&&Object.hasOwn(old.after,"notBeforeDate");
  if(hasLimit)current.notBeforeDate??=null;
  else if(old.kind==="work")delete current.notBeforeDate;
  const after=old.kind==="dates"?{...current}:Object.fromEntries([...REVIEW_WORK_FIELDS,...(hasLimit?["notBeforeDate"]:[])].map(name=>[name,current[name]]));
  for(const f of row.fields.filter(f=>f.selectable)){
   const selected=choices[f.name]??f.defaultChoice;
   if(!["current","proposed"].includes(selected))throw Error("Выберите значение: "+f.label);
   if(selected==="proposed")after[f.name]=f.proposed;
  }
  const unchanged=Object.entries(after).every(([name,value])=>same(current[name],value));
  if(unchanged){change.planAmendments.splice(position,1);removed=true;}
  else change.planAmendments[position]={...old,before:current,after};
 });
 // Full graph/calendar/portfolio validation remains in the normal forecast
 // and approval route. Other stale actions can be reviewed independently.
 return {...result,changeId:request.changeId,removed};
}

export function checkPlanAmendment(snapshot,projectId,changeId) {
 validate(snapshot);
 const {project,change}=find(snapshot,projectId,changeId);
 const actions=change.planAmendments||[];
 if(!actions.length)throw Error("В заявке не указаны конкретные корректировки плана");
 if(change.planAppliedAt)throw Error("Корректировка уже применена");
 pinnedSource(snapshot,project,change);
 for(const action of actions){
  assertPlanActionCurrent(project,action);
  if(action.levelingGuard&&!snapshot.resources?.some(r=>r.id===action.levelingGuard.resourceId))
   throw Error("Плановый ресурс переноса недоступен: нужен новый расчёт");
 }
 // Check the whole candidate with the existing validator. Separate
 // proposals may each be possible yet become cyclic in combination.
 if(actions.some(a=>a.kind==="dependency"))amendmentCandidate(snapshot,projectId,changeId,actions);
 return {project,change,actions};
}
function applyToProject(project,change,actions) {
 for(const action of actions){
  if(action.kind==="dates")Object.assign(project,action.after);
  else if(action.kind==="work"){
   const work=project.items.find(w=>w.id===action.itemId);
   Object.assign(work,action.after);
   if(Object.hasOwn(action.after,"notBeforeDate")&&work.notBeforeDate==null)delete work.notBeforeDate;
  }
  else if(action.kind==="new_work")project.items.push({
   id:action.id,title:action.title,state:"todo",priority:"normal",stageId:action.stageId,
   assignee:action.assignee,dueDate:action.dueDate,estimateDays:action.estimateDays,
   resourceId:action.resourceId||null,allocationPct:action.allocationPct??100,
   targetIds:[...action.targetIds],sourceId:null,executor:null,changeId:change.id
  });
 }
 // Remove explicitly proposed old edges before adding the new edges.
 // Only the final combined DAG is validated, not an artificial order of
 // individual mutations. No Work or cross-project relation is invented.
 const changes=actions.filter(a=>a.kind==="dependency");
 if(changes.length){
  const removed=new Set(changes.filter(a=>!a.after).map(a=>JSON.stringify([a.from,a.to])));
  project.dependencies=project.dependencies.filter(e=>!removed.has(JSON.stringify([e.from,e.to])));
  for(const a of changes)if(a.after)project.dependencies.push({from:a.from,to:a.to});
 }
}
function amendmentCandidate(snapshot,projectId,changeId,actions){
 const candidate=structuredClone(snapshot),{project,change}=find(candidate,projectId,changeId);
 applyToProject(project,change,actions);
 change.planAmendments=[];
 validate(candidate);
 return candidate;
}
const dateDelta=(before,after)=>before&&after?
 (Date.parse(after+"T00:00:00Z")-Date.parse(before+"T00:00:00Z"))/86400000:null;
const slip=(due,finish)=>due&&finish?Math.max(0,dateDelta(due,finish)):null;

// A common business guard for the bounded search and the later normal
// proposal application. The original scheduler and resource sweep remain
// the only sources of dates and resource metrics.
export const resourceShiftMetricKeys=Object.freeze(["overloadDays","unavailableDays","overloadPctDays","unavailablePctDays","peakExcessPct"]);
export function inspectResourceShiftConstraints(snapshot,before,after,beforeResources,afterResources,resourceIds){
 const projects=new Map(snapshot.projects.map(p=>[p.id,p]));
 let lost=0,fixedMoved=0,excessIncrease=0,unknownMoved=0;
 const worsenedResources=[],notImproved=[],fixedMovedProjects=[];
 for(const b of before.rows){
  const a=after.byId.get(b.id),p=projects.get(b.id);
  const moved=b.projectedStart!==a?.projectedStart||b.projectedFinish!==a?.projectedFinish;
  if(moved&&!canShiftUnstartedProject(p)){fixedMoved++;fixedMovedProjects.push(b.id)}
  if(b.projectedFinish&&!a?.projectedFinish)lost++;
  if(moved&&!b.deadline)unknownMoved++;
 }
 const work=new Map(afterResources.work.map(w=>[JSON.stringify([w.projectId,w.id]),w]));
 for(const b of beforeResources.work)if(b.finishDate&&!work.get(JSON.stringify([b.projectId,b.id]))?.finishDate)lost++;
 for(const g of beforeResources.people){
  const n=afterResources.byId.get(g.id);
  if(!n||resourceShiftMetricKeys.some(k=>n[k]>g[k])){
   worsenedResources.push(g.id);
   if(n)excessIncrease+=Math.max(0,n.overloadPctDays-g.overloadPctDays)+Math.max(0,n.unavailablePctDays-g.unavailablePctDays);
  }
 }
 for(const id of resourceIds){
  const b=beforeResources.byId.get(id),n=afterResources.byId.get(id);
  if(!b||!n||!resourceShiftMetricKeys.some(k=>n[k]<b[k])||resourceShiftMetricKeys.some(k=>n[k]>b[k]))notImproved.push(id);
 }
 return {lost,fixedMoved,unknownMoved,worsenedResources,notImproved,excessIncrease,fixedMovedProjects};
}
/**
 * Strict work-level shifting uses one canonical CPM. No project date may
 * move, no started Work (including completed Work) may move, and the
 * actual calendar displacement must fit both the current reserve and
 * the human-selected bound. An absolute lower limit is not a duration.
 * @param {any} snapshot
 * @param {any} candidate
 * @param {any} before
 * @param {any} after
 * @param {Array<{projectId:string,action:any}>} actions
 * @param {{scheduleMemo?:any}} [options]
 */
export function inspectWorkShiftConditions(snapshot,candidate,before,after,actions,{scheduleMemo=null}={}){
 const issues={mixed:0,projectMoved:0,fixedWorkMoved:0,lost:0,stale:0,reserveExceeded:0,deadlineWorse:0};
 const affectedProjects=new Set(),fixedWorks=[],moves=[];
 for(const b of before.rows){
  const n=after.byId.get(b.id);
  if(b.projectedStart!==n?.projectedStart||b.projectedFinish!==n?.projectedFinish)issues.projectMoved++;
 }
 const byProject=new Map();
 for(const {projectId,action} of actions){
  if(action.kind!=="work"||!action.levelingGuard?.sourceStart){issues.mixed++;continue}
  if(!byProject.has(projectId))byProject.set(projectId,[]);
  byProject.get(projectId).push(action);
 }
 for(const [id,changes] of byProject){
  const p=snapshot.projects.find(p=>p.id===id),n=candidate.projects.find(p=>p.id===id);
  const b=before.byId.get(id),next=after.byId.get(id);
  if(!p||!n||!["planned","active"].includes(p.status)||!b?.projectedStart||!b?.projectedFinish||
   !next?.projectedStart||!next?.projectedFinish){issues.stale++;continue}
  const old=scheduleProject(p,{calendarLibrary:snapshot.calendarLibrary??[],startDate:b.projectedStart,memo:scheduleMemo});
  const updated=scheduleProject(n,{calendarLibrary:candidate.calendarLibrary??[],startDate:next.projectedStart,memo:scheduleMemo});
  const oldRows=new Map(old.rows.map(w=>[w.id,w])),newRows=new Map(updated.rows.map(w=>[w.id,w]));
  const oldItems=new Map(p.items.map(w=>[w.id,w]));
  for(const row of old.rows){
   const w=oldItems.get(row.id),q=newRows.get(row.id);
   if(row.finishDate&&!q?.finishDate){issues.lost++;continue}
   if(!q)continue;
   const moved=row.startDate!==q.startDate||row.finishDate!==q.finishDate;
   if(moved&&!pendingWork(w)){issues.fixedWorkMoved++;fixedWorks.push({projectId:id,workId:w.id,title:w.title});}
   if(moved)affectedProjects.add(id);
   const was=slip(w.dueDate,row.finishDate),will=slip(w.dueDate,q.finishDate);
   if(was!==null&&will!==null&&will>was)issues.deadlineWorse++;
  }
  for(const action of changes){
   const g=action.levelingGuard,w=oldItems.get(action.itemId),b=oldRows.get(action.itemId),n=newRows.get(action.itemId);
   if(!pendingWork(w)||w.resourceId!==g.resourceId||!b?.startDate||!n?.startDate||
    b.startDate!==g.sourceStart){issues.stale++;continue}
   const shift=dateDelta(b.startDate,n.startDate);
   if(shift<=0||shift>g.maxDelay||shift>b.floatDays){issues.reserveExceeded++;continue}
   moves.push({projectId:id,workId:w.id,title:w.title,projectName:p.name,days:shift,
    beforeStart:b.startDate,afterStart:n.startDate,beforeFinish:b.finishDate,afterFinish:n.finishDate,
    notBeforeDate:action.after.notBeforeDate,beforeReserve:b.floatDays,afterReserve:n.floatDays,
    deadline:w.dueDate??null});
  }
 }
 const valid=!Object.values(issues).some(n=>n>0);
 return {valid,issues,moves,fixedWorks,affectedProjects:[...affectedProjects]};
}
function markResourceShiftApplication(snapshot,candidate,preview,actions,context,after,afterResources){
 const guards=actions.flatMap(({action})=>action.levelingGuard?[action.levelingGuard]:[]);
 if(!guards.length)return preview;
 const result=inspectResourceShiftConstraints(snapshot,context.forecast,after,context.resources,afterResources,
  new Set(guards.map(g=>g.resourceId)));
 const deadlines=fixedDeadlineTotals(preview.rows),work=preview.fixedWorkDeadlines;
 const worsenedDeadlines=deadlines.newlyLate||deadlines.worsenedLate||work.newlyLate||work.worsenedLate;
 const workGuards=guards.some(g=>g.sourceStart);
 const conditions=workGuards?inspectWorkShiftConditions(snapshot,candidate,context.forecast,after,actions,{scheduleMemo:context.scheduleMemo}):null;
 const why=conditions?.issues;
 const workBlocker=why?.mixed?"Перенос работ в пределах резервов требует отдельного состава заявок без других корректировок.":
  why?.projectMoved?"Перенос изменит расчётные даты проекта. Нужен новый расчёт в пределах резервов.":
  why?.fixedWorkMoved?"Перенос затронет уже начатую или завершённую работу. Нужен новый расчёт.":
  why?.lost?"Перенос приведёт к потере известных расчётных дат работ. Нужен новый расчёт.":
  why?.stale?"Исходное начало или состояние переносимой работы изменилось. Нужен новый расчёт.":
  why?.reserveExceeded?"Перенос превышает доступный резерв или допустимый сдвиг работы. Нужен новый расчёт.":
  why?.deadlineWorse?"Перенос ухудшит известный контрольный срок работы. Нужен новый расчёт.":null;
 preview.applicationBlocker=workBlocker??(result.fixedMoved?"Перенос изменит даты уже начатого или недоступного проекта. Нужен новый расчёт.":
  result.lost?"Перенос приведёт к потере известных расчётных дат. Нужен новый расчёт.":
  result.worsenedResources.length?"Состав заявок увеличит агрегированные ресурсные ограничения. Проверьте совместный план или пересчитайте его.":
  result.notImproved.length?"Состав заявок больше не уменьшает исходное ограничение выбранного ресурса. Проверьте совместный план или пересчитайте его.":
  guards.some(g=>g.preserveDeadlines)&&worsenedDeadlines?"Перенос ухудшит известные контрольные сроки. Нужен новый расчёт с явным выбором компромисса.":null);
 return preview;
}
function amendmentPlanningContext(snapshot,focusWorks=[]){
 const {schedule:forecast,resources,memo:scheduleMemo}=portfolioPlanningProjection(snapshot);
 return {forecast,resources,scheduleMemo,focusWorks};
}
// Exact project-adjusted CPM rows. A paused project or an unknown upstream
// finish must not acquire fabricated dates or critical-path claims.
function amendmentWorkPlan(snapshot,project,forecast,scheduleMemo=null){
 if(!forecast?.projectedStart||!forecast.projectedFinish)return new Map();
 const plan=scheduleProject(project,{calendarLibrary:snapshot.calendarLibrary??[],
  startDate:forecast.projectedStart,memo:scheduleMemo});
 if(plan.estimatedFinish!==forecast.projectedFinish)throw Error("Расчёты плана и портфеля различаются");
 return new Map(plan.rows.map(row=>[row.id,row]));
}
function workProjection(item,row){
 if(!item)return null;
 return {start:row?.startDate??null,finish:row?.finishDate??null,
  critical:row?.critical??null,floatDays:row?.floatDays??null,
  estimateDays:item.estimateDays??1,durationUnit:item.durationUnit??"elapsed_days",
  ...(item.notBeforeDate!=null?{notBeforeDate:item.notBeforeDate}:{}),
  dueDate:item.dueDate??null,slipDays:slip(item.dueDate,row?.finishDate),
  assignee:item.assignee||"",resourceId:item.resourceId??null,allocationPct:item.allocationPct??100};
}
function amendmentWorkComparison(snapshot,candidate,ids,before,after,scheduleMemo){
 const workRows=[],fixedWorkRows=[],workSummary={affected:0,moved:0,criticalChanged:0,
  reserveReduced:0,newlyLate:0,worsenedLate:0,resolvedLate:0,
  controlChanged:0,newlyUndated:0,added:0,unknown:0};
 const beforeProjects=new Map(snapshot.projects.map(p=>[p.id,p]));
 const afterProjects=new Map(candidate.projects.map(p=>[p.id,p]));
 const resourceLabels=new Map((snapshot.resources??[]).map(r=>[r.id,r.label]));
 for(const projectId of ids){
  const p=beforeProjects.get(projectId),next=afterProjects.get(projectId);
  const oldPlan=amendmentWorkPlan(snapshot,p,before.byId.get(projectId),scheduleMemo);
  const nextPlan=amendmentWorkPlan(candidate,next,after.byId.get(projectId),scheduleMemo);
  const previous=new Map(p.items.map(w=>[w.id,w]));
  const baseline=p.planBaselines?.at(-1)??null;
  const reference=new Map((baseline?.work??[]).map(w=>[w.id,w]));
  for(const item of next.items){
   const prior=previous.get(item.id),historical=reference.get(item.id);
   const a=workProjection(prior,oldPlan.get(item.id));
   const b=workProjection(item,nextPlan.get(item.id));
   if(a)fixedWorkRows.push({beforeDeadline:a.dueDate,afterDeadline:b.dueDate,beforeFinish:a.finish,afterFinish:b.finish});
   if(!b.finish)workSummary.unknown++;
   if(a&&same(a,b))continue;
   const controlChanged=Boolean(a&&a.dueDate!==b.dueDate);
   const shiftDays=dateDelta(a?.finish,b.finish);
   const startShiftDays=dateDelta(a?.start,b.start);
   const criticalChanged=a?.critical!=null&&b.critical!=null&&a.critical!==b.critical;
   const reserveReduced=a?.floatDays!=null&&b.floatDays!=null&&b.floatDays<a.floatDays;
   // Changing/removing a deadline must never masquerade as fixing a missed date.
   const comparableDeadline=Boolean(a&&!controlChanged&&a.slipDays!==null&&b.slipDays!==null);
   const newlyLate=Boolean(comparableDeadline&&a.slipDays===0&&b.slipDays>0);
   const worsenedLate=Boolean(comparableDeadline&&a.slipDays>0&&b.slipDays>a.slipDays);
   const resolvedLate=Boolean(comparableDeadline&&a.slipDays>0&&b.slipDays===0);
   const newlyUndated=Boolean(a?.finish&&!b.finish);
   workSummary.affected++;
   if(shiftDays||startShiftDays)workSummary.moved++;
   if(!a)workSummary.added++;
   if(criticalChanged)workSummary.criticalChanged++;
   if(reserveReduced)workSummary.reserveReduced++;
   if(newlyLate)workSummary.newlyLate++;
   if(worsenedLate)workSummary.worsenedLate++;
   if(resolvedLate)workSummary.resolvedLate++;
   if(controlChanged)workSummary.controlChanged++;
   if(newlyUndated)workSummary.newlyUndated++;
   workRows.push({projectId,projectName:p.name,workId:item.id,title:item.title,before:a,after:b,
    baselineName:baseline?.name??null,baselineFinish:historical?.finishDate??null,
    baselineDueDate:historical?.dueDate??null,
    beforeResource:resourceLabels.get(a?.resourceId)??null,afterResource:resourceLabels.get(b.resourceId)??null,
    shiftDays,startShiftDays,criticalChanged,reserveReduced,controlChanged,newlyLate,worsenedLate,resolvedLate,newlyUndated,
    beforeBaselineShift:dateDelta(historical?.finishDate,a?.finish),
    afterBaselineShift:dateDelta(historical?.finishDate,b.finish)});
  }
 }
 workRows.sort((a,b)=>Number(b.newlyUndated)-Number(a.newlyUndated)||
  Number(b.newlyLate||b.worsenedLate)-Number(a.newlyLate||a.worsenedLate)||
  Number(b.controlChanged)-Number(a.controlChanged)||Number(b.reserveReduced)-Number(a.reserveReduced)||
  Math.abs(b.shiftDays??0)-Math.abs(a.shiftDays??0)||
  a.projectName.localeCompare(b.projectName,"ru")||a.title.localeCompare(b.title,"ru")||
  a.projectId.localeCompare(b.projectId)||a.workId.localeCompare(b.workId));
 return {workRows,workSummary,fixedWorkDeadlines:fixedDeadlineTotals(fixedWorkRows)};
}

// All proposal comparisons use the same validated candidate and scheduler.
function amendmentScenario(snapshot,projectId,changeId,scheduleMemo=null){
 const {actions}=checkPlanAmendment(snapshot,projectId,changeId);
 const candidate=amendmentCandidate(snapshot,projectId,changeId,actions);
 const after=portfolioSchedule(candidate,{scheduleMemo}),afterResources=portfolioResources(candidate,{schedule:after,scheduleMemo});
 return {actions,candidate,after,afterResources};
}
function affectedPlanProjects(snapshot,projectId){
 const affected=new Set([projectId]),links=snapshot.portfolioLinks||[];
 const outgoing=new Map(snapshot.projects.map(p=>[p.id,[]]));
 for(const edge of links)outgoing.get(edge.from).push(edge.to);
 const queue=[projectId];
 for(let i=0;i<queue.length;i++)for(const id of outgoing.get(queue[i]))if(!affected.has(id)){
  affected.add(id);queue.push(id);
 }
 return affected;
}
function forecastCandidate(snapshot,candidate,context,{roots,affected,actions,after,afterResources,portfolio=false}){
 const {forecast:before,resources:beforeResources}=context;
 const projects=new Map(snapshot.projects.map(p=>[p.id,p]));
 const rows=before.rows.filter(r=>affected.has(r.id)).map(r=>{
  const updated=after.byId.get(r.id),baseline=projects.get(r.id).planBaselines?.at(-1)??null;
  return {id:r.id,name:r.name,downstream:!roots.has(r.id),
   beforeStart:r.projectedStart,afterStart:updated.projectedStart,
   beforeFinish:r.projectedFinish,afterFinish:updated.projectedFinish,
   beforeDeadline:r.deadline,afterDeadline:updated.deadline,
   beforeSlip:r.deadlineSlipDays,afterSlip:updated.deadlineSlipDays,
   beforeDuration:r.durationDays,afterDuration:updated.durationDays,
   baselineName:baseline?.name??null,baselineFinish:baseline?.forecastFinish??null,
   baselineDeadline:baseline?.deadline??null,
   beforeBaselineShift:dateDelta(baseline?.forecastFinish,r.projectedFinish),
   afterBaselineShift:dateDelta(baseline?.forecastFinish,updated.projectedFinish),
   changed:r.projectedStart!==updated.projectedStart||r.projectedFinish!==updated.projectedFinish||
    r.deadline!==updated.deadline||r.durationDays!==updated.durationDays||
    r.deadlineSlipDays!==updated.deadlineSlipDays};
 });
 const resourceRows=comparePlanningResourceGroups(beforeResources,afterResources).map(r=>({...r,
  beforeOverload:r.overloadBefore,afterOverload:r.overloadAfter,
  beforeUnavailable:r.availabilityBefore,afterUnavailable:r.availabilityAfter,
  beforeMaxLoad:r.peakBefore,afterMaxLoad:r.peakAfter}));
 const resourceBefore=planningResourceTotals(beforeResources),resourceAfter=planningResourceTotals(afterResources);
 const resourceScope=comparePlanningResourceScopes(beforeResources,afterResources,affected,{focusWorks:context.focusWorks??[]});
 const work=amendmentWorkComparison(snapshot,candidate,affected,before,after,context.scheduleMemo);
 const dependencyRows=actions.filter(x=>x.action.kind==="dependency").map(({projectId,action:a})=>{
  const p=projects.get(projectId);
  return {...a,...(portfolio?{projectId,projectName:p.name}:{}),
   fromTitle:p.items.find(w=>w.id===a.from).title,toTitle:p.items.find(w=>w.id===a.to).title};
 });
 const projectSummary={
  newlyLate:rows.filter(r=>r.beforeDeadline===r.afterDeadline&&r.beforeSlip===0&&r.afterSlip>0).length,
  worsenedLate:rows.filter(r=>r.beforeDeadline===r.afterDeadline&&r.beforeSlip>0&&r.afterSlip>r.beforeSlip).length,
  resolvedLate:rows.filter(r=>r.beforeDeadline===r.afterDeadline&&r.beforeSlip>0&&r.afterSlip===0).length,
  controlChanged:rows.filter(r=>r.beforeDeadline!==r.afterDeadline).length,
  unknown:rows.filter(r=>!r.afterFinish).length
 };
 return {rows,resourceRows,resourceBefore,resourceAfter,resourceScope,projectSummary,dependencyRows,...work,
  changed:rows.filter(r=>r.changed).length,affected:rows.length,actions:actions.length};
}
function forecastAmendmentScenario(snapshot,projectId,changeId,context){
 const {actions,candidate,after,afterResources}=amendmentScenario(snapshot,projectId,changeId,context.scheduleMemo);
 const scoped=actions.map(action=>({projectId,action}));
 const preview=forecastCandidate(snapshot,candidate,context,{roots:new Set([projectId]),
  affected:affectedPlanProjects(snapshot,projectId),actions:scoped,after,afterResources});
 return {candidate,preview:markResourceShiftApplication(snapshot,candidate,preview,scoped,context,after,afterResources)};
}
function forecastAmendment(snapshot,projectId,changeId,context){
 return forecastAmendmentScenario(snapshot,projectId,changeId,context).preview;
}
export function previewPlanAmendment(snapshot,projectId,changeId) {
 return forecastAmendment(snapshot,projectId,changeId,amendmentPlanningContext(snapshot));
}

/**
 * Compare exactly two independent existing unapplied change proposals on
 * the SAME current portfolio. No new scenario store or automatically selected
 * decision. An invalid/stale option does not erase the other option.
 */
export function comparePlanAmendments(snapshot,projectId,firstId,secondId){
 if(!firstId||!secondId||firstId===secondId)throw Error("Выберите две разные заявки");
 return planAmendmentOptions(snapshot,projectId,[firstId,secondId],false);
}
/** Internal read-only scenarios for comparison with an execution forecast.
 * The candidate is the exact ordinary amendment candidate, not an applied
 * proposal or a separate editable plan. Never send it to the UI.
 * @param {any} snapshot @param {string} projectId @param {string[]} changeIds
 */
export function previewPlanAmendmentScenarios(snapshot,projectId,changeIds,{includeCombined=false}={}){
 if(!Array.isArray(changeIds)||!changeIds.length||changeIds.length>2||
    changeIds.some(id=>typeof id!=="string"||!id)||new Set(changeIds).size!==changeIds.length)
  throw Error("Выберите одну или две разные заявки");
 if(typeof includeCombined!=="boolean"||includeCombined&&changeIds.length!==2)
  throw Error("Для совместного варианта выберите две заявки");
 return planAmendmentOptions(snapshot,projectId,changeIds,true,includeCombined);
}

// A combined recovery stays one ordinary amendment in one project. Merge
// only independent explicit field edits against the same live Work pin.
// Never discard a guard, copy an already allocated new Work ID, or detach
// a source-bound proposal from its authoritative review.
function combinedExecutionActions(snapshot,projectId,changeIds){
 if(!Array.isArray(changeIds)||changeIds.length!==2||
    changeIds.some(id=>typeof id!=="string"||!id)||new Set(changeIds).size!==2)
  throw Error("Выберите две разные заявки для совместного варианта");
 const {project}=find(snapshot,projectId,changeIds[0]);
 const fields=["estimateDays","assignee","dueDate","resourceId","allocationPct","notBeforeDate"];
 const members=[],merged=new Map(),editsByWork=new Map();
 for(const id of changeIds){
  const {change,actions}=checkPlanAmendment(snapshot,projectId,id);
  if(!["proposed","deferred","approved","in_progress"].includes(change.status)||
    change.planReviewDecisionId||change.causeKey)
   throw Error("Заявка связана с отдельным решением или причиной либо недоступна. Рассмотрите её отдельно.");
  members.push(change);
  for(const action of actions){
   if(action.kind!=="work"&&action.kind!=="dependency")
    throw Error("Совместный вариант не переносит даты проекта и не копирует новые работы. Подготовьте обычную составную заявку вручную.");
   const k=key(action);
   if(action.kind==="dependency"){
    if(merged.has(k)&&!same(merged.get(k),action))throw Error("Заявки по-разному меняют одну зависимость");
    if(!merged.has(k))merged.set(k,structuredClone(action));
    continue;
   }
   const item=project.items.find(w=>w.id===action.itemId);
   if(!pendingWork(item)||action.before.dueDate!==action.after.dueDate)
    throw Error("Совместный вариант затрагивает начатую работу или её контрольный срок");
   if(Object.keys(action.after).some(f=>!fields.includes(f)))
    throw Error("Заявка содержит нестандартные поля. Рассмотрите её отдельно.");
   const previous=merged.get(k);
   if(previous&&(previous.levelingGuard||action.levelingGuard))
    throw Error("Ограничения ресурсного переноса одной работы нельзя объединять с другой корректировкой");
   const edits=editsByWork.get(k)??new Map();
   for(const field of fields){
    if(!Object.hasOwn(action.after,field)||same(action.before[field],action.after[field]))continue;
    if(edits.has(field)&&!same(edits.get(field),action.after[field]))
     throw Error("Заявки противоречат друг другу: "+item.title+" / "+(REVIEW_LABELS[field]??field));
    edits.set(field,structuredClone(action.after[field]));
   }
   editsByWork.set(k,edits);
   if(!edits.size)throw Error("В заявке нет действительного изменения работы");
   const before=workFields(item),after=amendableWorkFields(item);
   if(edits.has("notBeforeDate")){
    before.notBeforeDate=item.notBeforeDate??null;after.notBeforeDate=before.notBeforeDate;
   }
   for(const [field,value] of edits)after[field]=value;
   merged.set(k,{kind:"work",itemId:item.id,before,after,
    ...(action.levelingGuard?{levelingGuard:structuredClone(action.levelingGuard)}:{})});
  }
 }
 const actions=[...merged.values()];
 if(actions.some(a=>a.levelingGuard?.sourceStart)&&actions.some(a=>!a.levelingGuard?.sourceStart))
  throw Error("Перенос работ в пределах резервов требует отдельного состава заявок без других корректировок.");
 if(!actions.length||actions.length>60)throw Error("В составной заявке допустимо от 1 до 60 корректировок");
 // The source IDs are retained only as provenance. No new stored scenario.
 const targetIds=[...new Set(members.flatMap(c=>c.targetIds??[]))];
 const candidate=structuredClone(snapshot),entry=find(candidate,projectId,changeIds[0]);
 applyToProject(entry.project,entry.change,actions);
 for(const id of changeIds)find(candidate,projectId,id).change.planAmendments=[];
 validate(candidate);
 return {members,actions,targetIds,candidate};
}
function combinedExecutionScenario(snapshot,projectId,changeIds,context){
 const identity={id:"combined",combined:true,changeIds:[...changeIds],title:"Совместный вариант A + B",status:null};
 try{
  const {candidate,actions}=combinedExecutionActions(snapshot,projectId,changeIds);
  const scoped=actions.map(action=>({projectId,action})),scheduleMemo=context.scheduleMemo;
  const after=portfolioSchedule(candidate,{scheduleMemo});
  const afterResources=portfolioResources(candidate,{schedule:after,scheduleMemo});
  const preview=forecastCandidate(snapshot,candidate,context,{roots:new Set([projectId]),
   affected:affectedPlanProjects(snapshot,projectId),actions:scoped,after,afterResources});
  return {...identity,valid:true,candidate,actions,
   preview:markResourceShiftApplication(snapshot,candidate,preview,scoped,context,after,afterResources)};
 }catch(error){return {...identity,valid:false,reason:error instanceof Error?error.message:"Совместный вариант недоступен"};}
}

/** Create a NEW ordinary proposed amendment from checked source actions.
 * Only a human explicit draft action calls this. Source statuses, facts and
 * the live plan are untouched; normal approval and apply revalidate it.
 * @param {any} snapshot @param {string} projectId @param {string[]} changeIds
 * @param {{title:string,rationale:string}} details
 */
export function createCombinedExecutionAmendment(snapshot,projectId,changeIds,{title,rationale}){
 if(typeof rationale!=="string"||rationale.trim().length<8||rationale.trim().length>2000)
  throw Error("Укажите обоснование составной заявки (от 8 до 2000 символов)");
 const {members,actions,targetIds}=combinedExecutionActions(snapshot,projectId,changeIds);
 const description=rationale.trim()+"\nИсходные заявки (статусы не перенесены):\n"+
  members.map(c=>c.title+" ["+c.id+"]"+(c.reference?" · "+c.reference:"")).join("\n")+
  "\nИсходная редакция: "+snapshot.revision+". Оценка остатка не изменяет фактические данные.";
 const created=planChange(snapshot,projectId,{title:text(title,"название заявки"),description,targetIds});
 const {state}=mutableDraft(created.state,projectId,created.id,(_project,change)=>{
  for(const action of actions)upsert(change,structuredClone(action));
 });
 checkPlanAmendment(state,projectId,created.id);
 return {state,changeId:created.id};
}
function planAmendmentOptions(snapshot,projectId,changeIds,withCandidate,includeCombined=false){
 const project=snapshot.projects.find(p=>p.id===projectId);
 if(!project)throw Error("Проект не найден");
 const context=amendmentPlanningContext(snapshot);
 const options=changeIds.map(id=>{
  const change=(project.changes??[]).find(c=>c.id===id);
  const identity={id,title:change?.title??"Заявка не найдена",status:change?.status??null};
  try{
   if(!change||change.planAppliedAt||!["proposed","deferred","approved","in_progress"].includes(change.status))
    throw Error("Заявка больше недоступна для сравнения");
   const {candidate,preview}=forecastAmendmentScenario(snapshot,projectId,id,context);
   return {...identity,valid:true,preview,...(withCandidate?{candidate}:{})};
  }catch(error){return {...identity,valid:false,reason:error instanceof Error?error.message:"Сценарий недоступен"};}
 });
 return {projectId,revision:snapshot.revision,options,
  ...(includeCombined?{combined:combinedExecutionScenario(snapshot,projectId,changeIds,context)}:{})};
}

// Coordinated scenarios are a projection of ordinary existing proposals.
// No scenario store, assignment authority, or task execution is introduced.
const PLAN_SET_LIMIT=4;
const SET_STATUSES=new Set(["proposed","deferred","approved","in_progress"]);
const SET_APPROVED=new Set(["approved","in_progress"]);
const SET_PROJECTS=new Set(["planned","active","paused"]);
export function listPortfolioPlanProposals(snapshot){
 return snapshot.projects.filter(p=>SET_PROJECTS.has(p.status)).flatMap(p=>
  (p.changes??[]).filter(c=>SET_STATUSES.has(c.status)&&!c.planAppliedAt&&c.planAmendments?.length)
   .map(c=>({projectId:p.id,projectName:p.name,changeId:c.id,title:c.title,status:c.status,
    actionCount:c.planAmendments.length,approved:SET_APPROVED.has(c.status)})));
}
function planSetMembers(snapshot,selection){
 if(!Array.isArray(selection)||!selection.length||selection.length>PLAN_SET_LIMIT)
  throw Error("Выберите от одной до четырёх заявок разных проектов");
 const projectIds=new Set();
 const refs=selection.map(ref=>{
  if(!ref||typeof ref.projectId!=="string"||!ref.projectId||typeof ref.changeId!=="string"||!ref.changeId||
   projectIds.has(ref.projectId))throw Error("В одном варианте допускается только одна заявка каждого проекта");
  projectIds.add(ref.projectId);
  return {projectId:ref.projectId,changeId:ref.changeId};
 });
 // A canonical order makes identical selections independent of click order.
 const position=new Map(snapshot.projects.map((p,i)=>[p.id,i]));
 return refs.sort((a,b)=>(position.get(a.projectId)??Infinity)-(position.get(b.projectId)??Infinity)||
  a.projectId.localeCompare(b.projectId)||a.changeId.localeCompare(b.changeId));
}
function inspectPlanSet(snapshot,refs){
 return refs.map(({projectId,changeId})=>{
  const project=snapshot.projects.find(p=>p.id===projectId);
  const change=project?.changes?.find(c=>c.id===changeId);
  const identity={projectId,projectName:project?.name??"Проект недоступен",changeId,
   title:change?.title??"Заявка недоступна",status:change?.status??null,approved:false,
   actionCount:change?.planAmendments?.length??0};
  try{
   if(!project||!SET_PROJECTS.has(project.status)||!change||!SET_STATUSES.has(change.status)||change.planAppliedAt)
    throw Error("Заявка больше недоступна для совместного расчёта");
   const {actions}=checkPlanAmendment(snapshot,projectId,changeId);
   return {...identity,valid:true,approved:SET_APPROVED.has(change.status),actions};
  }catch(error){
   return {...identity,valid:false,reason:error instanceof Error?error.message:"Расчёт недоступен"};
  }
 });
}
function fixedDeadlineTotals(rows){
 const totals={knownBefore:0,knownAfter:0,lateBefore:0,lateAfter:0,slipBefore:0,slipAfter:0,
  newlyLate:0,worsenedLate:0,resolvedLate:0,newlyUnknown:0,missingDeadline:0,unknownAfter:0,
  comparable:0,comparableSlipBefore:0,comparableSlipAfter:0,changedDeadline:0};
 for(const r of rows){
  if(r.beforeDeadline!==r.afterDeadline)totals.changedDeadline++;
  if(!r.beforeDeadline){totals.missingDeadline++;continue}
  const a=slip(r.beforeDeadline,r.beforeFinish),b=slip(r.beforeDeadline,r.afterFinish);
  if(a!==null){totals.knownBefore++;totals.slipBefore+=a;if(a>0)totals.lateBefore++}
  if(b!==null){totals.knownAfter++;totals.slipAfter+=b;if(b>0)totals.lateAfter++}
  else totals.unknownAfter++;
  if(a!==null&&b===null)totals.newlyUnknown++;
  if(a===null||b===null)continue;
  totals.comparable++;totals.comparableSlipBefore+=a;totals.comparableSlipAfter+=b;
  if(a===0&&b>0)totals.newlyLate++;
  if(a>0&&b>a)totals.worsenedLate++;
  if(a>0&&b===0)totals.resolvedLate++;
 }
 return totals;
}
function assessPlanSet(preview,roots,chain){
 const deadlines=fixedDeadlineTotals(preview.rows),workDeadlines=preview.fixedWorkDeadlines;
 const selectedDeadlines=fixedDeadlineTotals(preview.rows.filter(r=>roots.has(r.id)));
 const otherDeadlines=fixedDeadlineTotals(preview.rows.filter(r=>!roots.has(r.id)));
 const scope=preview.resourceScope,conflicts=scope.workChanges.totals;
 const worseResources=preview.resourceRows.filter(r=>r.worsened).length;
 const beforeByProject=new Map(scope.before.projects.map(p=>[p.id,p]));
 const workChangesByProject=new Map(scope.workChanges.projects.map(p=>[p.id,p]));
 const resourceProjects=scope.after.projects.filter(p=>{
  const b=beforeByProject.get(p.id);
  return b&&(["conflictedWork","overloadDays","unavailableDays","positiveUnlinked","undated"].some(k=>p[k]!==b[k])||
   workChangesByProject.get(p.id)?.changed>0);
 }).map(p=>p.id);
 // Resource interference may extend beyond the calendar dependency graph.
 const outsideChain=resourceProjects.filter(id=>!chain.has(id));
 const warnings={
  newLate:deadlines.newlyLate,worseLate:deadlines.worsenedLate,unknownDates:deadlines.newlyUnknown,
  changedDeadline:deadlines.changedDeadline,workDeadlineChanges:workDeadlines.changedDeadline,
  newLateWork:workDeadlines.newlyLate,worseLateWork:workDeadlines.worsenedLate,
  newlyUndatedWork:preview.workSummary.newlyUndated,reserveReduced:preview.workSummary.reserveReduced,
  newConflictWork:conflicts.newlyConflicted,worseConflictWork:conflicts.worsened,
  movedConflictResource:conflicts.resourceChanged,newConflictDates:conflicts.newDateWorks,
  changedConflictKind:conflicts.changedKindWorks,worseResources,
  unlinkedIncrease:Math.max(0,scope.after.totals.positiveUnlinked-scope.before.totals.positiveUnlinked),
  undatedIncrease:Math.max(0,scope.after.totals.undated-scope.before.totals.undated)};
 const hasTradeoff=Object.values(warnings).some(n=>n>0);
 const resourceState=scope.after.totals.conflictedWork?"CONFLICTS":
  scope.after.totals.positiveUnlinked||scope.after.totals.undated?"INCOMPLETE":"NO_KNOWN_CONFLICTS";
 return {deadlines,workDeadlines,selectedDeadlines,otherDeadlines,warnings,hasTradeoff,resourceState,
  selectedProjects:roots.size,calendarChainProjects:chain.size,resourceProjects,outsideChain,
  conflictedWorkBefore:scope.before.totals.conflictedWork,conflictedWorkAfter:scope.after.totals.conflictedWork,
  newlyConflicted:conflicts.newlyConflicted,clearedConflict:conflicts.cleared,
  newConflictDateWorks:conflicts.newDateWorks,changedConflictKindWorks:conflicts.changedKindWorks,
  newConflictWorkDays:conflicts.newConflictDays,clearedConflictWorkDays:conflicts.clearedConflictDays,
  missingResourceWork:scope.after.totals.positiveUnlinked,unknownResourceWork:scope.after.totals.undated};
}
function calculatePlanSet(snapshot,refs,context){
 const checked=inspectPlanSet(snapshot,refs);
 const members=checked.map(({actions,...member})=>member);
 const invalid=members.find(m=>!m.valid);
 if(invalid)return {valid:false,members,canApply:false,reason:invalid.projectName+": "+invalid.reason};
 try{
  const candidate=structuredClone(snapshot),roots=new Set(refs.map(r=>r.projectId));
  const chain=new Set(),actions=[];
  for(const entry of checked){
   const {project,change}=find(candidate,entry.projectId,entry.changeId);
   applyToProject(project,change,entry.actions);
   change.planAmendments=[];
   for(const id of affectedPlanProjects(snapshot,entry.projectId))chain.add(id);
   for(const action of entry.actions)actions.push({projectId:entry.projectId,action});
  }
  validate(candidate);
  const scheduleMemo=context.scheduleMemo;
  const after=portfolioSchedule(candidate,{scheduleMemo}),afterResources=portfolioResources(candidate,{schedule:after,scheduleMemo});
  // Full scope is deliberate: even an independent project can lose access to
  // a shared resource. Reuse exactly the ordinary amendment projection.
  const preview=forecastCandidate(snapshot,candidate,context,{roots,affected:new Set(snapshot.projects.map(p=>p.id)),
   actions,after,afterResources,portfolio:true});
  preview.scope="portfolio";
  preview.rows=preview.rows.map(r=>({...r,selected:roots.has(r.id),downstream:!roots.has(r.id)&&chain.has(r.id)}));
  markResourceShiftApplication(snapshot,candidate,preview,actions,context,after,afterResources);
  const assessment=assessPlanSet(preview,roots,chain);
  // Present selected projects first, then all calendar/resource effects.
  const involved=new Set([...chain,...assessment.resourceProjects]);
  preview.rows.sort((a,b)=>Number(b.selected)-Number(a.selected)||Number(b.changed)-Number(a.changed)||
   Number(involved.has(b.id))-Number(involved.has(a.id)));
  return {valid:true,members,preview,assessment,canApply:members.length>=2&&members.every(m=>m.approved)&&!preview.applicationBlocker};
 }catch(error){
  return {valid:false,members,canApply:false,reason:error instanceof Error?error.message:"Расчёт недоступен"};
 }
}
/** One common calendar cohort across every valid alternative.
 * Never rank an option as faster merely because its forecast became unknown.
 */
function summarizePortfolioPlanSets(options){
 const valid=options.filter(o=>o.valid);
 if(!valid.length)return null;
 const base=valid[0].preview,lookups=valid.map(o=>new Map(o.preview.rows.map(r=>[r.id,r])));
 const common=base.rows.filter(r=>r.beforeDeadline&&r.beforeFinish&&lookups.every(m=>m.get(r.id)?.afterFinish));
 const currentCalendar=common.reduce((t,r)=>{const n=slip(r.beforeDeadline,r.beforeFinish);
  t.late+=Number(n>0);t.slip+=n;return t},{late:0,slip:0});
 const before=base.resourceScope.before.totals;
 const columns=[{id:"current",late:currentCalendar.late,slip:currentCalendar.slip,
  unknownProjects:base.rows.filter(r=>!r.beforeFinish).length,overloadDays:base.resourceBefore.overloadDays,
  unavailableDays:base.resourceBefore.unavailableDays,overloadDepth:base.resourceBefore.overloadPctDays,
  conflictWorks:before.conflictedWork,unlinked:before.positiveUnlinked,undated:before.undated,
  changedDeadline:0,newConflicts:0,newConflictDates:0,newConflictWorkDays:0,clearedConflictWorkDays:0}];
 for(const [i,o] of valid.entries()){
  const calendar=common.reduce((t,r)=>{const n=slip(r.beforeDeadline,lookups[i].get(r.id).afterFinish);
   t.late+=Number(n>0);t.slip+=n;return t},{late:0,slip:0});
  const resource=o.preview.resourceAfter,scope=o.preview.resourceScope.after.totals;
  columns.push({id:o.id,late:calendar.late,slip:calendar.slip,
   unknownProjects:o.preview.projectSummary.unknown,overloadDays:resource.overloadDays,
   unavailableDays:resource.unavailableDays,overloadDepth:resource.overloadPctDays,
   conflictWorks:scope.conflictedWork,unlinked:scope.positiveUnlinked,undated:scope.undated,
   changedDeadline:o.assessment.deadlines.changedDeadline,newConflicts:o.assessment.newlyConflicted,
   newConflictDates:o.assessment.newConflictDateWorks,newConflictWorkDays:o.assessment.newConflictWorkDays,
   clearedConflictWorkDays:o.assessment.clearedConflictWorkDays});
 }
 return {projectCount:base.rows.length,comparableProjects:common.length,columns};
}

/**
 * Compare one or two independent sets against precisely the same current
 * snapshot. One proposal per project avoids hidden field merges. A single
 * proposal is a useful reference but is still applied by its ordinary route.
 * @param {any} snapshot
 * @param {Array<{projectId:string,changeId:string}>} first
 * @param {Array<{projectId:string,changeId:string}>|null} [second]
 */
/**
 * @param {any} snapshot
 * @param {any[]} first
 * @param {any[]|null} [second]
 * @param {{focusWorks?:Array<{projectId:string,workId:string}>}} [options]
 */
export function comparePortfolioPlanSets(snapshot,first,second=null,{focusWorks=[]}={}){
 validate(snapshot);
 if(!Array.isArray(focusWorks)||focusWorks.length>4||new Set(focusWorks.map(w=>JSON.stringify([w?.projectId,w?.workId]))).size!==focusWorks.length||
  focusWorks.some(w=>!snapshot.projects.find(p=>p.id===w?.projectId)?.items.some(item=>item.id===w?.workId)))
  throw Error("Выберите до четырёх существующих работ для сравнения");
 const a=planSetMembers(snapshot,first),b=second===null?null:planSetMembers(snapshot,second);
 if(b&&same(a,b))throw Error("Выберите различающиеся составы вариантов");
 const context=amendmentPlanningContext(snapshot,focusWorks);
 const options=[{id:"A",selection:a,...calculatePlanSet(snapshot,a,context)}];
 if(b)options.push({id:"B",selection:b,...calculatePlanSet(snapshot,b,context)});
 return {kind:"ATLAS_PORTFOLIO_PLAN_SETS",revision:snapshot.revision,sourceStamp:JSON.stringify(snapshot),
  ...(focusWorks.length?{focusWorks:focusWorks.map(w=>({projectId:w.projectId,workId:w.workId}))}:{}),
  options,summary:summarizePortfolioPlanSets(options)};
}
/**
 * An atomic in-memory edit of the original portfolio. Every chosen proposal
 * must already be approved separately. Compare again at application, never
 * trust a UI preview or apply only the first successful member. Save remains
 * the existing native commit/readback route.
 * @param {any} snapshot
 * @param {any} comparison
 * @param {string} optionId
 * @param {{rationale:string}} options
 */
export function applyPortfolioPlanSet(snapshot,comparison,optionId,{rationale}){
 validate(snapshot);
 if(!comparison||comparison.kind!=="ATLAS_PORTFOLIO_PLAN_SETS"||
  comparison.revision!==snapshot.revision||comparison.sourceStamp!==JSON.stringify(snapshot))
  throw Error("Портфель изменился. Рассчитайте варианты заново");
 const option=comparison.options?.find(o=>o.id===optionId);
 if(!option?.valid)throw Error("Выберите рассчитанный вариант портфеля");
 if(typeof rationale!=="string"||rationale.trim().length<8||rationale.trim().length>2000)
  throw Error("Укажите обоснование совместного применения (от 8 до 2000 символов)");
 const refs=planSetMembers(snapshot,option.selection);
 if(refs.length<2)throw Error("Для совместного применения выберите минимум два проекта");
 const fresh=comparePortfolioPlanSets(snapshot,refs,null,{focusWorks:comparison.focusWorks??[]}).options[0];
 if(!fresh.valid)throw Error(fresh.reason);
 if(fresh.preview.applicationBlocker)throw Error(fresh.preview.applicationBlocker);
 if(!fresh.canApply)throw Error("Сначала отдельно утвердите каждую выбранную заявку");
 if(!same(fresh.preview,option.preview)||!same(fresh.assessment,option.assessment)||!same(fresh.members,option.members))
  throw Error("Последствия варианта изменились. Проверьте их заново");
 const next=structuredClone(snapshot),now=new Date().toISOString(),coordinationId=crypto.randomUUID();
 const members=fresh.members.map(m=>({projectId:m.projectId,projectName:m.projectName,changeId:m.changeId,changeTitle:m.title}));
 const coordination={id:coordinationId,sourceRevision:snapshot.revision,members};
 const memberText=members.map(m=>m.projectName+": "+m.changeTitle).join("; ");
 for(const ref of refs){
  const {project,change}=find(next,ref.projectId,ref.changeId);
  applyToProject(project,change,change.planAmendments);
  change.planAppliedAt=now;
  project.decisions.push({id:crypto.randomUUID(),kind:"plan_application",changeId:change.id,
   text:"Совместное применение утверждённых заявок ("+members.length+" проекта). "+rationale.trim()+
    "\nСостав: "+memberText+"\nПо "+fresh.assessment.deadlines.comparable+
    " сопоставимым срокам, действовавшим до применения: дней отставания "+
    fresh.assessment.deadlines.comparableSlipBefore+" → "+fresh.assessment.deadlines.comparableSlipAfter+
    "; неизвестен прогноз по исходным срокам: "+fresh.assessment.deadlines.unknownAfter+
    "; работ в ресурсных конфликтах "+fresh.assessment.conflictedWorkBefore+" → "+fresh.assessment.conflictedWorkAfter+".",
   at:now,coordination:structuredClone(coordination)});
 }
 next.revision++;
 validate(next);
 return {state:next,coordinationId};
}

/** Historical coordination records remain meaningful after a project is removed. */
export function listPortfolioPlanApplications(snapshot){
 const groups=new Map(),projects=new Map(snapshot.projects.map(p=>[p.id,p]));
 for(const project of snapshot.projects)for(const d of project.decisions??[]){
  const q=d.coordination;
  if(d.kind!=="plan_application"||!q)continue;
  let group=groups.get(q.id);
  if(!group){
   group={id:q.id,sourceRevision:q.sourceRevision,at:d.at,text:d.text,
    members:q.members.map(m=>({...m})),recorded:new Set()};
   groups.set(q.id,group);
  }
  group.recorded.add(project.id);
 }
 return [...groups.values()].map(({recorded,...group})=>({...group,recordedCount:recorded.size,
  members:group.members.map(m=>({...m,recorded:recorded.has(m.projectId),
   available:!!projects.get(m.projectId)?.changes?.some(c=>c.id===m.changeId)}))}))
  .sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||a.id.localeCompare(b.id));
}

// Historical control points never acquire facts or resource assignments that
// were not captured in the original schema. A missing Work is not an undated Work.
const revisionCalendar=basis=>basis?{id:basis.id,version:basis.version}:null;
const revisionPredecessors=ids=>[...ids].sort();
function historicalWork(work,titles){
 return {title:work.title,start:work.startDate,finish:work.finishDate,deadline:work.dueDate,
  estimateDays:work.estimateDays,durationUnit:work.durationUnit,calendarBasis:revisionCalendar(work.calendarBasis),
  ...(work.notBeforeDate!=null?{notBeforeDate:work.notBeforeDate}:{}),
  predecessors:revisionPredecessors(work.predecessors),
  predecessorTitles:revisionPredecessors(work.predecessors).map(id=>titles.get(id)??id),
  critical:work.critical,floatDays:work.floatDays??null,assignment:work.assignment?{...work.assignment}:null};
}
function historicalWorks(baseline){
 const titles=new Map(baseline.work.map(w=>[w.id,w.title]));
 return new Map(baseline.work.map(w=>[w.id,historicalWork(w,titles)]));
}
function liveRevisionWorks(snapshot,project,forecast){
 const plan=amendmentWorkPlan(snapshot,project,forecast);
 const incoming=new Map(project.items.map(w=>[w.id,[]]));
 const titles=new Map(project.items.map(w=>[w.id,w.title]));
 const resources=new Map((snapshot.resources??[]).map(r=>[r.id,r.label]));
 for(const edge of project.dependencies)incoming.get(edge.to).push(edge.from);
 return new Map(project.items.map(w=>{
  const row=plan.get(w.id),p=workProjection(w,row),predecessors=revisionPredecessors(incoming.get(w.id));
  return [w.id,{title:w.title,start:p.start,finish:p.finish,deadline:p.dueDate,
   estimateDays:p.estimateDays,durationUnit:p.durationUnit,calendarBasis:revisionCalendar(w.calendarBasis),
   ...(w.notBeforeDate!=null?{notBeforeDate:w.notBeforeDate}:{}),
   predecessors,predecessorTitles:predecessors.map(id=>titles.get(id)??id),critical:p.critical,floatDays:p.floatDays,
   assignment:recordedWorkAssignment(w,resources)}];
 }));
}
const historicalProject=b=>({id:b.id,name:b.name,version:b.version,recordedAt:b.recordedAt,
 sourceRevision:b.sourceRevision,projectStart:b.projectStart,deadline:b.deadline,
 start:b.forecastStart,finish:b.forecastFinish,workCount:b.work.length,
 recordedAssignments:b.work.filter(w=>w.assignment!=null).length,
 recordedReserves:b.work.filter(w=>w.floatDays!=null).length});
const liveRevisionProject=(p,f)=>({projectStart:p.startDate??null,deadline:p.dueDate??null,
 start:f.projectedStart??null,finish:f.projectedFinish??null});
// Compare only information known in BOTH revisions. In particular a legacy
// missing reserve or assignment cannot become an invented historical change.
function revisionWorkChanges(before,after){
 if(!before&&!after)return [];
 if(!before)return ["Добавлена работа"];
 if(!after)return ["Работа отсутствует в этой редакции"];
 const reasons=[];
 if(before.title!==after.title)reasons.push("Изменено название работы");
 if(before.estimateDays!==after.estimateDays)reasons.push("Изменена длительность");
 if(before.durationUnit!==after.durationUnit)reasons.push("Изменена единица длительности");
 if(!same(before.calendarBasis,after.calendarBasis))reasons.push("Изменён рабочий календарь");
 if((before.notBeforeDate??null)!==(after.notBeforeDate??null))reasons.push("Изменено ограничение начала работы");
 if(!same(before.predecessors,after.predecessors))reasons.push("Изменены зависимости");
 if(before.deadline!==after.deadline)reasons.push("Изменён контрольный срок");
 reasons.push(...recordedAssignmentChanges(before.assignment,after.assignment));
 if(before.floatDays!=null&&after.floatDays!=null&&before.floatDays!==after.floatDays)
  reasons.push("Изменён расчётный резерв");
 if(before.critical!=null&&after.critical!=null&&before.critical!==after.critical)
  reasons.push("Изменена критичность работы");
 if(before.finish!==null&&after.finish===null)reasons.push("Расчётные даты недоступны");
 else if(before.finish===null&&after.finish!==null)reasons.push("Появились расчётные даты");
 else if(before.start!==after.start||before.finish!==after.finish)reasons.push("Изменены расчётные даты");
 return reasons;
}
const revisionDeadlineChanged=(a,b)=>Boolean(a&&b&&a.deadline!==b.deadline);
function revisionEffect(original,reference,current,proposed,proposalAvailable){
 return {
  accumulatedShift:dateDelta(original?.finish,current?.finish),
  referenceShift:dateDelta(reference?.finish,current?.finish),
  proposalShift:proposalAvailable?dateDelta(current?.finish,proposed?.finish):null,
  finalShift:proposalAvailable?dateDelta(original?.finish,proposed?.finish):null,
  referenceFinalShift:proposalAvailable?dateDelta(reference?.finish,proposed?.finish):null,
  originalDeadlineChanged:revisionDeadlineChanged(original,current),
  referenceDeadlineChanged:revisionDeadlineChanged(reference,current),
  proposalDeadlineChanged:proposalAvailable&&revisionDeadlineChanged(current,proposed)
 };
}

/**
 * Compare the first actually recorded baseline, one selected recorded baseline,
 * the current draft, and optionally ONE unapplied proposal. No invented history,
 * no automatic approval/application and no additional persistence.
 * @param {any} snapshot
 * @param {string} projectId
 * @param {{baselineId?:string|null,changeId?:string|null}} [options]
 */
export function comparePlanRevisions(snapshot,projectId,{baselineId=null,changeId=null}={}){
 validate(snapshot);
 const project=snapshot.projects.find(p=>p.id===projectId);
 if(!project)throw Error("Проект не найден");
 const baselines=project.planBaselines??[],first=baselines[0];
 if(!first)throw Error("Сначала зафиксируйте контрольную редакцию плана");
 const reference=baselineId===null?baselines.at(-1):baselines.find(b=>b.id===baselineId);
 if(!reference)throw Error("Контрольная редакция не найдена");
 const before=portfolioSchedule(snapshot),currentForecast=before.byId.get(projectId);
 const current=liveRevisionProject(project,currentForecast);
 const currentWorks=liveRevisionWorks(snapshot,project,currentForecast);
 const original=historicalProject(first),selected=historicalProject(reference);
 const originalWorks=historicalWorks(first);
 const referenceWorks=first.id===reference.id?originalWorks:historicalWorks(reference);
 let proposedWorks=new Map(),proposal=null,proposed=null,downstream=[],resourceChange=null;
 if(changeId!==null){
  const change=(project.changes??[]).find(c=>c.id===changeId);
  const identity={id:changeId,title:change?.title??"Заявка не найдена",status:change?.status??null};
  try{
   if(!change||change.planAppliedAt||!["proposed","deferred","approved","in_progress"].includes(change.status))
    throw Error("Заявка больше недоступна для сравнения");
   const {candidate,after,afterResources}=amendmentScenario(snapshot,projectId,changeId);
   const next=candidate.projects.find(p=>p.id===projectId),nextForecast=after.byId.get(projectId);
   const projected=liveRevisionProject(next,nextForecast),projectedWorks=liveRevisionWorks(candidate,next,nextForecast);
   const beforeResources=portfolioResources(snapshot,{schedule:before});
   const affected=affectedPlanProjects(snapshot,projectId);
   const scope=comparePlanningResourceScopes(beforeResources,afterResources,affected);
   const resources={before:planningResourceTotals(beforeResources),after:planningResourceTotals(afterResources),
    scopeBefore:scope.before,scopeAfter:scope.after,scopeWorkChanges:scope.workChanges};
   const consequences=before.rows.filter(r=>r.id!==projectId).flatMap(r=>{
    const updated=after.byId.get(r.id);
    if(r.projectedStart===updated.projectedStart&&r.projectedFinish===updated.projectedFinish&&r.deadline===updated.deadline)
     return [];
    return [{id:r.id,name:r.name,beforeStart:r.projectedStart,afterStart:updated.projectedStart,
     beforeFinish:r.projectedFinish,afterFinish:updated.projectedFinish,
     shiftDays:dateDelta(r.projectedFinish,updated.projectedFinish)}];
   });
   proposed=projected;proposedWorks=projectedWorks;resourceChange=resources;downstream=consequences;
   proposal={...identity,valid:true,reason:null};
  }catch(error){
   proposal={...identity,valid:false,reason:error instanceof Error?error.message:"Сценарий недоступен"};
  }
 }
 const proposalAvailable=proposal?.valid===true;
 const ids=new Set([...originalWorks.keys(),...referenceWorks.keys(),...currentWorks.keys(),...proposedWorks.keys()]);
 const rows=[...ids].map(workId=>{
  const a=originalWorks.get(workId)??null,b=referenceWorks.get(workId)??null,
   c=currentWorks.get(workId)??null,d=proposedWorks.get(workId)??null;
  const accumulatedReasons=revisionWorkChanges(a,c),referenceReasons=revisionWorkChanges(b,c);
  const proposalReasons=proposalAvailable?revisionWorkChanges(c,d):[];
  const accumulatedChanged=accumulatedReasons.length>0;
  const referenceChanged=referenceReasons.length>0;
  const proposalChanged=proposalReasons.length>0;
  const effect=revisionEffect(a,b,c,d,proposalAvailable);
  return {workId,title:c?.title??d?.title??b?.title??a?.title??workId,
   original:a,reference:b,current:c,proposed:d,...effect,
   accumulatedChanged,referenceChanged,proposalChanged,accumulatedReasons,referenceReasons,proposalReasons,
   changed:accumulatedChanged||referenceChanged||proposalChanged};
 });
 const resourceLabels=Object.fromEntries((snapshot.resources??[]).map(r=>[r.id,r.label]));
 const calendarLabels=Object.fromEntries((snapshot.calendarLibrary??[]).map(c=>[JSON.stringify([c.id,c.version]),c.name]));
 return {projectId,revision:snapshot.revision,history:baselines.map(historicalProject),
  original,reference:selected,current,proposed,proposal,downstream,resourceChange,resourceLabels,calendarLabels,rows,
  ...revisionEffect(original,selected,current,proposed,proposalAvailable),
  totals:{work:rows.length,changed:rows.filter(r=>r.changed).length,
   accumulatedChanged:rows.filter(r=>r.accumulatedChanged).length,
   referenceChanged:rows.filter(r=>r.referenceChanged).length,
   proposalChanged:proposalAvailable?rows.filter(r=>r.proposalChanged).length:null,
   addedSinceOriginal:rows.filter(r=>!r.original&&r.current).length,
   removedSinceOriginal:rows.filter(r=>r.original&&!r.current).length,
   proposedAdded:proposalAvailable?rows.filter(r=>!r.current&&r.proposed).length:null,
   undatedCurrent:rows.filter(r=>r.current&&!r.current.finish).length,
   undatedProposed:proposalAvailable?rows.filter(r=>r.proposed&&!r.proposed.finish).length:null}};
}

export function applyPlanAmendment(snapshot,projectId,changeId) {
 const {change}=checkPlanAmendment(snapshot,projectId,changeId);
 if(!["approved","in_progress"].includes(change.status))
  throw Error("Для изменения плана необходимо утверждение человеком");
 // Forecast before writing: reject invalid horizons and dates for the whole portfolio.
 const preview=previewPlanAmendment(snapshot,projectId,changeId);
 if(preview.applicationBlocker)throw Error(preview.applicationBlocker);
 const next=structuredClone(snapshot),entry=find(next,projectId,changeId);
 applyToProject(entry.project,entry.change,entry.change.planAmendments);
 const now=new Date().toISOString();
 entry.change.planAppliedAt=now;
 entry.project.decisions.push({id:crypto.randomUUID(),kind:"plan_application",changeId,
  text:"Подтверждено применение "+entry.change.planAmendments.length+" корректировок утверждённой заявки",
  at:now});
 next.revision++;
 validate(next);
 return {state:next};
}
const shownDate = value => value||"не задана";
function describe(project,action) {
 if(action.kind==="dates")return "Сроки проекта: начало "+shownDate(action.before.startDate)+" → "+shownDate(action.after.startDate)+
  "; контрольный срок "+shownDate(action.before.dueDate)+" → "+shownDate(action.after.dueDate);
 if(action.kind==="dependency"){
  const from=project.items.find(w=>w.id===action.from)?.title??"Работа";
  const to=project.items.find(w=>w.id===action.to)?.title??"Работа";
  return (action.after?"Добавить связь: ":"Удалить связь: ")+from+" → "+to;
 }
 if(action.kind==="work"){
  const name=project.items.find(x=>x.id===action.itemId)?.title||"Работа";
  return "Работа «"+name+"»: "+action.before.estimateDays+" → "+action.after.estimateDays+
   (action.before.durationUnit==="working_days"?" раб. дн.; ":" кал. дн.; ")+
   (action.before.assignee||"без ответственного")+" → "+(action.after.assignee||"без ответственного")+
   "; срок "+shownDate(action.before.dueDate)+" → "+shownDate(action.after.dueDate)+
   "; плановый ресурс "+(action.before.resourceId||"не назначен")+" → "+(action.after.resourceId||"не назначен")+
   "; загрузка "+(action.before.allocationPct??100)+"% → "+(action.after.allocationPct??100)+"%"+
   (Object.hasOwn(action.after,"notBeforeDate")?"; начало не ранее "+shownDate(action.before.notBeforeDate)+" → "+shownDate(action.after.notBeforeDate):"");
 }
 return "Новая работа «"+action.title+"»: "+action.estimateDays+" дн.; "+
  (action.assignee||"ответственный не назначен")+"; срок "+shownDate(action.dueDate)+"; плановая загрузка "+(action.allocationPct??100)+"%";
}
function renderPlanAmendmentReview(snapshot,projectId,changeId,escape){
 const view=inspectPlanAmendment(snapshot,projectId,changeId);
 if(!view.rows.length&&!view.sourceIssue)return "";
 return '<div class="atlas-plan-review"><h4>Исходные данные заявки изменились</h4>'+
  (view.sourceIssue?'<p>'+escape(view.sourceIssue)+'</p>':"")+
  (view.needsDeferral?'<p>Для пересмотра утверждённой заявки сначала отложите её через решение.</p><button data-action="change:'+escape(changeId)+'">Открыть решение</button>':"")+
  view.rows.map(r=>'<article><strong>'+escape(r.title)+'</strong><p>'+escape(r.reason)+'</p><ul>'+r.fields.map(f=>
   '<li>'+escape(f.label)+': было '+escape(f.beforeLabel)+'; сейчас '+escape(f.currentLabel)+'; предлагалось '+escape(f.proposedLabel)+'</li>').join("")+'</ul>'+
   (view.editable&&r.canReview?'<button data-action="'+escape(planAmendmentReviewAction(changeId,r.key,view.revision))+'">Пересмотреть корректировку</button>':"")+'</article>').join("")+'</div>';
}
export function renderProjectPlanAmendments(snapshot,projectId,{previewId=null,escape=esc}={}) {
 const project=snapshot.projects.find(p=>p.id===projectId);
 if(!project)return "";
 const changes=(project.changes||[]).filter(c=>c.planAmendments?.length||
  ["proposed","deferred","approved","in_progress"].includes(c.status)).slice(-25).reverse();
 if(!changes.length)return "";
 const cards=changes.map(change=>{
  const actions=change.planAmendments||[],canEdit=eligible(change);
  let buttons="";
  if(canEdit){
   buttons='<button data-action="amend-dates:'+escape(change.id)+'">Даты проекта</button> '+
    (project.items.length?'<button data-action="amend-work:'+escape(change.id)+'">Изменить работу</button> ':"")+
    (project.items.length>1?'<button data-action="amend-dependency:'+escape(change.id)+'">Изменить связь</button> ':"")+
    '<button data-action="amend-new:'+escape(change.id)+'">Добавить работу в план</button> ';
  }
  if(actions.length&&!change.planAppliedAt)buttons+='<button data-action="preview-amendment:'+escape(change.id)+'">'+
   (previewId===change.id?"Скрыть расчёт":"Посмотреть последствия")+'</button> ';
  if(canEdit&&actions.length)buttons+='<button data-action="change:'+escape(change.id)+'">Рассмотреть утверждение</button> ';
  if(!actions.length&&["approved","in_progress"].includes(change.status))
   buttons+='<button data-action="work-change:'+escape(change.id)+'">Создать связанную работу</button> ';
  const list=actions.map(a=>'<li>'+escape(describe(project,a))+
   (canEdit?' <button data-action="remove-amendment:'+escape(change.id)+':'+escape(encodeURIComponent(key(a)))+'">Убрать</button>':"")+'</li>').join("");
  let preview="";
  if(previewId===change.id&&actions.length&&!change.planAppliedAt){
   try{
    const view=previewPlanAmendment(snapshot,projectId,change.id);
    const tr=view.rows.slice(0,20).map(r=>'<tr><td>'+escape(r.name)+(r.downstream?" · зависит от проекта":"")+'</td>'+
     '<td>'+escape(shownDate(r.beforeFinish))+' → '+escape(shownDate(r.afterFinish))+'</td>'+
     '<td>'+escape(shownDate(r.beforeDeadline))+' → '+escape(shownDate(r.afterDeadline))+'</td>'+
     '<td>'+(r.beforeSlip==null?"?":r.beforeSlip)+' → '+(r.afterSlip==null?"?":r.afterSlip)+'</td></tr>').join("");
    const resourceTable=view.resourceRows.slice(0,15).map(r=>'<tr><td>'+escape(r.label)+'</td>'+
     '<td>'+r.beforeMaxLoad+'% → '+r.afterMaxLoad+'%</td>'+
     '<td>'+r.beforeOverload+' → '+r.afterOverload+'</td>'+
     '<td>'+r.beforeUnavailable+' → '+r.afterUnavailable+'</td></tr>').join("");
    const capacity=resourceTable?
     '<p><strong>Последствия для плановых ресурсов</strong></p>'+
     '<div class="atlas-table-scroll"><table class="atlas-table"><thead><tr>'+
     '<th>Ресурс</th><th>Максимальная загрузка</th><th>Дни выше мощности</th>'+
     '<th>Дни вне доступности</th></tr></thead><tbody>'+resourceTable+'</tbody></table></div>':
     '<p class="muted">Изменений расчётной ресурсной нагрузки не обнаружено; доступность не подтверждена.</p>';
    preview='<p class="muted">Календарный CPM по сохранённым единицам работ: '+view.affected+
     ' проектов по цепочке, изменены расчётные показатели у '+view.changed+
     '. Назначение ответственных не является проверкой доступности ресурсов.</p>'+
     '<div class="atlas-table-scroll"><table class="atlas-table"><thead><tr><th>Проект</th><th>Расчётное завершение</th><th>Контрольная дата</th><th>Риск срока, дни</th></tr></thead><tbody>'+tr+'</tbody></table></div>'+
     (view.rows.length>20?'<p class="muted">Показаны первые 20 проектов из '+view.rows.length+'.</p>':"")+capacity+
     (["approved","in_progress"].includes(change.status)?
       '<button class="primary" data-action="apply-amendment:'+escape(change.id)+'">Применить утверждённую корректировку</button>':"");
   }catch(e){preview='<p class="atlas-source-error">Применение приостановлено: '+escape(e.message||String(e))+'</p>';
    try{preview+=renderPlanAmendmentReview(snapshot,projectId,change.id,escape)}catch(_error){/* preserve the actual forecast failure */}}

  }
  return '<article class="atlas-response-plan" id="atlas-amendment-'+escape(encodeURIComponent(change.id))+'" tabindex="-1"><h3>'+escape(change.title)+'</h3>'+
   '<p class="muted">Статус: '+escape(change.status)+(change.planAppliedAt?" · план изменён "+escape(change.planAppliedAt):"")+'</p>'+
   (list?'<ul>'+list+'</ul>':'<p class="muted">Конкретные параметры пока не указаны.</p>')+
   '<div class="row">'+buttons+'</div>'+preview+'</article>';
 }).join("");
 return '<section class="card" id="atlas-plan-amendments"><h2>Конкретные корректировки утверждаемого плана</h2>'+
  '<p class="muted">До решения укажите сроки, работы и ответственных. После утверждения сравните расчёт по всему зависимому портфелю и отдельно подтвердите применение. План и источники не меняются автоматически.</p>'+
  cards+(project.changes.length>25?'<p class="muted">Показаны последние 25 заявок с корректировками.</p>':"")+
  '</section>';
}
