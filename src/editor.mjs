// Named, accessible in-page editors. Never expose internal IDs as editable text.
import {validate as validateLinkedPlan,createProject,editProject,createStage,editStage,createItem,editItem,connect,createRisk,editRisk,createDecision,attach,setSourceBranch} from "./core.mjs";
import {addTarget,recordFinding,planChange,decideChange} from "./trace.mjs";
import {projectSignals,validCauseKey} from "./response.mjs";
import {isWeeklyReviewCause,responseCauseKey} from "./weekly-response.mjs";
import {projectImpact} from "./impact.mjs";
import {parseRecheckAction,recheckCandidate} from "./revision-review.mjs";
import {addPortfolioLink} from "./portfolio.mjs";
import {parsePlanReviewAction,parsePlanProposalAction,planReviewContext,decidePlanReview,planProposalContext} from "./plan-review.mjs";
import {setPlanDates,setPlanWork,addPlanWork,checkPlanAmendment,addResourcePlanChoice,setPlanDependency,addSequencePlanChoice,parsePlanAmendmentReviewAction,planAmendmentReviewContext,reviewPlanAmendmentAction} from "./plan-amendment.mjs";
import {addPlanningResource,editPlanningResource,resourceChoiceOptions} from "./resource-planning.mjs";
import {repoName,ownerName,branchName} from "./github-public.mjs";
import {selectedSourceFolder} from "./project-organization.mjs";
import {atlasT3ProjectResultLinks} from "./atlas-t3-native-recipient.mjs";

// One set of user-facing project type names for the form and navigation.
export const PROJECT_TYPE_LABELS=Object.freeze({
 personal:"Личный",team:"Команда",business:"Бизнес",
 engineering:"Разработка",research:"Исследование",
 care:"Здоровье (без медицинских записей)",other:"Другое"
});
const option=(value,label)=>({value:String(value),label});
const choice=(name,label,items,value="",required=true)=>({name,label,type:"select",options:items,value,required});
const field=(name,label,type="text",value="",required=true)=>({name,label,type,value:value??"",required});
const statusOptions=[option("planned","Запланирован"),option("active","В работе"),option("paused","Приостановлен"),option("completed","Завершён (заявлено)"),option("cancelled","Отменён")];
const workOptions=[option("todo","Запланирована"),option("in_progress","В работе"),option("blocked","Заблокирована"),option("done","Выполнена (заявлено)")];
const durationUnitOptions=[
 option("elapsed_days","Календарные дни (включая выходные)"),
 option("working_days","Рабочие дни (по указанному календарю)")
];
const workCalendarChoices=snapshot=>[
 option("","Без календаря (только календарные дни)"),
 ...(snapshot?.calendarLibrary??[]).map(c=>
  option(c.id+"@"+c.version,c.name+" · редакция "+c.version))
];
const workDurationFields=(snapshot,item=null)=>[
 choice("durationUnit","Как считать длительность",
  durationUnitOptions,item?.durationUnit??"elapsed_days"),
 choice("calendarBasis","Календарь для рабочих дней",
  workCalendarChoices(snapshot),item?.calendarBasis?
  item.calendarBasis.id+"@"+item.calendarBasis.version:"",false)
];
function workDurationPatch(get,original=null){
 const unit=get("durationUnit")||"elapsed_days";
 if(!["elapsed_days","working_days"].includes(unit))throw Error("Выберите единицу длительности");
 const selected=get("calendarBasis");
 if(unit==="elapsed_days"){
  // A calendar is never silently ignored if an external/stale form submits
  // inconsistent values. The native UI clears this choice on unit changes.
  if(selected)throw Error("Календарь допускается только для рабочих дней");
  // Unrelated edits must preserve a previously implicit elapsed-day unit.
  if((original?.durationUnit??"elapsed_days")==="elapsed_days"&&!original?.calendarBasis)
   return {};
  return {durationUnit:unit,calendarBasis:null};
 }
 const at=selected.lastIndexOf("@"),version=Number(selected.slice(at+1));
 if(at<=0||!Number.isSafeInteger(version)||version<1)
  throw Error("Выберите редакцию рабочего календаря");
 const basis={id:selected.slice(0,at),version};
 if(original?.durationUnit==="working_days"&&
  original?.calendarBasis?.id===basis.id&&original.calendarBasis.version===basis.version)
  return {};
 return {durationUnit:unit,calendarBasis:basis};
}

const changeOptions=[option("proposed","Предложено"),option("approved","Утверждено"),option("in_progress","В работе"),option("implemented","Реализовано (заявлено)"),option("deferred","Отложено"),option("rejected","Отклонено")];
const targetOptions=p=>(p.targets||[]).map(t=>option(t.id,t.title));
const workItems=p=>p.items.map(t=>option(t.id,t.title));
// Search across all works, including those outside the bounded diagram.
// Stage and ordinal distinguish identical work titles without exposing IDs.
const linkedWorkOptions=p=>{
 const stages=new Map(p.stages.map(stage=>[stage.id,stage.name]));
 const labels=p.items.map(work=>work.title+" · "+
  (stages.get(work.stageId)||"Без этапа"));
 const repeated=new Map();
 for(const label of labels)repeated.set(label,(repeated.get(label)||0)+1);
 return [option("","Выберите работу"),...p.items.map((work,i)=>
  option(work.id,labels[i]+(repeated.get(labels[i])>1?" · №"+(i+1):"")))];
};
const normalizedWorkText=value=>String(value??"").normalize("NFKC")
 .toLocaleLowerCase("ru-RU").replace(/ё/g,"е").replace(/\s+/g," ").trim();
