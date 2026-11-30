// One short-lived worker per read-only request. Cancellation terminates the
// running search; an old callback cannot complete a newer request.
/**
 * @param {()=>Worker} createWorker
 */
export function createPlanningJobController(createWorker){
 let current=null,nextId=0;
 function cancel(){
  const job=current;current=null;
  if(job)job.worker.terminate();
 }
 function run(request,{onResult,onError}){
  cancel();
  const requestId=++nextId;
  let worker;
  try{worker=createWorker();}
  catch(e){onError(e instanceof Error?e.message:String(e));return;}
  const job={worker,requestId};current=job;
  const finish=(fn,value)=>{
   if(current!==job)return;
   current=null;worker.terminate();fn(value);
  };
  worker.onmessage=event=>{
   const response=event.data;
   if(response?.type!=="ATLAS_PLANNING_RESULT"||response.requestId!==requestId||
      typeof response.ok!=="boolean"){
    finish(onError,"Получен некорректный ответ расчётного потока");return;
   }
   if(response.ok)finish(onResult,response.value);
   else finish(onError,typeof response.error==="string"?response.error:"Расчёт недоступен");
  };
  worker.onerror=event=>{
   event.preventDefault?.();
   finish(onError,event.message||"Не удалось выполнить фоновый расчёт");
  };
  worker.onmessageerror=()=>finish(onError,"Не удалось прочитать результат расчёта");
  try{worker.postMessage({...request,requestId});}
  catch(e){finish(onError,e instanceof Error?e.message:String(e));}
 }
 return {run,cancel,isRunning:()=>current!==null};
}
