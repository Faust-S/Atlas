// Read-only response panel over existing projects, findings, changes, decisions and work.
// No independent task engine, execution authority or persistent response store.
import {isWeeklyReviewCause,weeklyResponseIndex,responseCauseKey} from './weekly-response.mjs';
const ESCAPE = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const attentionStates = new Set(['unknown','stale','conflict','gap_reported','partial_reported','implemented_claim','test_claim']);
const statusLabel = {proposed:'Предложено',approved:'Утверждено',in_progress:'В работе',implemented:'Реализовано (заявлено)',deferred:'Отложено',rejected:'Отклонено'};
const activeChangeStatuses = new Set(['proposed','approved','in_progress']);
const signalOrder={blocked:0,review:1,planning:2};

// This is a derived disposition of the existing change record, not a
// second workflow or execution state. A concrete plan never needs a
// fabricated linked Work merely to satisfy a dashboard count.
export function changePlanningState(change,linkedChangeIds){
 if(change.planAppliedAt)return 'plan_applied';
 if(!['approved','in_progress'].includes(change.status))return 'inactive';
 if(change.planAmendments?.length)return 'plan_pending';
 return linkedChangeIds.has(change.id)?'work_linked':'work_missing';
}

export function validCauseKey(project,key,weeklyReviewIds=null){
 if(typeof key!=='string'||key.length>180)return false;
 if(['project-stopped','completion-review','criteria-missing'].includes(key))return true;
 const colon=key.indexOf(':');if(colon<1)return false;
 const kind=key.slice(0,colon),ref=key.slice(colon+1);
 if(!ref)return false;
 if(kind==='weekly-review')return weeklyReviewIds?weeklyReviewIds.has(ref):(project.weeklyCommitmentReviews??[]).some(r=>r.id===ref);
 const lookup={
  'work-blocked':project.items,
  'source-issue':project.sources,
  'target-review':project.targets||[]
 };
 return Array.isArray(lookup[kind])&&lookup[kind].some(x=>x.id===ref);
}

export function projectSignals(project,impact){
 if(!project||!Array.isArray(impact?.rows))throw Error('Atlas project impact is required');
 const signals=[];
 const add=(key,title,detail,level,targetIds=[])=>signals.push({key,title,detail,level,targetIds});
 if(['paused','cancelled'].includes(project.status))add('project-stopped','Проект приостановлен или отменён','Требуется решение о продолжении или пересмотре плана','blocked');
 for(const item of project.items||[]){
  if(item.state==='blocked')add('work-blocked:'+item.id,'Заблокирована работа: '+item.title,'Уточнить препятствие и согласовать изменение плана','blocked',item.targetIds||[]);
 }
 for(const row of impact.rows){
  if(row.intent!=='committed'||!attentionStates.has(row.assessment))continue;
  const title='Требование: '+row.title;
  const reason=row.reasons?.join('; ')||'Достоверность результата требует проверки';
  add('target-review:'+row.targetId,title,reason,row.assessment==='gap_reported'||row.assessment==='partial_reported'?'planning':'review',[row.targetId]);
 }
 for(const source of project.sources||[]){
  // Existing cause-bound response chain also covers public GitHub CI evidence.
  // CI failure concerns the code check, never automatically a product verdict.
  const check=source.kind==='github'?source.summary?.ci:null;
  let detail=null;
  if(source.status==='error'||source.status==='never')
   detail=source.error||'Наблюдение отсутствует или недоступно';
  else if(check?.state==='observed'&&check.headCurrent==='previous')
   detail='Проверка GitHub Actions относится к другой редакции ветки. Нужно сопоставить версии и требования проекта';
  else if(check?.state==='observed'&&check.status==='completed'&&
     ['failure','timed_out','action_required','stale'].includes(check.conclusion))
   detail='Проверка исходного кода GitHub завершилась с ошибкой. Уточните причину, но не делайте вывод о готовности проекта';
  else if(check?.state==='observed'&&check.status==='completed'&&
     ['cancelled','neutral','skipped'].includes(check.conclusion))
   detail='Проверка GitHub не подтвердила успешную сборку. Уточните состояние исходного кода';
  else if(check?.state==='invalid'||check?.state==='unavailable')
   detail='Не удалось подтвердить состояние GitHub Actions для выбранной ветки';
  else if(source.summary?.complete===false){
   const branch=source.branch||source.summary?.ci?.branch||source.summary?.defaultBranch;
   const sha=typeof branch==='string'?source.summary?.branchHeads?.[branch]:null;
   // A partial repository-wide list can still verify the specific selected
   // branch. Don't create a management discrepancy from pagination alone.
   const selectedBranchSeen=source.kind==='github'&&
    source.summary?.scope==='repository'&&
    Array.isArray(source.summary?.branches)&&source.summary.branches.includes(branch)&&
    typeof sha==='string'&&/^[a-f0-9]{40}$/i.test(sha);
   if(!selectedBranchSeen)
    detail='Список источников неполон. Проверьте выбранную ветку перед решением';
  }
  if(detail)add('source-issue:'+source.id,'Источник требует сверки: '+source.locator,detail,'review');
 }
 signals.push(...weeklyResponseIndex(project).signals);
 if(!(project.targets||[]).some(t=>t.intent==='committed'))add('criteria-missing','Не определены обязательные результаты','Уточнить требования и критерии достижения цели','planning');
 if(project.status==='completed')add('completion-review','Завершение проекта заявлено','Для принятия результата нужна независимая проверка','review');
 return signals.sort((a,b)=>signalOrder[a.level]-signalOrder[b.level]||a.title.localeCompare(b.title));
}