// Only a bounded subset is rendered in the GUI; a previously selected work
// stays present even when the user changes their search text.
export function filterWorkPickerOptions(options,query,selectedId="",limit=12){
 if(!Array.isArray(options)||!Number.isInteger(limit)||limit<1||limit>40)
  throw Error("Некорректный поиск работ");
 const tokens=normalizedWorkText(query).split(" ").filter(Boolean);
 const ranked=options.filter(row=>row.value!=="").map((row,index)=>{
  const label=normalizedWorkText(row.label);
  return {row,index,label,rank:!tokens.length?2:
   label===tokens.join(" ")?0:label.startsWith(tokens[0])?1:2};
 }).filter(row=>tokens.every(token=>row.label.includes(token)));
 ranked.sort((a,b)=>a.rank-b.rank||a.index-b.index);
 const visible=ranked.slice(0,limit).map(entry=>entry.row);
 const selected=selectedId?options.find(row=>row.value===selectedId):null;
 if(selected&&!visible.some(row=>row.value===selectedId))visible.push(selected);
 const blank=options.find(row=>row.value==="")||option("","Выберите работу");
 return {options:[blank,...visible],total:ranked.length,
  shown:Math.min(limit,ranked.length),hidden:Math.max(0,ranked.length-limit)};
}
const stageOptions=p=>[option("","Без этапа"),...p.stages.map(t=>option(t.id,t.name))];
const optionalTargets=p=>[option("","Весь проект"),...targetOptions(p)];
const sourceOptions=p=>{
 const all=[option("","Заявление без внешней привязки")];
 for(const source of p.sources){
  if(source.kind==="github_owner")continue; // Catalog discovery does not attest a revision.
  const listed=Array.isArray(source.summary?.branches)?source.summary.branches:[];
  const preferred=source.kind==="github"?
   source.branch||source.summary?.ci?.branch||source.summary?.defaultBranch:null;
  const branches=[...new Set([preferred,...listed].filter(x=>typeof x==="string"&&x.length>0))];
  if(!branches.length)branches.push(source.summary?.defaultBranch||"");
  for(const branch of branches){
   const sha=source.summary?.branchHeads?.[branch];
   const observed=source.status==="ok"&&typeof sha==="string"&&/^[a-f0-9]{40}$/i.test(sha);
   const status=source.kind==="github"?(observed?"редакция наблюдалась":
    source.status==="error"?"последняя сверка не удалась":"редакция не подтверждена"):
    source.status==="ok"?"источник доступен":source.status==="error"?"ошибка проверки":"не проверен";
   all.push(option(source.id+"::"+branch,
    (source.kind==="github"?"GitHub":source.kind)+" · "+source.locator+
    (branch?" / "+branch:"")+" ("+status+")"));
  }
 }
 return all;
};
// An optional work-specific editor records the origin in the existing ledger.
function findingWorkContext(project,action){
 const fromResult=action.startsWith("finding-result:");
 if(!fromResult&&!action.startsWith("finding-work:"))return null;
 const pieces=action.slice((fromResult?"finding-result:":"finding-work:").length).split(":");
 if(pieces.length!==(fromResult?3:2)||pieces.some(value=>!value))
  throw Error("Неверная ссылка на работу и требование");
 const [workId,targetId,decisionId]=pieces.map(decodeURIComponent);
 const work=project.items.find(item=>item.id===workId);
 if(!work||!(work.targetIds||[]).includes(targetId)||
    !(project.targets||[]).some(target=>target.id===targetId))
  throw Error("Работа не связана с указанным требованием");
 const resultLink=fromResult?atlasT3ProjectResultLinks(project).find(row=>
  row.workId===workId&&row.decisionId===decisionId&&row.targetLinks.some(t=>t.id===targetId)):null;
 if(fromResult&&!resultLink)throw Error("Исходная запись Result не найдена для этой работы");
 return {workId,targetId,work,resultLink};
}
export function editorSpec(project,action,snapshot=null){
 if(action==="resource-new"||action.startsWith("resource-edit:")){
  if(!snapshot)throw Error("Для ресурсов требуется портфель");
  const id=action.startsWith("resource-edit:")?action.slice("resource-edit:".length):null;
  const r=id?(snapshot.resources||[]).find(x=>x.id===id):null;
  if(id&&!r)throw Error("Плановый ресурс не найден");
  return {title:r?"Изменить плановый ресурс: "+r.label:"Новый плановый ресурс",
   hint:"Укажите название планового ресурса. Это может быть сотрудник, бригада или оборудование. Доступность и мощность задаёте вы.",
   fields:[field("label","Название ресурса или роли","text",r?.label||""),
    field("capacityPct","Максимальная плановая мощность, %","number",String(r?.capacityPct??100)),
    field("availableFrom","Доступен с","date",r?.availableFrom||"",false),
    field("availableUntil","Доступен до (включительно)","date",r?.availableUntil||"",false)]};
 }

 if(action==="portfolio-link"){
  const projects=snapshot?.projects||[];
  if(projects.length<2)throw Error("Для связи нужны минимум два проекта");
  const options=projects.map(p=>option(p.id,p.name));
  return {title:"Межпроектная зависимость",hint:"Первый проект предоставляет результат, необходимый второму. Связь плановая, а не подтверждение релиза.",fields:[choice("from","Предшествующий проект",options,projects[0].id),choice("to","Зависимый проект",options,projects[1].id),field("note","Условие или результат зависимости","textarea","",false)]};
 }

 if(action.startsWith("plan-review:")){
  if(!snapshot)throw Error("Для решения требуется снимок портфеля");
  const request=parsePlanReviewAction(action),row=planReviewContext(snapshot,request);
  return {title:"Решение по плану: "+row.projectName,
   hint:"Перепроверка "+row.rootProjectName+" · "+row.targetTitle+" · "+row.oldSha+" → "+row.revision+
   ". Влияние по зависимостям потенциальное; решение не меняет существующий план.",
   fields:[
    choice("outcome","Что делать с текущим планом?",[
     option("keep","Сохранить действующий план"),
     option("revise","Предложить изменение плана"),
     option("defer","Отложить рассмотрение")],"defer"),
    field("rationale","Основание решения (не менее восьми символов)","textarea","",true)
   ]};
 }
 if(action.startsWith("plan-proposal:")){
  if(!snapshot)throw Error("Для заявки требуется снимок портфеля");
  const request=parsePlanProposalAction(action),ctx=planProposalContext(snapshot,request.projectId,request.decisionId);
  return {title:"Изменение плана: "+ctx.project.name,
   hint:"Предложение по решению о перепроверке "+ctx.row.targetTitle+
    ". Заявка не изменяет работы, сроки и обязательства до отдельного утверждения.",
   fields:[
    field("title","Что изменить в плане?","text","Пересмотреть план: "+ctx.row.targetTitle),
    field("description","Предлагаемое изменение и причины","textarea",ctx.decision.text,true)
   ]};
 }
 if(action.startsWith("amend-review:")){
  if(!snapshot||!project)throw Error("Для пересмотра требуется снимок проекта");
  const row=planAmendmentReviewContext(snapshot,project.id,parsePlanAmendmentReviewAction(action));
  const summary=row.fields.map(f=>{
   const details=f.state==="CURRENT_ONLY"?
    "было "+f.beforeLabel+"; сохранится текущее значение: "+f.currentLabel:
    "было "+f.beforeLabel+"; сейчас "+f.currentLabel+"; предлагалось "+f.proposedLabel;
   return f.label+": "+details.replace(/\.$/,"")+".";
  }).join(" ");
  const hint=summary+" Изменения текущего плана, которых заявка не касалась, сохранятся. "+
   (row.alreadySatisfied?"Связь уже соответствует предложению; подтверждение исключит лишнюю корректировку. ":"")+
   "Если выбранные значения уже совпадают с текущим планом, корректировка будет исключена. Сам план не изменится.";
  return {title:"Пересмотр корректировки: "+row.title,hint,fields:[
   ...row.fields.filter(f=>f.selectable).map(f=>choice("review_"+f.name,
    f.label+(f.interpretation?" (уточните значение в текущей единице)":""),[
     ...(f.required?[option("","Выберите явно")]:[]),option("current","Сохранить текущее: "+f.currentLabel),
     option("proposed","Предложить: "+(f.interpretation?f.proposedInCurrentLabel:f.proposedLabel))
    ],f.defaultChoice)),
   choice("confirmReview","Подтвердить пересмотр",[option("","Выберите решение"),
    option("review","Обновить только заявку")],"")
  ]};
 }
 if(action.startsWith("sequence-amendment:")){
  if(!project||!snapshot)throw Error("Для заявки требуется проект");
  const parts=action.slice("sequence-amendment:".length).split(":").map(decodeURIComponent);
  if(parts.length!==2||parts[0]===parts[1])throw Error("Неверная зависимость");
  const from=project.items.find(w=>w.id===parts[0]),to=project.items.find(w=>w.id===parts[1]);
  if(!from||!to)throw Error("Работы зависимости не найдены");
  const existing=(project.changes??[]).filter(c=>["proposed","deferred"].includes(c.status)&&!c.planAppliedAt);
  return {title:"Порядок в заявке: "+from.title+" → "+to.title,
   hint:"Связь войдёт в неутверждённую заявку, а не в текущий граф. Проверьте технологическую допустимость и затем общий прогноз.",
   fields:[
    choice("changeId","Заявка",[option("","Новая заявка"),...existing.map(c=>option(c.id,c.title))],"",false),
    field("title","Название новой заявки","text","Порядок: "+from.title+" → "+to.title,false),
    field("description","Основание новой заявки","textarea","Сравнение порядка конфликтующих работ.",false)
   ]};
 }
 if(action.startsWith("resource-amendment:")){
  if(!project||!snapshot)throw Error("Для заявки требуется проект");
  const workId=decodeURIComponent(action.slice("resource-amendment:".length));
  const work=project.items.find(w=>w.id===workId);
  if(!work||work.state==="done"||project.status==="cancelled")throw Error("Работа недоступна для заявки");
  const targets=resourceChoiceOptions(snapshot).filter(r=>r.value&&r.value!==(work.resourceId??""));
  if(!targets.length)throw Error("Нет другого планового ресурса");
  const existing=(project.changes??[]).filter(c=>["proposed","deferred"].includes(c.status)&&!c.planAppliedAt);
  return {title:"Ресурс в заявке: "+work.title,
   hint:"Выберите новую или существующую неутверждённую заявку. Название и основание используются только для новой заявки. Текущая Work не меняется; после добавления пересчитайте всю заявку.",
   fields:[
    choice("changeId","Заявка",[option("","Новая заявка"),...existing.map(c=>option(c.id,c.title))],"",false),
    field("title","Название новой заявки","text","Переназначение: "+work.title,false),
    field("description","Основание новой заявки","textarea","Сравнение плановых ресурсных назначений.",false),
    choice("resourceId","Плановый ресурс",targets,targets[0].value)
   ]};
 }
 if(action.startsWith("amend-dates:")||action.startsWith("amend-work:")||action.startsWith("amend-new:")||action.startsWith("amend-dependency:")){
  if(!snapshot||!project)throw Error("Для корректировки требуется снимок проекта");
  const kind=action.split(":")[0],id=action.slice(kind.length+1);
  const change=(project.changes||[]).find(x=>x.id===id);
  if(!change||!["proposed","deferred"].includes(change.status)||change.planAppliedAt)
   throw Error("Изменение нельзя уточнить после утверждения");
  const dateAction=(change.planAmendments||[]).find(a=>a.kind==="dates");
  const context="Корректировки фиксируются в заявке до утверждения; текущий план пока не меняется.";
  if(kind==="amend-dates")return {title:"Изменить плановые даты: "+change.title,hint:context,fields:[
   field("startDate","Плановое начало","date",dateAction?(dateAction.after.startDate??""):(project.startDate??""),false),
   field("dueDate","Контрольный срок","date",dateAction?(dateAction.after.dueDate??""):(project.dueDate??""),false)
  ]};
  if(kind==="amend-dependency"){
   const available=project.items.filter(w=>["todo","blocked"].includes(w.state)&&!w.actualStartDate&&!w.actualFinishDate);
   if(available.length<2)throw Error("Нужны две ещё не начатые работы");
   const options=available.map(w=>option(w.id,w.title));
   return {title:"Изменить связь: "+change.title,hint:context+" Выберите две разные работы и добавление или удаление зависимости.",
    fields:[choice("from","Предшественник",options,available[0].id),
     choice("to","Последующая работа",options,available[1].id),
     choice("presence","Действие",[option("add","Добавить зависимость"),option("remove","Удалить зависимость")],"add")]};
  }
  if(kind==="amend-work"){
   if(!project.items.length)throw Error("В проекте пока нет работ");
   const presets=Object.fromEntries(project.items.map(item=>{
    const previous=(change.planAmendments||[]).find(a=>a.kind==="work"&&a.itemId===item.id);
    const shown=previous?.after||item;
    return [item.id,{estimateDays:String(shown.estimateDays??1),
     assignee:shown.assignee||"",resourceId:shown.resourceId||"",
     allocationPct:String(shown.allocationPct??100),dueDate:shown.dueDate||"",
     notBeforeDate:(Object.hasOwn(shown,"notBeforeDate")?shown.notBeforeDate:item.notBeforeDate)||""}];
   }));
   const first=project.items[0],shown=presets[first.id];
   return {title:"Изменить работу: "+change.title,
    hint:context+" При смене работы её поля загружаются заново. Длительность измеряется в уже записанных единицах выбранной Work: календарных или рабочих днях; редакция календаря закрепляется при создании заявки.",
    selectionPresets:{name:"itemId",values:presets},fields:[
    choice("itemId","Работа",workItems(project),first.id),
    field("estimateDays","Новая длительность в единицах выбранной работы","number",shown.estimateDays),
    field("assignee","Ответственный (имя или роль)","text",shown.assignee,false),
    choice("resourceId","Плановый ресурс",resourceChoiceOptions(snapshot),shown.resourceId,false),
    field("allocationPct","Доля ресурса на этой работе, %","number",shown.allocationPct),
    field("dueDate","Срок работы","date",shown.dueDate,false),
    ...(project.startDate?[field("notBeforeDate","Начало не ранее","date",shown.notBeforeDate,false)]:[])
   ]};
  }
  return {title:"Предложить новую работу: "+change.title,hint:context,fields:[
   field("title","Название обязательства / работы"),
   choice("stageId","Этап",stageOptions(project),"",false),
   choice("targetId","Связанное требование",optionalTargets(project),"",false),
   field("estimateDays","Длительность, календарных дней","number","1"),
   field("assignee","Ответственный (имя или роль)","text","",false),
   choice("resourceId","Плановый ресурс",resourceChoiceOptions(snapshot),"",false),
   field("allocationPct","Доля ресурса на этой работе, %","number","100"),
   field("dueDate","Срок работы","date","",false)
  ]};
 }
 if(action==="new")return {title:"Новый проект",fields:[
  field("name","Название проекта"),
  choice("type","Тип проекта",Object.entries(PROJECT_TYPE_LABELS)
   .map(([value,label])=>option(value,label)),"personal"),
  {...field("goal","Цель и ожидаемый результат","textarea","",false)}
 ]};
 if(!project)throw Error("Сначала выберите проект");
 if(action==="project-edit")return {title:"Редактировать проект",fields:[
  field("name","Название проекта","text",project.name),
  field("goal","Цель","textarea",project.goal||"",false),
  field("owner","Ответственный","text",project.owner||"",false),
  choice("status","Состояние",statusOptions,project.status),
  field("startDate","Начало","date",project.startDate||"",false),
  field("dueDate","Контрольный срок","date",project.dueDate||"",false)
 ]};
 if(action.startsWith("stage-edit:")){
  const stage=project.stages.find(s=>s.id===action.slice(11));if(!stage)throw Error("Этап не найден");
  return {title:"Этап: "+stage.name,fields:[
   field("name","Название этапа","text",stage.name),
   choice("status","Состояние",statusOptions,stage.status),
   field("dueDate","Срок этапа","date",stage.dueDate||"",false)]};
 }
 if(action==="stage")return {title:"Новый этап",fields:[field("name","Название этапа")]};
 if(action.startsWith("folder-link:")){
  const folder=selectedSourceFolder(snapshot,project.id,action);
  if(!project.items.length)throw Error("Сначала добавьте работу в проект.");
  return {title:"Связать работу с каталогом: "+folder.folder,
   hint:"Каталог найден в "+folder.repository+" на выбранной редакции исходников. "+
    "Выберите существующую работу и подтвердите связь. Прежняя привязка будет заменена. "+
    "Изменение останется в черновике до сохранения.",
   fields:[{...choice("workId","Существующая работа",linkedWorkOptions(project),""),
    searchable:true}]};
 }
 if(action==="item"||action.startsWith("item-target:")||action.startsWith("folder-work:")){
  const targetId=action.startsWith("item-target:")?action.slice("item-target:".length):"";
  const target=(project.targets||[]).find(t=>t.id===targetId);
  const folder=action.startsWith("folder-work:")?
   selectedSourceFolder(snapshot,project.id,action):null;
  if(targetId&&!target)throw Error("Связанное требование не найдено");
  if(folder)return {
   title:"Работа по каталогу: "+folder.folder,
   hint:"Каталог «"+folder.folder+"» найден в "+folder.repository+
    ". Назовите работу и при необходимости выберите существующий этап или создайте новый.",
   fields:[
    field("title","Что нужно сделать?","text","Уточнить назначение каталога "+folder.folder),
    ...((project.targets||[]).length?[
     choice("targetId","Связать с ожидаемым результатом",optionalTargets(project),"",false)
    ]:[]),
    ...(project.stages.length?[choice("stageId","Этап",stageOptions(project),"",false)]:[]),
    field("newStageName","Новый этап (необязательно)","text","",false),
    field("estimateDays","Оценка длительности, дней","number","1"),
    ...workDurationFields(snapshot),
    field("dueDate","Контрольный срок работы","date","",false),
    ...(project.items.length?[choice("predecessorId","Начать после работы",[
     option("","Без зависимости"),...workItems(project)],"",false)]:[])
   ]
  };
  return {title:target?"Работа по требованию: "+target.title:"Новая работа",fields:[
   field("title","Что нужно сделать?", "text",target?"Проверить: "+target.title:""),
   choice("targetId","Связать с ожидаемым результатом",optionalTargets(project),targetId,false),
   choice("stageId","Этап",stageOptions(project),"",false),
   field("estimateDays","Оценка длительности, дней","number","1"),
   ...workDurationFields(snapshot),
   field("dueDate","Контрольный срок работы","date","",false),
   ...(project.items.length?[choice("predecessorId","Начать после работы",[
    option("","Без зависимости"),...workItems(project)],"",false)]:[]),
   field("assignee","Ответственный (имя или роль)","text","",false),
   choice("resourceId","Плановый ресурс",resourceChoiceOptions(snapshot),"",false),
   field("allocationPct","Доля ресурса на работе, %","number","100")
  ]};
 }
 if(action.startsWith("dep-to:")){
  const id=decodeURIComponent(action.slice("dep-to:".length));
  const target=project.items.find(item=>item.id===id);
  if(!target)throw Error("Работа для зависимости не найдена");
  const linked=new Set(project.dependencies.filter(dep=>dep.to===id).map(dep=>dep.from));
  const candidates=project.items.filter(item=>item.id!==id&&!linked.has(item.id))
   .map(item=>option(item.id,item.title));
  if(!candidates.length)throw Error("Нет других работ для новой зависимости");
  return {title:"Предшествующая работа для: "+target.title,
   hint:"Найдите работу по названию и выберите её. Связь появится только после подтверждения.",
   fields:[{...choice("from","Что должно быть выполнено раньше?",[
    option("","Выберите предшественника"),...candidates
   ],""),searchable:true}]};
 }
 if(action==="dep"){
  const options=workItems(project);
  if(options.length<2)throw Error("Для зависимости необходимы минимум две работы");
  // Both selects must have real, different initial values. A blank
  // controlled select is not an explicit selection and can create a
  // self-link after keyboard navigation.
  return {title:"Добавить зависимость",hint:"Следующая работа начнётся после предыдущей. Циклы запрещены.",fields:[
   choice("from","Предшествующая работа",options,options[0].value),
   choice("to","Зависимая работа",options,options[1].value)]};
 }
 if(action==="target")return {title:"Ожидаемый результат",fields:[field("title","Название требования"),field("desired","Критерий выполнения","textarea"),choice("intent","Статус цели",[option("committed","Обязательно (принято в план)"),option("candidate","Предложение")],"committed")]};
 if(action.startsWith("recheck:")){
  const {projectId,findingId,expectedSha}=parseRecheckAction(action);
  if(projectId!==project.id)throw Error("Revision review project mismatch");
  const candidate=recheckCandidate(project,findingId,expectedSha);
  if(!candidate)throw Error("Сначала обновите источник: ревизия или активный факт изменились");
  return {title:"Повторная проверка: "+candidate.target.title,
   hint:"Было: "+candidate.previousSha+" · Сейчас: "+candidate.observedSha+
    ". Это новое заявление о проверке, а не автоматическая приёмка. Старая запись останется в истории.",
   fields:[
    choice("result","Что установлено после повторной проверки?",[
     option("present","Реализовано (заявлено)"),option("partial","Частично"),option("absent","Отсутствует")],"partial"),
    choice("level","Уровень проверки",[option("implementation","Реализация"),option("test","Тестирование"),option("acceptance","Приёмка")],"test"),
    field("reference","Ссылка на подтверждающий материал","text","",false),
    field("note","Что именно перепроверено на этой ревизии?","textarea","",true)
   ]};
 }
 if(action==="finding"||action.startsWith("finding-target:")||action.startsWith("finding-work:")||action.startsWith("finding-result:")){
  const context=findingWorkContext(project,action);
  const targets=context?[option(context.targetId,project.targets.find(t=>t.id===context.targetId).title)]:targetOptions(project);
  const selected=context?.targetId||(action.startsWith("finding-target:")?action.slice("finding-target:".length):targets[0]?.value);
  const resultLink=context?.resultLink;
  return {title:resultLink?"Факт по полученному Result":"Фактическое состояние (по вашим сведениям)",
   hint:resultLink?"Работа «"+context.work.title+"», Result "+resultLink.resultId+
    ". Ссылка на сохранённое решение Atlas будет записана автоматически. Оцените содержание самостоятельно: факт остаётся заявлением, а не новой подписанной приёмкой T3.":
    context?"Наблюдение по работе «"+context.work.title+"». Связь с работой сохранится в истории. Это заявление, а не независимая приёмка.":
    "Это запись сведений, а не независимая приёмка. Для подтверждения выберите источник и версию.",
   fields:[choice("targetId","К какому требованию относится",targets,selected),
    choice("result","Что известно",[...(resultLink?[option("","Выберите оценку")]:[]),option("present","Реализовано (заявлено)"),option("partial","Частично"),option("absent","Отсутствует")],resultLink?"":"partial"),
    choice("level","Уровень заявления",[option("implementation","Реализация"),option("test","Тестирование"),option("acceptance","Приёмка")],"implementation"),
    ...(resultLink?[]:[choice("sourceRef","Внешний источник и ветка",sourceOptions(project),"",false),
      field("reference","Ссылка на документ или проверку","text","",false)]),
    field("note","Что именно наблюдалось","textarea","",Boolean(resultLink))]};
 }
 if(action.startsWith("respond:")){
  const key=decodeURIComponent(action.slice(8));
  const signal=projectSignals(project,projectImpact(project)).find(s=>s.key===key);
  if(!signal)throw Error("Причина больше не наблюдается");
  return {title:"Изменение для устранения: "+signal.title,
   ...(isWeeklyReviewCause(key)?{hint:"Действие из сохранённого разбора предлагается как обычное изменение Atlas. Утверждение, работы и применение плана остаются отдельными операциями."}:{}),fields:[
   field("title","Что предлагается изменить?","text",signal.proposalTitle??"Устранить: "+signal.title),
   field("description","Обоснование и ожидаемый результат","textarea",signal.detail,true)
  ]};
 }
 if(action.startsWith("work-change:")){
  const id=action.slice(12),change=(project.changes||[]).find(c=>c.id===id);
  if(!change||!["approved","in_progress"].includes(change.status))throw Error("Изменение не утверждено");
  return {title:"Работа по утверждённому изменению",fields:[
   field("title","Конкретная работа","text",change.title),
   choice("stageId","Этап",stageOptions(project),"",false),
   field("assignee","Ответственный","text","",false),
   field("estimateDays","Оценка, дней","number","1")
  ]};
 }
 if(action==="proposal")return {title:"Предложить изменение",fields:[field("title","Название изменения"),field("description","Суть и причина","textarea","",false),choice("targetId","На что влияет",optionalTargets(project),"",false)]};
 if(action.startsWith("change:")){
  const c=(project.changes||[]).find(x=>x.id===action.slice(7));if(!c)throw Error("Изменение не найдено");
  const choices={proposed:["approved","rejected","deferred"],deferred:["approved","rejected"],approved:["in_progress","deferred"],in_progress:["implemented","deferred"]};
  const allowed=(choices[c.status]||[]).filter(status=>
   !(c.planAppliedAt&&status==="deferred")&&
   !(c.planAmendments?.length&&!c.planAppliedAt&&status==="implemented"));
  if(!allowed.length)throw Error("Изменение завершено или отклонено");
  return {title:"Решение: "+c.title,hint:"Решение и обоснование останутся в истории. Если заявка содержит конкретную корректировку, утверждение не применяет её автоматически.",fields:[
   choice("status","Новый статус",changeOptions.filter(o=>allowed.includes(o.value)),allowed[0]),
   field("rationale","Почему принято это решение?","textarea")
  ]};
 }
 if(action==="status")return {title:"Статус проекта",fields:[choice("status","Текущий статус",statusOptions,project.status)]};
 if(action==="start"||action==="dates")return {title:"Плановые даты проекта",hint:"Указанные даты остаются исходным планом. Расчёт межпроектных зависимостей не меняет их автоматически.",fields:[
 field("startDate","Дата начала","date",project.startDate||"",false),
 field("dueDate","Контрольный срок","date",project.dueDate||"",false)
 ]};
 if(action.startsWith("duration:")){const item=project.items.find(x=>x.id===action.slice(9));if(!item)throw Error("Работа не найдена");return {title:"Продолжительность: "+item.title,fields:[field("estimateDays","Календарных дней (0–36500)","number",String(item.estimateDays??1))]}};
 if(action.startsWith("work:")){
  const item=project.items.find(x=>x.id===action.slice(5));if(!item)throw Error("Работа не найдена");
  // The legacy work editor offers one select, but domain works can have
  // multiple targetIds. Make the primary/secondary distinction explicit;
  // other associations must survive an unrelated edit of the work.
  const additional=(item.targetIds||[]).slice(1).map(id=>
   (project.targets||[]).find(t=>t.id===id)?.title||id);
  const source=project.sources.find(s=>s.id===item.sourceId);
  const hints=[];
  if(additional.length)hints.push("Работа связана с несколькими требованиями. Здесь изменяется только основная связь; остальные сохраняются: "+additional.join(", "));
  if(item.sourceId)hints.push("Сейчас привязана к "+(source?.locator||"источнику")+
   (item.sourcePath?" / "+item.sourcePath:"")+
   ". Если убрать привязку, сама работа, сроки, этап и зависимости сохранятся.");
  if(item.notBeforeDate&&(!["todo","blocked"].includes(item.state)||item.actualStartDate||item.actualFinishDate))
   hints.push("Зафиксированное ограничение начала: "+item.notBeforeDate+". Начатая работа не переносится этой корректировкой.");
  return {title:"Работа: "+item.title,
   ...(hints.length?{hint:hints.join(" ")}:{}),
   fields:[field("title","Название работы","text",item.title),choice("stageId","Этап",stageOptions(project),item.stageId||"",false),field("dueDate","Срок работы","date",item.dueDate||"",false),choice("state","Состояние",workOptions,item.state),choice("priority","Приоритет",[option("low","Низкий"),option("normal","Обычный"),option("high","Высокий"),option("critical","Критический")],item.priority),field("assignee","Ответственный","text",item.assignee,false),field("estimateDays","Плановая длительность, дней","number",String(item.estimateDays??1)),...workDurationFields(snapshot,item),...(project.startDate&&["todo","blocked"].includes(item.state)&&!item.actualStartDate&&!item.actualFinishDate?[field("notBeforeDate","Начало не ранее","date",item.notBeforeDate||"",false)]:[]),field("actualStartDate","Фактическое начало (введено пользователем)","date",item.actualStartDate||"",false),field("actualFinishDate","Фактическое завершение (введено пользователем)","date",item.actualFinishDate||"",false),choice("resourceId","Плановый ресурс",resourceChoiceOptions(snapshot),item.resourceId||"",false),field("allocationPct","Доля ресурса, %","number",String(item.allocationPct??100)),choice("targetId",additional.length?"Основное ожидаемое требование":"Связать с ожидаемым результатом",optionalTargets(project),item.targetIds?.[0]||"",false),
   ...(item.sourceId?[choice("sourceLink","Связь с источником",[
    option("keep","Оставить привязку"),option("remove","Убрать привязку")],"keep")]:[])]};
 }
 if(action==="risk")return {title:"Новый риск",fields:[field("text","Что может помешать?","textarea")]};
 if(action.startsWith("risk-edit:")){
  const risk=project.risks.find(r=>r.id===action.slice(10));if(!risk)throw Error("Риск не найден");
  return {title:"Риск: "+risk.title,fields:[
   field("title","Описание риска","textarea",risk.title),
   choice("status","Состояние",[option("open","Открыт"),option("closed","Закрыт")],risk.status)]};
 }
 if(action==="decision")return {title:"Зафиксировать решение",fields:[field("text","Решение и основание","textarea")]};
 if(action.startsWith("source-branch:")){
  const id=decodeURIComponent(action.slice("source-branch:".length));
  const source=project?.sources?.find(s=>s.id===id&&s.kind==="github");
  if(!source)throw Error("Репозиторий для изменения ветки не найден");
  return {title:"Ветка проверок GitHub",hint:"Если оставить поле пустым, будет выбрана основная ветка. Результаты наблюдения прежней ветки не переносятся. Предыдущие сохранения остаются в истории.",
   fields:[field("branch","Название ветки","text",source.branch||"",false)]};
 }
 if(action==="source")return {title:"Добавить источник проекта",hint:"Atlas проверяет выбранную ветку открытого репозитория GitHub. Оставьте поле ветки пустым для основной ветки. Приватный доступ пока не подключён.",fields:[choice("kind","Тип источника",[
  option("github","Репозиторий GitHub"),option("github_owner","Организация или пользователь GitHub"),
  option("gitlab","GitLab (ссылка)"),option("forgejo","Forgejo (ссылка)"),option("gitea","Gitea (ссылка)"),
  option("obsidian","Obsidian (ссылка)"),option("anytype","Anytype (ссылка)"),option("jira","Jira (ссылка)"),
  option("file","Файл"),option("other","Другой источник")],"github"),field("locator","Адрес репозитория или источника"),
  field("branch","Ветка GitHub для проверок (необязательно)","text","",false)]};
 throw Error("Неизвестная форма: "+action);
}
// One select may control fields in the same form, e.g. which work item is
// being amended. Use the selected item's own baseline/proposed values.
export function editorSelectionFields(spec,previous,name,value){
 // One user decision must produce one internally consistent Work duration.
 // Choosing an exact calendar switches to working days; switching back to
 // elapsed days clears the pinned calendar instead of silently ignoring it.
 // This is a form-state transformation only, not a Store or CPM operation.
 const options=spec?.fields??[];
 const duration=options.find(field=>field.name==="durationUnit");
 const calendar=options.find(field=>field.name==="calendarBasis");
 if(duration&&calendar){
  if(name==="calendarBasis"){
   if(value==="")return {...previous,calendarBasis:"",durationUnit:"elapsed_days"};
   if(!calendar.options?.some(option=>option.value===value))
    throw Error("Выберите доступную редакцию рабочего календаря");
   return {...previous,calendarBasis:value,durationUnit:"working_days"};
  }
  if(name==="durationUnit"){
   if(value==="elapsed_days")return {...previous,durationUnit:value,calendarBasis:""};
   if(value==="working_days")return {...previous,durationUnit:value};
   throw Error("Выберите единицу длительности");
  }
 }
 const preset=spec?.selectionPresets;
 if(!preset||preset.name!==name)return {...previous,[name]:value};
 const fields=preset.values?.[value];
 if(!fields)throw Error("Неизвестный объект выбранной работы");
 return {...previous,...fields,[name]:value};
}
export function renderEditor(spec,esc){
 const fields=spec.fields.map(x=>{
  const id="atlas-field-"+x.name;
  const attrs=' id="'+id+'" name="'+esc(x.name)+'"'+(x.required?' required':'');
  let control;
  if(x.type==="select")control='<select'+attrs+'>'+x.options.map(o=>'<option value="'+esc(o.value)+'"'+(o.value===x.value?' selected':'')+'>'+esc(o.label)+'</option>').join("")+'</select>';
  else if(x.type==="textarea")control='<textarea'+attrs+' rows="3">'+esc(x.value)+'</textarea>';
  else control='<input'+attrs+' type="'+esc(x.type)+'" value="'+esc(x.value)+'"'+(x.type==="number"?' min="'+(x.name==="allocationPct"||x.name==="capacityPct"?"1":"0")+'" max="'+(x.name==="allocationPct"?"100":x.name==="capacityPct"?"1000":"36500")+'" step="1"':'')+'>';
  return '<label class="atlas-field" for="'+id+'"><span>'+esc(x.label)+'</span>'+control+'</label>';
 }).join("");
 return '<section class="card atlas-editor" aria-labelledby="atlas-editor-title"><h2 id="atlas-editor-title">'+esc(spec.title)+'</h2>'+(spec.hint?'<p class="muted">'+esc(spec.hint)+'</p>':"")+'<form id="atlas-editor-form"><div class="atlas-form-grid">'+fields+'</div><div class="row"><button type="submit" class="primary">Сохранить</button><button type="button" data-action="cancel-editor">Отмена</button></div></form></section>';
}
/**
 * Every ordinary editor changes the draft snapshot. Navigation metadata is
 * optional: creation can identify a project or Work; amendment routes can
 * identify a proposal and report an already satisfied action.
 * @returns {{state:any,projectId?:string,workId?:string,changeId?:string|null,removed?:boolean}}
 */
