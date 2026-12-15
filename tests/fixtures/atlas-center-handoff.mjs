import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {empty,createProject,createItem,editItem,serialize} from '../../src/core.mjs';
import {setPlanDependency} from '../../src/plan-amendment.mjs';
import {planChange} from '../../src/trace.mjs';
import {buildIwxaPortfolio,readIwxaPortfolio} from '../../desktop/src/iwxa-portfolio.mjs';

const [initial,later]=process.argv.slice(2);
assert.ok(initial?.endsWith('.iwxa')&&later?.endsWith('.iwxa')&&initial!==later);
const project=createProject(empty(),{name:'Audit handoff project',type:'engineering'});
const work=createItem(project.state,project.id,{title:'Audit mount fixture'});
const inspection=createItem(work.state,project.id,{title:'Audit inspect fixture'});
const change=planChange(inspection.state,project.id,{title:'Audit dependency amendment'});
const before=setPlanDependency(change.state,project.id,change.id,{from:work.id,to:inspection.id,present:true}).state;
const after=editItem(before,project.id,work.id,{title:'Audit mount and check fixture'});
assert.equal(after.revision,before.revision+1);
for (const [name,snapshot] of [[initial,before],[later,after]]){
 const bytes=await buildIwxaPortfolio(snapshot,{now:'2026-12-14T12:00:00.000Z'});
 assert.equal(serialize((await readIwxaPortfolio(bytes)).snapshot),serialize(snapshot));
 writeFileSync(name,bytes,{flag:'wx'});
}
console.log('ATLAS_CENTER_FIXTURE_PASS');
