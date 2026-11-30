import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const source=path=>readFileSync(new URL(path,import.meta.url),"utf8");

test("Atlas 0.11 dashboard opens the real matching portfolio section, not the portfolio top",()=>{
 const ui=source("../desktop/src/main.tsx");
 const home=source("../desktop/src/AtlasDashboard.tsx");
 const coordinated=source("../desktop/src/PortfolioPlanSets.tsx");
 assert.match(ui,/const goPortfolioSection=\(section:"resources"\|"ecosystem"\|"review"\|"plan-sets"\|"network"\|"schedule"\)=>\{/);
 assert.match(ui,/if\(!requireClosedForm\(\)\)return;\s*if\(section==="plan-sets"\)setPortfolioPlanSelection\(old=>\(\{\.\.\.old,expanded:true\}\)\);\s*selectProject\(null\);setHomeOpen\(false\);setSettingsOpen\(false\);setPortfolioJump\(section\)/);
 assert.match(ui,/const section=rootRef\.current\?\.querySelector<HTMLElement>\("#atlas-portfolio-"\+portfolioJump\)/);
 assert.match(ui,/const destination=portfolioJump==="resources"\?section\.querySelector<HTMLElement>\("\[data-atlas-conflict-panel\]"\)\?\?section:section/);
 assert.match(ui,/destination\.scrollIntoView\(\{block:"start",behavior:"auto"\}\)/);
 assert.match(ui,/destination\.focus\(\{preventScroll:true\}\)/);
 assert.match(ui,/<section id="atlas-portfolio-resources" tabIndex=\{-1\}/);
 assert.match(ui,/<section id="atlas-portfolio-ecosystem" tabIndex=\{-1\}/);
 assert.match(ui,/<section id="atlas-portfolio-review" tabIndex=\{-1\}/);
 assert.match(coordinated,/<section id="atlas-portfolio-plan-sets" tabIndex=\{-1\}/);
 assert.match(ui,/onPlanSets=\{\(\)=>goPortfolioSection\("plan-sets"\)\}/);
 assert.match(home,/<button className="atlas-dash-secondary" onClick=\{onPlanSets\}>Сравнить планы<\/button>/);
 assert.match(ui,/onResources=\{goResources\}/);
 assert.match(ui,/onEcosystem=\{\(\)=>goPortfolioSection\("ecosystem"\)\}/);
 assert.match(ui,/onReview=\{\(\)=>reviewRows\.length\?openProjectTab\(reviewRows\[0\]\.projectId,"changes"\):goPortfolioSection\("review"\)\}/);
 assert.match(ui,/if\(project\)goProjectTab\("resources"\);else goPortfolioSection\("resources"\)/);
 assert.match(home,/<button className="atlas-dash-secondary" onClick=\{onResources\}>Все ресурсы<\/button>/);
 assert.match(home,/<button onClick=\{onResources\}>Настроить ресурсы<\/button>/);
 assert.match(home,/<button className="atlas-dash-secondary" onClick=\{onEcosystem\}>Карта портфеля<\/button>/);
});

test("Atlas 0.11 portfolio section focus remains UI-only and respects the editor guard",()=>{
 const ui=source("../desktop/src/main.tsx");
 const start=ui.indexOf('const goPortfolioSection=(section:"resources"|"ecosystem"|"review"|"plan-sets"|"network"|"schedule")');
 const end=ui.indexOf("const goSettings=()=>",start);
 assert.ok(start>=0&&end>start);
 const route=ui.slice(start,end);
 assert.match(route,/requireClosedForm\(\)/);
 assert.doesNotMatch(route,/mutate\(|save\(|editItem\(|nativeInvoke\(/);
 const effect=ui.slice(ui.indexOf('if(embedded||active!==null||homeOpen||settingsOpen||!portfolioJump)return;'),
  ui.indexOf('},[embedded,active,homeOpen,settingsOpen,portfolioJump]);'));
 assert.match(effect,/setPortfolioJump\(null\)/);
 assert.doesNotMatch(effect,/mutate\(|save\(|nativeInvoke\(/);
});

test("Conflict entry from a project Work or dashboard keeps the exact identity and the ordinary section focus",()=>{
 const ui=source("../desktop/src/main.tsx"),home=source("../desktop/src/AtlasDashboard.tsx");
 const panel=source("../desktop/src/ResourceConflictResolution.tsx"),inspector=source("../desktop/src/AtlasInspectorPreview.tsx");
 assert.match(ui,/const request=resourceConflictEntry\(resources,resourceId,focus\)/);
 assert.match(ui,/setResourceResolutionFocus\(request.focus\);setResourceResolutionId\(request.resourceId\)/);
 assert.match(ui,/onClick=\{\(\)=>openResourceConflict\(usage.id,\{projectId:project.id,workId:r.id\}\)\}/);
 assert.match(ui,/initialFocus=\{resourceResolutionFocus\}/);
 assert.match(panel,/initialFocus\?JSON.stringify\(\[initialFocus.projectId,initialFocus.workId\]\)/);
 assert.match(inspector,/onOpenResourceConflict\(work.resourceId,work.id\)/);
 assert.match(home,/onOpenResourceConflict\(r.id\)/);
 assert.match(panel,/data-atlas-conflict-panel="true"/);
});


test("Portfolio network has a direct dashboard and portfolio entry, opens the actual graph, and bounds the relation table",()=>{
 const ui=source("../desktop/src/main.tsx"),home=source("../desktop/src/AtlasDashboard.tsx");
 assert.match(ui,/onNetwork=\{\(\)=>goPortfolioSection\("network"\)\}/);
 assert.match(home,/onClick=\{onNetwork\}>Связи проектов/);
 assert.match(ui,/if\(section==="network"\)\{setShowDetails\(true\);setInspector\(false\);setNetworkLinkPage\(0\)\}/);
 assert.match(ui,/<section id="atlas-portfolio-network" tabIndex=\{-1\}/);
 assert.match(ui,/networkLinks\.slice\(networkPageIndex\*40,\(networkPageIndex\+1\)\*40\)/);
});


test("Portfolio timeline opens its canonical forecast and dashboard attention uses the existing reason route",()=>{
 const ui=source("../desktop/src/main.tsx"),home=source("../desktop/src/AtlasDashboard.tsx"),graph=source("../desktop/src/PortfolioTimeline.tsx");
 assert.match(ui,/onPortfolioSchedule=\{\(\)=>goPortfolioSection\("schedule"\)\}/);
 assert.match(ui,/onInspectSignal=\{inspectPortfolioSignal\}/);
 assert.match(home,/command\.rows\?\?\[\]/);
 assert.match(home,/onInspectSignal\(project\.id,primary\)/);
 assert.match(ui,/if\(section==="schedule"\)\{setShowPortfolioTimeline\(true\);setInspector\(false\)\}/);
 assert.match(ui,/<section id="atlas-portfolio-schedule" tabIndex=\{-1\}/);
 assert.match(ui,/showPortfolioTimeline&&<PortfolioTimeline schedule=\{dates\} onOpenProject=\{id=>openProjectTab\(id,"timeline"\)\}/);
 assert.doesNotMatch(graph,/scheduleProject\(|portfolioSchedule\(|nativeInvoke\(|mutate\(|localStorage/);
});
