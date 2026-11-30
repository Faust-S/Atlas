// Compute over one observation made by the original native Atlas owner.
// Only the caller can reobserve the installed head and confirm currentness.
import {createHash} from "node:crypto";
import {calculateAtlasPlanning} from "../src/atlas-planning-owner.mjs";
const digest=text=>createHash("sha256").update(text).digest("hex");
const fail=code=>{throw Error(code);};
try{
 const chunks=[];let size=0;
 for await(const chunk of process.stdin){size+=chunk.length;if(size>36*1024*1024)fail("ATLAS_NATIVE_INPUT_LIMIT");chunks.push(chunk);}
 const r=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));
 if(!r||typeof r!=="object"||Array.isArray(r)||
  Object.keys(r).sort().join(",")!=="generation,input,operation,revision,snapshotSha256,snapshotText"||
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(r.generation??"")||
  typeof r.revision!=="string"||!/^(0|[1-9][0-9]*)$/.test(r.revision)||!Number.isSafeInteger(Number(r.revision))||
  !/^[a-f0-9]{64}$/.test(r.snapshotSha256??"")||typeof r.snapshotText!=="string"||
  digest(r.snapshotText)!==r.snapshotSha256)fail("ATLAS_NATIVE_SOURCE_INVALID");
 const snapshot=JSON.parse(r.snapshotText);
 if(String(snapshot.revision)!==r.revision)fail("ATLAS_NATIVE_REVISION_CHANGED");
 const value=calculateAtlasPlanning(snapshot,r.operation,r.input);
 process.stdout.write(JSON.stringify({owner:"iwxa.atlas",mode:"NATIVE_SNAPSHOT_CALCULATION",
  source:{generation:r.generation,revision:r.revision,snapshotSha256:r.snapshotSha256},
  operation:r.operation,input:r.input,status:"CALCULATED",readOnly:true,
  liveNativeHead:false,acceptanceConfirmed:false,value})+"\n");
}catch(error){
 const code=typeof error?.code==="string"&&/^ATLAS_[A-Z_]+$/.test(error.code)?error.code:
  typeof error?.message==="string"&&/^ATLAS_[A-Z_]+$/.test(error.message)?error.message:"ATLAS_NATIVE_CALCULATION_FAILED";
 process.stderr.write(code+"\n");process.exitCode=1;
}
