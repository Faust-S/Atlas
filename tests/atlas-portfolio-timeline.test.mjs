import test from "node:test";
import assert from "node:assert/strict";
import {portfolioTimelineModel,portfolioTimelinePage,shiftPortfolioTimelineDate} from "../desktop/src/portfolio-timeline.mjs";
import {portfolioSchedule} from "../src/portfolio-schedule.mjs";
import {desktopLoadPortfolio} from "./fixtures/desktop-portfolio-120.mjs";

function fixture(){
 const snapshot=desktopLoadPortfolio();
 snapshot.portfolioLinks=Array.from({length:119},(_,i)=>({id:"map-"+i,kind:"blocks",from:"load-project-0",to:"load-project-"+(i+1),note:"Dependency"}));
 snapshot.projects[1].dueDate="2026-11-05";
 snapshot.projects[2].status="paused";
 return snapshot;
}
test("Common exact date scale is independent of pagination and reflects the original 120-project CPM",()=>{
 const snapshot=fixture(),raw=JSON.stringify(snapshot),schedule=portfolioSchedule(snapshot);
 const model=portfolioTimelineModel(schedule,{sort:"name"}),first=portfolioTimelinePage(model),last=portfolioTimelinePage(model,{offset:112});
 assert.equal(first.total,120);assert.equal(first.matching,120);assert.equal(first.rows.length,8);assert.equal(last.rows.length,8);
 assert.equal(first.from,last.from);assert.equal(first.until,last.until);
 const rows=[];
 for(let offset=0;offset<120;offset+=8)rows.push(...portfolioTimelinePage(model,{offset}).rows);
 assert.equal(new Set(rows.map(r=>r.source.id)).size,120);
 const entry=rows.find(r=>r.source.id==="load-project-119");
 assert.deepEqual([entry.plan.start,entry.plan.finish,entry.forecast.start,entry.forecast.finish],["2026-11-03","2026-11-06","2026-11-07","2026-11-10"]);
 assert.equal(entry.source,schedule.byId.get(entry.source.id));
 assert.equal(JSON.stringify(snapshot),raw);
});
test("Risk, missing forecast and shift filters retain distinct canonical meanings",()=>{
 const schedule=portfolioSchedule(fixture());
 const risk=portfolioTimelineModel(schedule,{filter:"risk"}),unknown=portfolioTimelineModel(schedule,{filter:"unknown"}),shifted=portfolioTimelineModel(schedule,{filter:"shifted"});
 assert.deepEqual(risk.rows.map(r=>r.source.id),["load-project-1"]);
 assert.deepEqual(unknown.rows.map(r=>r.source.id),["load-project-2"]);
 assert.equal(portfolioTimelinePage(unknown).rows[0].forecast.kind,"unknown");
 assert.equal(portfolioTimelinePage(unknown).rows[0].plan.kind,"interval");
 assert.equal(shifted.rows.length,118);
 assert.equal(portfolioTimelineModel(schedule,{query:"Project 119"}).rows.length,1);
});
test("Exact viewport clipping, unknown dates, milestones and deadline markers do not manufacture a duration",()=>{
 const row=(id,declaredStart,plannedFinish,projectedStart,projectedFinish,deadline)=>({id,name:id,declaredStart,plannedFinish,projectedStart,projectedFinish,deadline});
 const schedule={rows:[row("a","2026-11-01","2026-11-12","2026-11-10","2026-11-20","2026-11-15"),
 row("b","2026-11-01","2026-11-10","2026-11-15","2026-11-15","2026-11-30"),
 row("c",null,null,null,null,null),row("d","2026-11-20","2026-11-25","2026-11-20","2026-11-25",null)]};
 const view=portfolioTimelinePage(portfolioTimelineModel(schedule,{sort:"name"}),{startDate:"2026-11-10",days:5});
 assert.equal(view.rows[0].plan.left,0);assert.equal(view.rows[0].plan.width,40);assert.equal(view.rows[0].plan.clippedStart,true);
 assert.equal(view.rows[0].forecast.width,100);assert.equal(view.rows[0].forecast.clippedFinish,true);
 assert.equal(view.rows[0].deadline.left,100);
 assert.equal(view.rows[1].plan.kind,"before");assert.equal(view.rows[1].forecast.kind,"milestone");assert.equal(view.rows[1].forecast.width,0);
 assert.equal(view.rows[1].deadline.kind,"after");assert.equal(view.rows[2].forecast.left,null);assert.equal(view.rows[3].forecast.kind,"after");
 assert.equal(shiftPortfolioTimelineDate("9999-12-31",30,30),"9999-12-01");
 assert.throws(()=>shiftPortfolioTimelineDate("2026-02-30",0,30));
 assert.throws(()=>portfolioTimelinePage(portfolioTimelineModel(schedule),{limit:13}));
});


test("An entirely undated set stays undated when a fixed period is selected",()=>{
 const model=portfolioTimelineModel({rows:[{id:"undated",name:"Undated",declaredStart:null,plannedFinish:null,projectedStart:null,projectedFinish:null,deadline:null}]});
 const view=portfolioTimelinePage(model,{days:30});
 assert.equal(view.from,null);assert.equal(view.until,null);
 assert.equal(view.rows[0].plan.kind,"unknown");assert.equal(view.rows[0].forecast.kind,"unknown");
 assert.equal(view.rows[0].deadline.kind,"unknown");
});

test("amendment panel layout does not style chart forecast bars or legend markers",async()=>{
 const {readFileSync}=await import("node:fs");
 const css=readFileSync(new URL("../desktop/src/style.css",import.meta.url),"utf8");
 const app=readFileSync(new URL("../desktop/src/main.tsx",import.meta.url),"utf8");
 assert.doesNotMatch(css,/^\.forecast(?:\s|\{)/m);
 assert.match(css,/^\.atlas-amendment-forecast\{[^}]*padding:/m);
 assert.match(app,/className="atlas-amendment-forecast"/);
 assert.match(css,/\.atlas-portfolio-timeline-bar\.forecast\{background:/);
});
