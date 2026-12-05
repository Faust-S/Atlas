import {writeFileSync} from "node:fs";
import {desktopLoadPortfolio} from "./desktop-portfolio-120.mjs";
import {validate,serialize,editItem} from "../../src/core.mjs";
import {capturePlanBaseline,comparePlanBaseline} from "../../src/plan-baseline.mjs";
import {planChange} from "../../src/trace.mjs";
import {setPlanDependency,setPlanWork} from "../../src/plan-amendment.mjs";
import {addPlanningResource} from "../../src/resource-planning.mjs";
import {buildIwxaPortfolio,readIwxaPortfolio} from "../../desktop/src/iwxa-portfolio.mjs";
const output=process.argv[2];
if(!output?.endsWith(".iwxa"))throw Error("Expected IWXA output");
let snapshot=desktopLoadPortfolio();
snapshot.portfolioLinks=Array.from({length:119},(_,i)=>({id:"network-link-"+i,kind:"blocks",
 from:"load-project-0",to:"load-project-"+(i+1),note:"Подтверждённая плановая зависимость"}));
const dense=snapshot.projects.find(p=>p.id==="load-project-118");
for(let i=10;i<330;i++)dense.items.push({...dense.items[9],id:"load-work-118-"+i,title:"Dense Work "+String(i).padStart(4,"0")});
validate(snapshot);
// An initial assignment is part of the reference plan, not a later deviation.
snapshot=editItem(snapshot,"load-project-119","load-work-119-2",{assignee:"Проверочная бригада Б"});
snapshot=capturePlanBaseline(snapshot,"load-project-119",{name:"Контрольные сроки",recordedAt:"2026-11-30T12:00:00.000Z"}).state;
snapshot=editItem(snapshot,"load-project-119","load-work-119-0",{actualStartDate:"2026-11-08"});
snapshot=editItem(snapshot,"load-project-119","load-work-119-1",{actualFinishDate:"2026-11-12"});
// The saved plan has two disjoint resource bookings. Both become
// simultaneous only in the explicit residual scenario on the assessment day.
const crane=addPlanningResource(snapshot,{label:"Проверочный кран",capacityPct:100});
const spare=addPlanningResource(crane.state,{label:"Резервный кран",capacityPct:100});
snapshot=editItem(spare.state,"load-project-118","load-work-118-328",{resourceId:crane.id,allocationPct:100});
snapshot=editItem(snapshot,"load-project-118","load-work-118-329",{resourceId:crane.id,allocationPct:100,notBeforeDate:"2026-11-08",assignee:"Проверочная бригада А"});
const recovery=planChange(snapshot,"load-project-118",{title:"Независимая проверка последовательности"});
snapshot=setPlanDependency(recovery.state,"load-project-118",recovery.id,{from:"load-work-118-0",to:"load-work-118-1",present:false}).state;
const assignment=planChange(snapshot,"load-project-118",{title:"Смена планового ресурса"});
snapshot=setPlanWork(assignment.state,"load-project-118",assignment.id,{itemId:"load-work-118-329",estimateDays:1,resourceId:spare.id}).state;
const comparison=comparePlanBaseline(snapshot,"load-project-119");
const changed=comparison.rows.filter(row=>row.changed).map(row=>row.id).sort();
if(JSON.stringify(changed)!==JSON.stringify(["load-work-119-0","load-work-119-1"]))
 throw Error("Network plan/fact witness must contain exactly the two recorded factual deviations: "+JSON.stringify(changed));
console.log("ATLAS_UNIFIED_NETWORK_BASELINE_WITNESS_PASS changed="+changed.length);
const bytes=await buildIwxaPortfolio(snapshot,{now:"2026-11-30T12:00:00.000Z"});
if(serialize((await readIwxaPortfolio(bytes)).snapshot)!==serialize(snapshot))throw Error("Network archive mismatch");
writeFileSync(output,bytes);
console.log("ATLAS_UNIFIED_NETWORK_IWXA_PASS projects=120 links=119");
