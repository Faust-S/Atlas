// Presentation only: preserve the original recovery results and their order.
const knownCount=value=>Number.isSafeInteger(value)&&value>=0?value:null;
function knownDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
 const ms=Date.parse(value+'T00:00:00Z');
 return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value?value:null;
}
export function deadlineRecoveryOverview(comparison){
 const context=comparison.context,options=comparison.options;
 const rows=[{id:null,label:'Текущий',title:'Текущий план',valid:true,
  finish:knownDate(context.finish),slip:knownCount(context.slipDays),conflictBefore:null,conflictAfter:null,
  assessment:null,tradeoff:false,reason:null},...options.map((option,index)=>{
   const valid=option.valid===true,effect=valid?option.effect:null;
   return {id:option.id,label:option.id==='combined'?'Совместный':String(index+1),title:option.title,valid,
    finish:knownDate(effect?.afterFinish),slip:knownCount(effect?.remainingSlip),
    conflictBefore:knownCount(effect?.projectConflictWorksBefore),conflictAfter:knownCount(effect?.projectConflictWorks),
    assessment:['CONFLICTS','INCOMPLETE','NO_KNOWN_CONFLICTS'].includes(effect?.resourceAssessment)?effect.resourceAssessment:null,
    tradeoff:effect?.tradeoff===true,reason:valid?null:option.reason??null};
  })];
 // The calendar axis is shared; no ordering or scoring of alternatives.
 const dates=rows.filter(row=>row.valid&&row.finish).map(row=>row.finish).sort();
 const first=dates[0]??null,last=dates.at(-1)??null;
 const begin=first?Date.parse(first+'T00:00:00Z'):null,end=last?Date.parse(last+'T00:00:00Z'):null;
 return {first,last,rows:rows.map(row=>({...row,marker:row.valid&&row.finish&&begin!==null&&end!==null?
  (begin===end?50:(Date.parse(row.finish+'T00:00:00Z')-begin)/(end-begin)*100):null}))};
}

// Navigation only. Align the start of the comparison below the existing
// workspace scroll padding, rather than revealing just a status at its foot.
export function revealRecoveryAnchor(node){
 if(!node)return false;
 node.focus({preventScroll:true});
 node.scrollIntoView({block:"start",inline:"nearest",behavior:"auto"});
 return true;
}
