import test from "node:test";
import assert from "node:assert/strict";
import {empty,createProject,validate,serialize,deserialize} from "../src/core.mjs";
import {editorSpec,applyEditor} from "../src/editor.mjs";
import {addPortfolioLink,removePortfolioLink,portfolioNetwork,portfolioNetworkContext,renderPortfolioNetwork,renderProjectRelations} from "../src/portfolio.mjs";

const values = record => ({get: key => record[key] ?? ""});
const fixture = () => {
 const a=createProject(empty(),{name:"Foundation",type:"engineering"});
 const b=createProject(a.state,{name:"Interface",type:"engineering"});
 const c=createProject(b.state,{name:"Launch",type:"business"});
 return {a:a.id,b:b.id,c:c.id,state:c.state};
};

test("project-to-project dependencies retain one snapshot and reject cycles",()=>{
 const f=fixture(),before=f.state;
 const one=addPortfolioLink(before,{from:f.a,to:f.b,note:"API stable"});
 const two=addPortfolioLink(one,{from:f.b,to:f.c});
 assert.equal(before.portfolioLinks,undefined);
 assert.equal(two.revision,before.revision+2);
 assert.equal(portfolioNetwork(two).pending,2);
 assert.equal(portfolioNetwork(two).affected,2);
 assert.throws(()=>addPortfolioLink(two,{from:f.c,to:f.a}),/cycle/);
 assert.throws(()=>addPortfolioLink(two,{from:f.a,to:f.b}),/Duplicate/);
 assert.throws(()=>addPortfolioLink(two,{from:f.a,to:f.a}),/Invalid portfolio/);
 assert.throws(()=>addPortfolioLink(two,{from:f.a,to:"missing"}),/Invalid portfolio/);
 assert.deepEqual(deserialize(serialize(two)),two);
 const removed=removePortfolioLink(two,one.portfolioLinks[0].id);
 assert.equal(removed.portfolioLinks.length,1);
 assert.equal(two.portfolioLinks.length,2);
});

test("portfolio editor uses project names, links exact IDs, and survives export/import",()=>{
 const f=fixture();
 const spec=editorSpec(null,"portfolio-link",f.state);
 assert.equal(spec.fields[0].options[0].label,"Foundation");
 assert.equal(spec.fields[1].value,f.b);
 const {state}=applyEditor(f.state,null,"portfolio-link",values({from:f.a,to:f.b,note:"Validated API"}));
 assert.equal(state.portfolioLinks.length,1);
 assert.equal(state.portfolioLinks[0].note,"Validated API");
 assert.equal(deserialize(serialize(state)).portfolioLinks[0].from,f.a);
 assert.match(renderProjectRelations(state,f.b),/Foundation/);
 assert.match(renderPortfolioNetwork(state),/Зависимости между проектами/);
});

test("old portfolios remain valid while invalid imported links are rejected",()=>{
 const f=fixture();
 assert.equal(validate(f.state),true);
 for(const link of [
  {id:"x",kind:"blocks",from:f.a,to:"missing"},
  {id:"x",kind:"blocks",from:f.a,to:f.a}
 ]){
  assert.throws(()=>deserialize(JSON.stringify({...f.state,portfolioLinks:[link]})),/Invalid portfolio/);
 }
 const linked=addPortfolioLink(f.state,{from:f.a,to:f.b});
 const malicious=structuredClone(linked);
 malicious.projects[0].name="<script>alert(1)</script>";
 const html=renderPortfolioNetwork(malicious);
 assert.match(html,/&lt;script&gt;/);
 assert.doesNotMatch(html,/<script>/);
 assert.doesNotMatch(html,/Релиз подтверждён/);
});


test("Large portfolio map presents an exact bounded neighborhood, with every omitted direct link counted",()=>{
 const projects=Array.from({length:120},(_,i)=>({id:"p"+i,name:"Project "+i,status:"active"}));
 const portfolioLinks=Array.from({length:119},(_,i)=>({id:"e"+i,kind:"blocks",from:"p0",to:"p"+(i+1)}));
 const snapshot={projects,portfolioLinks},raw=JSON.stringify(snapshot);
 const network=portfolioNetwork(snapshot),view=portfolioNetworkContext(network,{focusId:"p0"});
 assert.equal(view.totalProjects,120);assert.equal(view.nodes.length,48);
 assert.equal(view.links.length,47);assert.equal(view.boundaryLinks,72);
 assert.equal(view.omittedInContext,72);assert.equal(view.focusLinks.length,119);
 assert.equal(view.focusLinks.filter(l=>!l.visible).length,72);
 const centre=view.nodes.find(n=>n.focused);assert.equal(centre.id,"p0");assert.equal(centre.outgoing,72);
 assert.ok(view.links.every(l=>portfolioLinks.some(e=>e.id===l.id)));
 assert.equal(JSON.stringify(snapshot),raw);
 const hidden=portfolioNetworkContext(network,{focusId:"p119",radius:1});
 assert.deepEqual(new Set(hidden.nodes.map(n=>n.id)),new Set(["p0","p119"]));
 assert.equal(hidden.boundaryLinks,118);assert.equal(hidden.outsideContext,118);
 assert.equal(hidden.focusLinks[0].projectId,"p0");
 assert.throws(()=>portfolioNetworkContext(network,{focusId:"missing"}),/Unknown focus/);
});
test("Deep chain retains original edges and compact topological columns, not transitive shortcuts",()=>{
 const projects=Array.from({length:120},(_,i)=>({id:"p"+i,name:"Project "+i,status:"active"}));
 const portfolioLinks=Array.from({length:119},(_,i)=>({id:"e"+i,kind:"blocks",from:"p"+i,to:"p"+(i+1)}));
 const view=portfolioNetworkContext(portfolioNetwork({projects,portfolioLinks}),{focusId:"p60",radius:2});
 assert.deepEqual(view.nodes.map(n=>n.id),["p58","p59","p60","p61","p62"]);
 assert.deepEqual(view.nodes.map(n=>n.x),[22,276,530,784,1038]);
 assert.equal(view.links.length,4);assert.equal(view.boundaryLinks,2);
 assert.equal(view.focusLinks.length,2);assert.equal(view.omittedInContext,0);
});
