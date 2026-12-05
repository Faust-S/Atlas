import test from 'node:test';
import assert from 'node:assert/strict';
import {deadlineRecoveryOverview,revealRecoveryAnchor} from '../desktop/src/recovery-overview.mjs';
const option=(id,finish,slip,other={})=>({id,title:id,valid:true,effect:{afterFinish:finish,remainingSlip:slip,
 projectConflictWorksBefore:2,projectConflictWorks:1,resourceAssessment:'CONFLICTS',tradeoff:false,...other}});
const view=(options,finish='2026-12-20',slip=3)=>deadlineRecoveryOverview({context:{finish,slipDays:slip},options});
test('baseline, earlier, later and combined use the same calendar axis without ranking',()=>{
 const actual=view([option('work-1','2026-12-24',7),option('edge-1','2026-12-16',0),option('combined','2026-12-18',1)]);
 assert.deepEqual([actual.first,actual.last],['2026-12-16','2026-12-24']);
 assert.deepEqual(actual.rows.map(r=>r.marker),[50,100,0,25]);
 assert.deepEqual(actual.rows.map(r=>r.id),[null,'work-1','edge-1','combined']);
 assert.equal(actual.rows.at(-1).label,'Совместный');
});
test('unknown metrics and invalid alternatives never turn into zero or a finish marker',()=>{
 const actual=view([{id:'edge-1',title:'edge',valid:false,reason:'cycle',effect:{afterFinish:'2026-12-01',remainingSlip:0}},
  option('work-1','2026-02-30',null,{projectConflictWorksBefore:null,projectConflictWorks:undefined,resourceAssessment:'INCOMPLETE'})],null,null);
 assert.equal(actual.first,null);assert.equal(actual.last,null);
 assert.ok(actual.rows.every(r=>r.marker===null&&r.finish===null&&r.slip===null));
 assert.equal(actual.rows[1].reason,'cycle');assert.equal(actual.rows[1].valid,false);
 assert.equal(actual.rows[2].conflictAfter,null);assert.equal(actual.rows[2].assessment,'INCOMPLETE');
});
test('zero delay is retained separately from conflicts, incomplete coverage and trade-offs',()=>{
 const actual=view([option('work-1','2026-12-20',0,{projectConflictWorks:0,resourceAssessment:'INCOMPLETE',tradeoff:true})]);
 assert.deepEqual(actual.rows.map(r=>r.marker),[50,50]);
 assert.deepEqual([actual.rows[1].slip,actual.rows[1].conflictBefore,actual.rows[1].conflictAfter],[0,2,0]);
 assert.equal(actual.rows[1].assessment,'INCOMPLETE');assert.equal(actual.rows[1].tradeoff,true);
 assert.equal(actual.rows[0].conflictAfter,null);
});
test('all seven alternatives keep their identities and the source stays untouched',()=>{
 const options=Array.from({length:7},(_,i)=>option(i===6?'combined':'work-'+i,'2026-12-20',i));
 const source={context:{finish:'2026-12-20',slipDays:3},options};const before=JSON.stringify(source);
 const actual=deadlineRecoveryOverview(source);assert.equal(actual.rows.length,8);
 assert.deepEqual(actual.rows.slice(1).map(r=>r.id),options.map(o=>o.id));
 assert.equal(JSON.stringify(source),before);assert.ok(actual.rows.every(r=>r.marker===50));
});
test('negative and nonnumeric values remain unknown, not fabricated estimates',()=>{
 const row=view([option('work-1','2026-12-20',-2,{projectConflictWorksBefore:'2',projectConflictWorks:NaN})]).rows[1];
 assert.equal(row.slip,null);assert.equal(row.conflictBefore,null);assert.equal(row.conflictAfter,null);
});

test('Recovery navigation aligns the anchor at the workspace start and prevents separate focus scrolling',()=>{
 const calls=[];
 const target={focus:options=>calls.push(['focus',options]),scrollIntoView:options=>calls.push(['scroll',options])};
 assert.equal(revealRecoveryAnchor(null),false);assert.equal(revealRecoveryAnchor(undefined),false);
 assert.deepEqual(calls,[]);assert.equal(revealRecoveryAnchor(target),true);
 assert.deepEqual(calls,[['focus',{preventScroll:true}],['scroll',{block:'start',inline:'nearest',behavior:'auto'}]]);
});