export function responseState(project,impact){
 const signals=projectSignals(project,impact);
 const known=new Map(signals.map(s=>[s.key,s]));
 const changes=project.changes||[],work=project.items||[],decisions=project.decisions||[];
 const linkedChangeIds=new Set(work.map(item=>item.changeId).filter(Boolean));
 const states=new Map(changes.map(c=>[c.id,changePlanningState(c,linkedChangeIds)]));
 // Index the ordinary records once, retaining original array order for
 // multiple changes under the same cause. No derived state is persisted.
 const changesByCause=new Map(),workByCause=new Map(),decisionsByCause=new Map(),causeByChangeId=new Map();
 const append=(map,key,value)=>{
  if(!known.has(key))return;
  if(!map.has(key))map.set(key,[]);
  map.get(key).push(value);
 };
 for(const c of changes){
  const key=responseCauseKey(c);
  causeByChangeId.set(c.id,key);append(changesByCause,key,c);
 }
 for(const item of work)append(workByCause,causeByChangeId.get(item.changeId),item);
 for(const decision of decisions)append(decisionsByCause,causeByChangeId.get(decision.changeId),decision);
 const rows=signals.map(signal=>{
  const related=changesByCause.get(signal.key)??[];
  const active=related.filter(change=>activeChangeStatuses.has(change.status));
  const linkedWork=workByCause.get(signal.key)??[];
  const linkedDecisions=decisionsByCause.get(signal.key)??[];
  const workMissingIds=active.filter(c=>states.get(c.id)==='work_missing').map(c=>c.id);
  const pendingPlanIds=active.filter(c=>states.get(c.id)==='plan_pending').map(c=>c.id);
  const appliedPlanIds=related.filter(c=>states.get(c.id)==='plan_applied').map(c=>c.id);
  return {...signal,changes:related,activeChanges:active,work:linkedWork,decisions:linkedDecisions,
   needsProposal:isWeeklyReviewCause(signal.key)?related.length===0:active.length===0,workMissingIds,pendingPlanIds,appliedPlanIds,
   approvedWithoutWork:workMissingIds.length>0};
 });
 return {rows,signals:signals.length,unplanned:rows.filter(row=>row.needsProposal).length,
  proposed:rows.reduce((sum,row)=>sum+row.activeChanges.filter(c=>c.status==='proposed').length,0),
  approvedWithoutWork:rows.filter(row=>row.approvedWithoutWork).length,
  pendingPlans:rows.reduce((n,row)=>n+row.pendingPlanIds.length,0),
  appliedPlans:rows.reduce((n,row)=>n+row.appliedPlanIds.length,0),
  resolved:changes.filter(change=>change.causeKey&&!known.has(change.causeKey)).length};
}

export function portfolioResponses(snapshot,inspectProject){
 const rows=snapshot.projects.map(project=>{
  const state=responseState(project,inspectProject(project));
  return {projectId:project.id,name:project.name,...state};
 });
 return {rows,signals:rows.reduce((sum,row)=>sum+row.signals,0),
  unplanned:rows.reduce((sum,row)=>sum+row.unplanned,0),
  proposed:rows.reduce((sum,row)=>sum+row.proposed,0),
  approvedWithoutWork:rows.reduce((sum,row)=>sum+row.approvedWithoutWork,0),
  pendingPlans:rows.reduce((sum,row)=>sum+row.pendingPlans,0),
  appliedPlans:rows.reduce((sum,row)=>sum+row.appliedPlans,0)};
}

