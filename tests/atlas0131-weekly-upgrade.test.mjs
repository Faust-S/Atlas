import test from "node:test";
import assert from "node:assert/strict";
import {atlas0131WeeklyUpgradePortfolio} from "./fixtures/atlas0131-weekly-upgrade.mjs";
import {serialize,deserialize,validate} from "../src/core.mjs";
test("Upgrade fixtures preserve the exact original two-project portfolio and append a real weekly review, successor, ordinary approved Change and Work",()=>{
 for(const today of ["2026-12-06","2026-12-07","2027-01-04"]){
  const f=atlas0131WeeklyUpgradePortfolio(today),old=f.old,newer=f.newer;
  assert.equal(old.projects.length,2);assert.deepEqual(old.projects.map(p=>p.id),newer.projects.map(p=>p.id));
  assert.deepEqual(old.projects[0],newer.projects[0]);assert.deepEqual(old.portfolioLinks,newer.portfolioLinks);
  assert.deepEqual(old.resources,newer.resources);
  const a=old.projects.find(p=>p.id===f.projectId),b=newer.projects.find(p=>p.id===f.projectId);
  assert.equal(a.weeklyCommitments,undefined);assert.deepEqual(a.planBaselines,b.planBaselines);
  assert.deepEqual(a.items,b.items.slice(0,-1));assert.equal(b.weeklyCommitments.length,2);
  assert.deepEqual(b.weeklyCommitments,[f.original,f.successor]);
  assert.equal(f.review.followupCommitmentId,f.successor.id);assert.equal(f.review.commitmentId,f.original.id);
  assert.equal(f.review.observedStatus,"overdue");
  const c=b.changes.find(c=>c.id===f.changeId);
  assert.equal(c.weeklyReviewId,f.review.id);assert.equal(c.causeKey,undefined);assert.equal(c.status,"approved");
  assert.equal(b.items.find(w=>w.id===f.workId).changeId,f.changeId);
  assert.equal(b.items.find(w=>w.id===f.workId).assignee,"Supply team");
  assert.ok(validate(newer));assert.deepEqual(deserialize(serialize(newer)),newer);
 }
});
