import {writeFileSync} from "node:fs";
import {desktopLoadPortfolio} from "./desktop-portfolio-120.mjs";
import {validate,serialize} from "../../src/core.mjs";
import {buildIwxaPortfolio,readIwxaPortfolio} from "../../desktop/src/iwxa-portfolio.mjs";
const output=process.argv[2];
if(!output?.endsWith(".iwxa"))throw Error("Expected IWXA output");
const snapshot=desktopLoadPortfolio();
snapshot.portfolioLinks=Array.from({length:119},(_,i)=>({id:"network-link-"+i,kind:"blocks",
 from:"load-project-0",to:"load-project-"+(i+1),note:"Подтверждённая плановая зависимость"}));
validate(snapshot);
const bytes=await buildIwxaPortfolio(snapshot,{now:"2026-11-30T12:00:00.000Z"});
if(serialize((await readIwxaPortfolio(bytes)).snapshot)!==serialize(snapshot))throw Error("Network archive mismatch");
writeFileSync(output,bytes);
console.log("ATLAS_UNIFIED_NETWORK_IWXA_PASS projects=120 links=119");