export function renderProjectResponses(project,impact,escape=ESCAPE){
 const state=responseState(project,impact);
 const rows=state.rows.slice(0,60).map(row=>{
  const plans=row.changes.map(change=>{
   const decisions=row.decisions.filter(decision=>decision.changeId===change.id);
   const jobs=row.work.filter(item=>item.changeId===change.id);
   const status='<span class="tag">'+escape(statusLabel[change.status]||change.status)+'</span>';
   let actions='';
   if(change.status==='proposed'||change.status==='deferred')actions='<button data-action="change:'+escape(change.id)+'">Рассмотреть</button>';
   if(row.pendingPlanIds.includes(change.id))actions='<button data-action="preview-amendment:'+escape(change.id)+'">Рассмотреть утверждённый план</button>';
   else if(row.appliedPlanIds.includes(change.id))actions='<span class="muted">План применён</span>';
   else if(change.status==='approved'||change.status==='in_progress')actions='<button data-action="work-change:'+escape(change.id)+'">＋ Работа по изменению</button>';
   const logs=decisions.map(d=>'<div class="muted">Решение: '+escape(d.text)+' · '+escape(d.at||'')+'</div>').join('');
   const linked=jobs.map(item=>'<div class="muted">Работа: '+escape(item.title)+' · '+escape(item.state)+'</div>').join('');
   return '<div class="atlas-response-plan"><strong>'+escape(change.title)+'</strong> '+status+' '+actions+logs+linked+'</div>';
  }).join('');
  const propose=row.needsProposal?'<button data-action="respond:'+escape(encodeURIComponent(row.key))+'" class="primary">Предложить изменение</button>':'';
  return '<div id="atlas-cause-'+escape(encodeURIComponent(row.key))+'" tabindex="-1" class="atlas-response-row atlas-focus-target"><div><strong>'+escape(row.title)+'</strong><p class="muted">'+escape(row.detail)+'</p></div><div>'+plans+propose+'</div></div>';
 }).join('');
 return '<section class="card atlas-response"><h2>Устранение причин и решения</h2><p class="muted">Сигнал → предлагаемое изменение → решение человека → плановая работа. Никаких автоматических утверждений и запусков исполнителей.</p>'+
  '<div class="atlas-kpis"><div><small>Сигналы</small><strong>'+state.signals+'</strong></div><div><small>Без активного плана</small><strong>'+state.unplanned+'</strong></div><div><small>Ожидают решения</small><strong>'+state.proposed+'</strong></div><div><small>Утверждено без работы</small><strong>'+state.approvedWithoutWork+'</strong></div><div><small>План ожидает применения</small><strong>'+state.pendingPlans+'</strong></div></div>'+
  (rows?'<div class="atlas-response-list">'+rows+'</div>':'<p class="muted">Активных сигналов для действий не найдено; это не подтверждение готовности.</p>')+
  (state.resolved?'<p class="muted">Исторических изменений, причины которых больше не наблюдаются: '+state.resolved+'. Они остаются в журнале изменений.</p>':'')+
  (state.rows.length>60?'<p class="muted">Показаны первые 60 сигналов.</p>':'')+'</section>';
}

export function renderPortfolioResponses(snapshot,inspectProject,escape=ESCAPE){
 const value=portfolioResponses(snapshot,inspectProject);
 const rows=value.rows.filter(r=>r.signals).slice(0,100).map(row=>'<tr><td><button class="atlas-plain-button" data-action="open:'+escape(row.projectId)+'">'+escape(row.name)+'</button></td><td>'+row.signals+'</td><td>'+row.unplanned+'</td><td>'+row.proposed+'</td><td>'+row.approvedWithoutWork+'</td></tr>').join('');
 return '<section class="card"><h2>Решения и устранение проблем</h2><p class="muted">Планы действий привязаны к установленным причинам; окончательное утверждение и выполнение остаются за человеком или уполномоченным исполнителем.</p>'+
 '<div class="atlas-kpis"><div><small>Сигналы</small><strong>'+value.signals+'</strong></div><div><small>Без плана</small><strong>'+value.unplanned+'</strong></div><div><small>Ожидают решения</small><strong>'+value.proposed+'</strong></div><div><small>Утверждены без работ</small><strong>'+value.approvedWithoutWork+'</strong></div><div><small>План ожидает применения</small><strong>'+value.pendingPlans+'</strong></div></div>'+
 (rows?'<div class="atlas-table-scroll"><table class="atlas-table"><thead><tr><th>Проект</th><th>Сигналы</th><th>Без плана</th><th>Предложено</th><th>Нет работы</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<p class="muted">Пока нет сигналов, требующих действий. Это не подтверждение готовности.</p>')+'</section>';
}
