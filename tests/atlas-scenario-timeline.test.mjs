import test from "node:test";
import assert from "node:assert/strict";
import {scenarioTimeline} from "../desktop/src/scenario-timeline.mjs";
const work=(workId,before,after)=>({projectId:"p",projectName:"Project",workId,title:workId,before,after});
test("Current and candidate dates use one scale and retain exact milestone identity",()=>{
 const rows=[work("w1",{start:"2026-11-23",finish:"2026-11-25"},{start:"2026-11-25",finish:"2026-11-27"}),
  work("w2",null,{start:"2026-11-27",finish:"2026-11-27",critical:true})];
 const raw=JSON.stringify(rows),v=scenarioTimeline(rows);
 assert.equal(v.from,"2026-11-23");assert.equal(v.until,"2026-11-27");
 assert.deepEqual([v.rows[0].before.left,v.rows[0].before.width,v.rows[0].after.left,v.rows[0].after.width],[0,50,50,50]);
 assert.equal(v.rows[1].before.kind,"absent");assert.equal(v.rows[1].after.kind,"milestone");
 assert.equal(v.rows[1].after.left,100);assert.equal(v.rows[1].after.width,0);assert.equal(v.rows[1].afterCritical,true);
 assert.equal(JSON.stringify(rows),raw);
});
test("Unknown dates never create a bar; bounded pages retain all exact records",()=>{
 const rows=Array.from({length:13},(_,i)=>work("w"+i,{start:null,finish:null},{start:"2026-02-30",finish:"2026-03-04"}));
 const a=scenarioTimeline(rows),b=scenarioTimeline(rows,{offset:6}),c=scenarioTimeline(rows,{offset:12});
 assert.equal(a.total,13);assert.equal(a.rows.length,6);assert.equal(b.rows.length,6);assert.equal(c.rows.length,1);
 assert.deepEqual([...a.rows,...b.rows,...c.rows].map(r=>r.workId),rows.map(r=>r.workId));
 assert.equal(a.from,null);assert.ok(a.rows.every(r=>r.after.kind==="unknown"&&r.after.left===null));
 assert.throws(()=>scenarioTimeline(rows,{limit:13}));
});
