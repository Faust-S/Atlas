import test from "node:test";
import assert from "node:assert/strict";
import {filterPlanFactRows,planFactTimeline,executionTimeline} from "../desktop/src/scenario-timeline.mjs";
const row=(id,overrides={})=>({id,title:"Work "+id,referenceStart:"2026-11-03",referenceFinish:"2026-11-06",
 forecastStart:"2026-11-07",forecastFinish:"2026-11-10",actualStart:null,actualFinish:null,shiftDays:4,actualShiftDays:null,
 changed:true,added:false,removed:false,reasons:[],...overrides});
test("Recorded endpoints do not imply dates or completion, and control/forecast remain distinct",()=>{
 const rows=[row("a",{actualStart:"2026-11-08"}),row("b",{actualFinish:"2026-11-11",actualShiftDays:5}),
 row("c",{actualStart:"2026-11-07",actualFinish:"2026-11-09",actualShiftDays:3}),
 row("d",{added:true,referenceStart:null,referenceFinish:null,shiftDays:null}),
 row("e",{removed:true,forecastStart:null,forecastFinish:null,shiftDays:null}),row("f",{forecastStart:null,forecastFinish:null,shiftDays:null})];
 const raw=JSON.stringify(rows),v=planFactTimeline(rows);
 assert.equal(v.from,"2026-11-03");assert.equal(v.until,"2026-11-11");
 assert.equal(v.rows[0].actual.kind,"start-only");assert.equal(v.rows[0].actual.finishDate,null);assert.equal(v.rows[0].actual.width,null);
 assert.equal(v.rows[1].actual.kind,"finish-only");assert.equal(v.rows[1].actual.startDate,null);assert.equal(v.rows[1].actual.width,null);
 assert.equal(v.rows[2].actual.kind,"interval");assert.equal(v.rows[2].actual.width,25);
 assert.equal(v.rows[3].reference.kind,"absent");assert.equal(v.rows[4].forecast.kind,"absent");
 assert.equal(v.rows[4].actual.kind,"absent");assert.equal(v.rows[5].forecast.kind,"unknown");
 assert.equal(v.rows[5].actual.kind,"unknown");
 assert.deepEqual(filterPlanFactRows(rows,{filter:"partial"}).map(r=>r.id),["a","b"]);
 assert.deepEqual(filterPlanFactRows(rows,{filter:"actual-late"}).map(r=>r.id),["b","c"]);
 assert.deepEqual(filterPlanFactRows(rows,{filter:"structural"}).map(r=>r.id),["d","e"]);
 assert.equal(JSON.stringify(rows),raw);
});
test("Common axis and exact identity are maintained over every page of 5000 Work",()=>{
 const rows=Array.from({length:5000},(_,i)=>row("w"+i,i===4999?{actualFinish:"2027-01-01"}:{}));
 const first=planFactTimeline(rows),last=planFactTimeline(rows,{offset:4998});
 assert.equal(first.until,"2027-01-01");assert.equal(last.until,first.until);assert.equal(last.from,first.from);
 assert.equal(first.rows.length,6);assert.equal(last.rows.length,2);
 assert.equal(last.rows.at(-1).row.id,"w4999");assert.equal(last.rows.at(-1).actual.left,100);
 assert.equal(filterPlanFactRows(rows,{query:"w4999",filter:"all"}).length,1);
 assert.throws(()=>planFactTimeline(rows,{limit:13}));
});

test("Residual timeline uses exact plan, fact and remaining dates on one stable assessment scale",()=>{
 const rows=[
  {id:"a",completed:true,currentPlanStart:"2026-11-23",currentPlanFinish:"2026-11-25",actualStart:null,actualFinish:"2026-11-24",projectedStart:null,projectedFinish:null},
  {id:"b",completed:false,currentPlanStart:"2026-11-25",currentPlanFinish:"2026-12-01",actualStart:"2026-11-25",actualFinish:null,projectedStart:"2026-11-27",projectedFinish:"2026-12-01"},
  {id:"c",completed:false,currentPlanStart:"2026-12-01",currentPlanFinish:"2026-12-02",actualStart:null,actualFinish:null,projectedStart:"2026-12-02",projectedFinish:"2026-12-02"}
 ];
 const original=JSON.stringify(rows),asOf="2026-11-27",first=executionTimeline(rows,{asOf,limit:2}),second=executionTimeline(rows,{asOf,offset:2,limit:2});
 assert.equal(first.from,"2026-11-23");assert.equal(first.until,"2026-12-02");
 assert.equal(first.anchorLeft,4/9*100);assert.equal(second.anchorLeft,first.anchorLeft);
 assert.equal(second.from,first.from);assert.equal(second.until,first.until);
 assert.equal(first.rows[0].actual.kind,"finish-only");assert.equal(first.rows[0].forecast.kind,"unknown");
 assert.equal(first.rows[1].actual.kind,"start-only");assert.equal(first.rows[1].forecast.left,first.anchorLeft);
 assert.equal(first.rows[1].reference.startDate,"2026-11-25");
 assert.equal(second.rows[0].forecast.kind,"milestone");assert.equal(second.rows[0].forecast.left,100);
 assert.equal(JSON.stringify(rows),original);
 const future=executionTimeline([rows[2]],{asOf});assert.equal(future.from,asOf);assert.equal(future.anchorLeft,0);
 const history=executionTimeline([rows[0]],{asOf});assert.equal(history.until,asOf);assert.equal(history.anchorLeft,100);
 assert.throws(()=>executionTimeline(rows,{asOf:"2026-02-30"}));
});
test("Residual timeline stays bounded and reaches the final Work of a 5000-row projection",()=>{
 const rows=Array.from({length:5000},(_,i)=>({id:"w"+i,currentPlanStart:"2026-11-23",currentPlanFinish:"2026-11-24",
  actualStart:null,actualFinish:null,projectedStart:"2026-11-27",projectedFinish:i===4999?"2027-01-01":"2026-11-28"}));
 const asOf="2026-11-27",first=executionTimeline(rows,{asOf}),last=executionTimeline(rows,{asOf,offset:4992});
 assert.equal(first.rows.length,8);assert.equal(last.rows.length,8);assert.equal(last.rows.at(-1).row.id,"w4999");
 assert.equal(last.until,"2027-01-01");assert.equal(first.until,last.until);assert.equal(first.anchorLeft,last.anchorLeft);
 assert.ok(Math.abs(last.rows.at(-1).forecast.left+last.rows.at(-1).forecast.width-100)<1e-9);
});
