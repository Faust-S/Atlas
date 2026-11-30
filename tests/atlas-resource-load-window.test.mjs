import test from "node:test";
import assert from "node:assert/strict";
import {resourceLoadWindow,resourceLoadDayWorks,resourceConflictPeriods,portfolioResources} from "../src/portfolio-resources.mjs";
import {fixture} from "./fixtures/atlas12-resource-conflict-resolution.mjs";
import {serialize} from "../src/core.mjs";

test("Heatmap uses the exact qualified resource conflict dates and opens scoped Work identities",()=>{
 const f=fixture(),raw=serialize(f.snapshot),group=portfolioResources(f.snapshot).byId.get(f.resourceId);
 const window=resourceLoadWindow(group,{startDate:"2026-11-23",days:7}),period=resourceConflictPeriods(group).period;
 assert.equal(window.cells.length,7);
 assert.equal(window.cells[0].date,period.startDate);
 assert.equal(window.cells[0].loadPct,period.loadPct);
 assert.equal(window.cells[0].kind,"overload");
 assert.equal(window.cells[0].workCount,2);
 assert.equal(window.cells[1].loadPct,120);
 assert.notEqual(window.cells[2].kind,"overload");
 assert.deepEqual(new Set(resourceLoadDayWorks(group,"2026-11-23").map(w=>w.workId)),new Set([f.a,f.b]));
 assert.equal(serialize(f.snapshot),raw);
});
const d=Date.parse("2026-11-23")/86400000;
const w=(projectId,id,startDay,activeRanges,allocationPct)=>({projectId,projectName:projectId,id,title:id,startDay,activeRanges,allocationPct});
test("Date projection respects half-open intervals, gaps, unknown work, and availability precedence",()=>{
 const group={id:"r",label:"Unit",capacityPct:100,availableFrom:"2026-11-24",availableUntil:"2026-11-26",
  work:[w("P1","same",d,[[d,d+1],[d+4,d+5]],60),w("P2","same",d,[[d,d+5]],60),w("P3","extra",d+1,[[d+1,d+3]],40),w("P4","unknown",null,[],100)]};
 const raw=JSON.stringify(group),v=resourceLoadWindow(group,{startDate:"2026-11-23",days:7});
 assert.deepEqual(v.cells.map(c=>c.loadPct),[120,100,100,60,120,0,0]);
 assert.deepEqual(v.cells.map(c=>c.kind),["unavailable","full","full","load","unavailable","outside","outside"]);
 assert.equal(v.undatedWork,1);
 assert.deepEqual(resourceLoadDayWorks(group,"2026-11-23").map(x=>[x.projectId,x.workId]),[["P1","same"],["P2","same"]]);
 assert.deepEqual(resourceLoadDayWorks(group,"2026-11-26").map(x=>x.projectId),["P2"]);
 assert.equal(resourceLoadDayWorks(group,"2026-11-28").length,0);
 assert.equal(JSON.stringify(group),raw);
 assert.throws(()=>resourceLoadWindow(group,{startDate:"2026-02-30",days:7}));
 assert.throws(()=>resourceLoadWindow(group,{startDate:"9999-12-31",days:2}));
 assert.throws(()=>resourceLoadWindow(group,{startDate:"2026-11-23",days:32}));
});
