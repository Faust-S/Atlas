// Read-only background calculation. No native IPC, persistence, permissions,
// network, task execution or independent planner belongs in the worker.
import {compareResourceConflictResolution} from "../../src/resource-conflict-resolution.mjs";
import {forecastProjectExecution} from "../../src/execution-forecast.mjs";
import {compareExecutionRecovery} from "../../src/execution-recovery.mjs";
export const PLANNING_RESULT="ATLAS_PLANNING_RESULT";
export function calculatePlanningRequest(request){
 const requestId=request?.requestId;
 try{
  if(!Number.isSafeInteger(requestId)||requestId<1||!["resource-conflict","project-execution","execution-recovery"].includes(request.kind))
   throw Error("Неизвестный запрос планирования");
  const value=request.kind==="project-execution"?forecastProjectExecution(request.snapshot,request.projectId,request.options):
   request.kind==="execution-recovery"?compareExecutionRecovery(request.snapshot,request.projectId,request.options,request.changeIds,{includeCombined:request.includeCombined??false}):
   compareResourceConflictResolution(request.snapshot,request.resourceId,request.selection);
  return {type:PLANNING_RESULT,requestId,ok:true,value};
 }catch(e){
  return {type:PLANNING_RESULT,requestId,ok:false,error:e instanceof Error?e.message:String(e)};
 }
}