export function applyEditor(snapshot,projectId,action,input){
 const get=k=>String(input.get(k)??"").trim();
 const integer=k=>{const raw=get(k);if(!/^\d+$/.test(raw))throw Error("Введите неотрицательное целое число");return Number(raw)};
 const percentage=k=>get(k)===""?100:integer(k);
 if(action.startsWith("amend-review:")){
  if(get("confirmReview")!=="review")throw Error("Подтвердите пересмотр заявки");
  const request=parsePlanAmendmentReviewAction(action),row=planAmendmentReviewContext(snapshot,projectId,request);
  const choices=Object.fromEntries(row.fields.filter(f=>f.selectable).map(f=>[f.name,get("review_"+f.name)]));
  return reviewPlanAmendmentAction(snapshot,projectId,request,choices);
 }
 if(action.startsWith("plan-review:")){
  const request=parsePlanReviewAction(action);
  if(request.projectId!==projectId)throw Error("Неверный проект решения");
  return {state:decidePlanReview(snapshot,request,{outcome:get("outcome"),rationale:get("rationale")}).state};
 }
 if(action.startsWith("plan-proposal:")){
  const request=parsePlanProposalAction(action);
  if(request.projectId!==projectId)throw Error("Неверный проект заявки");
  const ctx=planProposalContext(snapshot,request.projectId,request.decisionId);
  const targetIds=ctx.row.rootProjectId===projectId?[ctx.row.targetId]:[];
  const result=planChange(snapshot,projectId,{title:get("title"),description:get("description"),targetIds});
  const next=result.state,change=next.projects.find(p=>p.id===projectId).changes.find(c=>c.id===result.id);
  change.planReviewDecisionId=ctx.decision.id;
  validateLinkedPlan(next);
  return {state:next};
 }
 if(action==="resource-new")return {state:addPlanningResource(snapshot,{label:get("label"),capacityPct:integer("capacityPct"),availableFrom:get("availableFrom"),availableUntil:get("availableUntil")}).state};
 if(action.startsWith("resource-edit:"))return {state:editPlanningResource(snapshot,action.slice("resource-edit:".length),{label:get("label"),capacityPct:integer("capacityPct"),availableFrom:get("availableFrom"),availableUntil:get("availableUntil")}).state};
 if(action.startsWith("sequence-amendment:")){
  const parts=action.slice("sequence-amendment:".length).split(":").map(decodeURIComponent);
  if(parts.length!==2)throw Error("Неверная зависимость");
  return addSequencePlanChoice(snapshot,projectId,{from:parts[0],to:parts[1],changeId:get("changeId")||null,
   title:get("title"),description:get("description")});
 }
 if(action.startsWith("amend-dependency:")){
  const presence=get("presence");
  if(!["add","remove"].includes(presence))throw Error("Выберите действие с зависимостью");
  return {state:setPlanDependency(snapshot,projectId,action.slice("amend-dependency:".length),
   {from:get("from"),to:get("to"),present:presence==="add"}).state};
 }
 if(action.startsWith("resource-amendment:"))return addResourcePlanChoice(snapshot,projectId,
  decodeURIComponent(action.slice("resource-amendment:".length)),{changeId:get("changeId")||null,
   title:get("title"),description:get("description"),resourceId:get("resourceId")});
 if(action.startsWith("amend-dates:"))return {state:setPlanDates(snapshot,projectId,action.slice(12),{
  startDate:get("startDate"),dueDate:get("dueDate")}).state};
 if(action.startsWith("amend-work:"))return {state:setPlanWork(snapshot,projectId,action.slice(11),{
  itemId:get("itemId"),estimateDays:integer("estimateDays"),assignee:get("assignee"),dueDate:get("dueDate"),resourceId:get("resourceId"),allocationPct:percentage("allocationPct"),
  ...(input.get("notBeforeDate")!=null?{notBeforeDate:get("notBeforeDate")||null}:{})}).state};
 if(action.startsWith("amend-new:"))return {state:addPlanWork(snapshot,projectId,action.slice(10),{
  title:get("title"),stageId:get("stageId"),targetId:get("targetId"),estimateDays:integer("estimateDays"),
  assignee:get("assignee"),dueDate:get("dueDate"),resourceId:get("resourceId"),allocationPct:percentage("allocationPct")}).state};
 if(action==="new"){const r=createProject(snapshot,{name:get("name"),type:get("type"),goal:get("goal")});return {state:r.state,projectId:r.id}}
 if(action==="portfolio-link")return {state:addPortfolioLink(snapshot,{from:get("from"),to:get("to"),note:get("note")})};
 const p=snapshot.projects.find(x=>x.id===projectId);
 if(!p)throw Error("Проект не найден");
 if(action==="project-edit")return {state:editProject(snapshot,projectId,{
  name:get("name"),goal:get("goal"),owner:get("owner"),status:get("status"),
  startDate:get("startDate")||null,dueDate:get("dueDate")||null
 })};
 if(action==="stage")return {state:createStage(snapshot,projectId,get("name")).state};
 if(action.startsWith("stage-edit:"))return {state:editStage(snapshot,projectId,action.slice(11),{
  name:get("name"),status:get("status"),dueDate:get("dueDate")||null
 })};
 if(action.startsWith("risk-edit:"))return {state:editRisk(snapshot,projectId,action.slice(10),{
  title:get("title"),status:get("status")
 })};
 if(action.startsWith("folder-link:")){
  const folder=selectedSourceFolder(snapshot,projectId,action);
  const id=get("workId");
  const selected=p.items.find(item=>item.id===id);
  if(!selected)throw Error("Выберите существующую работу для связи с каталогом.");
  if(selected.sourceId===folder.sourceId&&selected.sourcePath===folder.folder&&
     selected.sourceRevision===folder.commitSha)
   throw Error("Эта работа уже связана с выбранным каталогом.");
  return {state:editItem(snapshot,projectId,id,{
   sourceId:folder.sourceId,sourcePath:folder.folder,sourceRevision:folder.commitSha
  })};
 }
 if(action==="item"||action.startsWith("item-target:")||action.startsWith("folder-work:")){
  const origin=action.startsWith("folder-work:")?
   selectedSourceFolder(snapshot,projectId,action):null;
  // Creating a stage and its first linked work is one confirmed draft edit.
  let workState=snapshot,stageId=get("stageId");
  const newStage=origin?get("newStageName"):"";
  if(newStage){
   if(stageId)throw Error("Выберите существующий этап или укажите новый.");
   const created=createStage(snapshot,projectId,newStage);
   workState=created.state;stageId=created.id;
  }
  const r=createItem(workState,projectId,{title:get("title"),stageId,
   assignee:get("assignee"),targetIds:get("targetId")?[get("targetId")]:[],
   resourceId:get("resourceId"),allocationPct:percentage("allocationPct")});
  // Only explicit choices affect the plan; discovery alone adds no dependency.
  const work=editItem(r.state,projectId,r.id,{
   estimateDays:integer("estimateDays"),...workDurationPatch(get),
   dueDate:get("dueDate")||null,...(origin?{
    sourceId:origin.sourceId,sourcePath:origin.folder,sourceRevision:origin.commitSha
   }:{})
  });
  const predecessorId=get("predecessorId");
  return {state:predecessorId?connect(work,projectId,predecessorId,r.id):work,workId:r.id};
 }
 if(action.startsWith("dep-to:")){
  const id=decodeURIComponent(action.slice("dep-to:".length));
  const from=get("from");
  if(!p.items.some(item=>item.id===id)||!p.items.some(item=>item.id===from&&item.id!==id)||
     p.dependencies.some(dep=>dep.from===from&&dep.to===id))
   throw Error("Связь работ больше недоступна. Откройте форму заново.");
  return {state:connect(snapshot,projectId,from,id),workId:id};
 }
 if(action==="dep")return {state:connect(snapshot,projectId,get("from"),get("to"))};
 if(action==="target")return {state:addTarget(snapshot,projectId,{title:get("title"),desired:get("desired"),intent:get("intent")}).state};
 if(action.startsWith("recheck:")){
  const {projectId:requestProject,findingId,expectedSha}=parseRecheckAction(action);
  if(requestProject!==projectId)throw Error("Revision review project mismatch");
  const candidate=recheckCandidate(p,findingId,expectedSha);
  if(!candidate)throw Error("Повторная проверка отклонена: исходная ревизия или актуальный факт изменились");
  return {state:recordFinding(snapshot,projectId,{
   targetId:candidate.target.id,result:get("result"),level:get("level"),
   sourceId:candidate.source.id,ref:candidate.claim.ref,revision:candidate.observedSha,
   reference:get("reference"),note:get("note"),reviewOfFindingId:candidate.claim.id
  }).state};
 }
 if(action==="finding"||action.startsWith("finding-target:")||action.startsWith("finding-work:")||action.startsWith("finding-result:")){
  const context=findingWorkContext(p,action);
  if(context&&get("targetId")!==context.targetId)
   throw Error("Нельзя изменить требование для наблюдения по конкретной работе");
  if(context?.resultLink){
   // The selected existing Decision fixes the origin; never accept a
   // different work, target or source supplied by a stale/edited form.
   if(get("sourceRef")||get("reference")||!get("note"))
    throw Error("Укажите собственную оценку выбранного Result без подмены источника");
   return {state:recordFinding(snapshot,projectId,{targetId:context.targetId,
    result:get("result"),level:get("level"),reference:context.resultLink.reference,
    note:get("note"),workId:context.workId}).state};
  }
  const sourceRef=get("sourceRef");
  const marker=sourceRef.indexOf("::");
  const sourceId=marker>=0?sourceRef.slice(0,marker):null;
  const ref=marker>=0?sourceRef.slice(marker+2)||null:null;
  const source=p.sources.find(s=>s.id===sourceId);
  if(sourceId&&!source)throw Error("Источник не найден");
  const revision=source&&source.status==="ok"&&ref?source.summary?.branchHeads?.[ref]||null:null;
  return {state:recordFinding(snapshot,projectId,{targetId:get("targetId"),result:get("result"),level:get("level"),sourceId,ref,revision,reference:get("reference"),note:get("note"),workId:context?.workId??null}).state};
 }
 if(action.startsWith("respond:")){
  const key=decodeURIComponent(action.slice(8));
  const signal=projectSignals(p,projectImpact(p)).find(s=>s.key===key);
  if(!signal||!validCauseKey(p,key))throw Error("Причина больше не наблюдается");
  if((p.changes||[]).some(c=>responseCauseKey(c)===key&&["proposed","approved","in_progress"].includes(c.status)))throw Error("Активное изменение для причины уже существует");
  const result=planChange(snapshot,projectId,{title:get("title"),description:get("description"),targetIds:signal.targetIds,causeKey:key});
  return {state:result.state,...(isWeeklyReviewCause(key)?{changeId:result.id}:{})};
 }
 if(action.startsWith("work-change:")){
  const changeId=action.slice(12),change=(p.changes||[]).find(c=>c.id===changeId);
  if(!change||!["approved","in_progress"].includes(change.status))throw Error("Изменение не утверждено");
  const created=createItem(snapshot,projectId,{title:get("title"),stageId:get("stageId"),assignee:get("assignee"),targetIds:change.targetIds,changeId});
  return {state:editItem(created.state,projectId,created.id,{estimateDays:integer("estimateDays")})};
 }
 if(action==="proposal")return {state:planChange(snapshot,projectId,{title:get("title"),description:get("description"),targetIds:get("targetId")?[get("targetId")]:[]}).state};
 if(action.startsWith("change:")){
  const id=action.slice(7),status=get("status");
  const current=p.changes?.find(c=>c.id===id);
  if(["approved","in_progress"].includes(status)&&current?.planAmendments?.length&&!current.planAppliedAt)
   checkPlanAmendment(snapshot,projectId,id);
  return {state:decideChange(snapshot,projectId,id,{status,rationale:get("rationale")}).state};
 }
 if(action==="status")return {state:editProject(snapshot,projectId,{status:get("status")})};
 if(action==="start"||action==="dates")return {state:editProject(snapshot,projectId,{startDate:get("startDate")||null,dueDate:get("dueDate")||null})};
 if(action.startsWith("duration:"))return {state:editItem(snapshot,projectId,action.slice(9),{estimateDays:integer("estimateDays")})};
 if(action.startsWith("work:")){
  const id=action.slice(5),item=p.items.find(w=>w.id===id);
  if(!item)throw Error("Работа не найдена");
  // The editor can change the first association but cannot express edits
  // to the remaining associations. Do not silently drop them on Save.
  const sourceLink=get("sourceLink");
  if(sourceLink&&!["keep","remove"].includes(sourceLink))
   throw Error("Выберите действие с источником заново.");
  if(sourceLink==="remove"&&!item.sourceId)
   throw Error("Связь с источником уже отсутствует.");
  const selected=get("targetId"),rest=(item.targetIds||[]).slice(1);
  const targetIds=[...(selected?[selected]:[]),...rest.filter(link=>link!==selected)];
  return {state:editItem(snapshot,projectId,id,{title:get("title"),stageId:get("stageId")||null,dueDate:get("dueDate")||null,state:get("state"),priority:get("priority"),assignee:get("assignee"),estimateDays:integer("estimateDays"),...workDurationPatch(get,item),
   ...(input.get("notBeforeDate")!=null?{notBeforeDate:get("notBeforeDate")||null}:{}),
   ...(get("actualStartDate")||(item.actualStartDate??null)!==null?{actualStartDate:get("actualStartDate")||null}:{}),
   ...(get("actualFinishDate")||(item.actualFinishDate??null)!==null?{actualFinishDate:get("actualFinishDate")||null}:{}),
   resourceId:get("resourceId"),allocationPct:percentage("allocationPct"),targetIds,
   ...(sourceLink==="remove"?{sourceId:null}:{})})};
 }
 if(action==="risk")return {state:createRisk(snapshot,projectId,get("text"))};
 if(action==="decision")return {state:createDecision(snapshot,projectId,get("text"))};
 if(action.startsWith("source-branch:")){
  const branch=get("branch");
  if(branch)try{branchName(branch)}catch{throw Error("Укажите корректное имя ветки GitHub.");}
  const id=decodeURIComponent(action.slice("source-branch:".length));
  return {state:setSourceBranch(snapshot,projectId,id,branch||null)};
 }
 if(action==="source"){
  const kind=get("kind"),locator=get("locator"),branch=get("branch");
  if(branch&&kind!=="github")throw Error("Выбор ветки доступен только для репозитория GitHub.");
  if(branch)try{branchName(branch)}catch{throw Error("Укажите корректное имя ветки GitHub.");}
  if(kind==="github"||kind==="github_owner"){
   try{kind==="github"?repoName(locator):ownerName(locator)}
   catch{throw Error(kind==="github"?"Введите адрес открытого репозитория в формате github.com/владелец/репозиторий.":"Введите имя или адрес открытой организации либо пользователя GitHub.");}
  }
  return {state:attach(snapshot,projectId,kind,locator,branch?{branch}:{}).state};
 }
 throw Error("Неизвестное действие");
}
