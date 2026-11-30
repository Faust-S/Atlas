// Original subject calculation over an explicitly selected, verified snapshot.
// Stdin only; no paths, store access, network, or write operation.
import {createHash} from "node:crypto";
import {calculateAtlasPlanning} from "../src/atlas-planning-owner.mjs";
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const fail=code=>{throw Error(code);};
try{
 const chunks=[];let size=0;
 for await(const chunk of process.stdin){size+=chunk.length;if(size>36*1024*1024)fail("ATLAS_SNAPSHOT_INPUT_LIMIT");chunks.push(chunk);}
 const request=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));
 if(!request||typeof request!=="object"||Array.isArray(request)||
  Object.keys(request).sort().join(",")!=="archiveSha256,input,operation,revision,snapshotSha256,snapshotText"||
  !/^[a-f0-9]{64}$/.test(request.archiveSha256??"")||
  !/^[a-f0-9]{64}$/.test(request.snapshotSha256??"")||
  typeof request.snapshotText!=="string"||typeof request.revision!=="string"||
  hash(request.snapshotText)!==request.snapshotSha256)fail("ATLAS_SNAPSHOT_SOURCE_INVALID");
 const snapshot=JSON.parse(request.snapshotText);
 if(String(snapshot.revision)!==request.revision)fail("ATLAS_SNAPSHOT_REVISION_CHANGED");
 const value=calculateAtlasPlanning(snapshot,request.operation,request.input);
 const result={owner:"iwxa.atlas",mode:"VERIFIED_ARCHIVE_CALCULATION",source:{archiveSha256:request.archiveSha256,
  snapshotSha256:request.snapshotSha256,revision:request.revision},operation:request.operation,input:request.input,
  status:"CALCULATED",readOnly:true,liveNativeHead:false,acceptanceConfirmed:false,value};
 process.stdout.write(JSON.stringify(result)+"\n");
}catch(error){
 // No payload or project content in diagnostic output. Owner validates the
 // full source first; domain failures remain failures, not successful reads.
 const code=typeof error?.code==="string"&&/^ATLAS_[A-Z_]+$/.test(error.code)?error.code:
  typeof error?.message==="string"&&/^ATLAS_[A-Z_]+$/.test(error.message)?error.message:"ATLAS_SNAPSHOT_CALCULATION_FAILED";
 process.stderr.write(code+"\n");process.exitCode=1;
}
