import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {assertQualificationRequest,workflow,requestPath,profile,pins} from "../scripts/atlas-qualification-request.mjs";
const prepared="a".repeat(40),head="b".repeat(40);
const request={workflow,prepared_sha:prepared,profile,pins:{...pins},reason:"Native Windows operation unavailable locally"};
const event={created:false,deleted:false,forced:false,ref:"refs/heads/ci/once/"+workflow+"/"+prepared,before:prepared,after:head};
const info={head,parents:[prepared],changes:"A\t"+requestPath};
test("Only a single new exact request over the prepared source passes the public gate",()=>{
 assert.equal(assertQualificationRequest(event,request,info),prepared);
 for(const changed of [{created:true},{deleted:true},{forced:true},{before:"c".repeat(40)},{after:"c".repeat(40)},{ref:"refs/heads/work/normal"}])
  assert.throws(()=>assertQualificationRequest({...event,...changed},request,info),/NOT_SINGLE_APPEND/);
 for(const changed of [{parents:[prepared,head]},{parents:[head]},{changes:"M\t"+requestPath},{changes:info.changes+"\nM\tsrc/core.mjs"}])
  assert.throws(()=>assertQualificationRequest(event,request,{...info,...changed}),/NOT_SINGLE_APPEND/);
 for(const changed of [{pins:{...pins,setupCore:head}},{profile:"release"},{command:"echo test"},{prepared_sha:"main"}])
  assert.throws(()=>assertQualificationRequest(event,{...request,...changed},info),/INVALID/);
});
test("One-shot workflow preserves full original public integration and installed Windows tests on the prepared SHA",()=>{
 const s=readFileSync(new URL("../.github/workflows/atlas-unified-qualification.yml",import.meta.url),"utf8");
 assert.match(s,/ci\/once\/atlas-unified-qualification\/\*\*/);
 assert.match(s,/\.github\/ci-requests\/atlas-unified-qualification\.json/);
 assert.match(s,/cancel-in-progress: false/);
 assert.match(s,/needs: \[gate, source_and_original_integration\]/);
 assert.match(s,/uses: \.\/\.github\/workflows\/manual-check\.yml/);
 assert.match(s,/uses: \.\/\.github\/workflows\/atlas-0-11-v6-windows\.yml/);
 assert.doesNotMatch(s,/^  (pull_request|schedule|workflow_run|release):/m);
 assert.doesNotMatch(s,/secrets: inherit|contents: write/);
});

test("0.13.1 upgrade uses both exact installers only after full native qualification",()=>{
 const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
 const s=read(".github/workflows/atlas-unified-qualification.yml");
 assert.match(s,/installed_upgrade_windows:\n    needs: \[gate, installed_windows\]/);
 assert.match(s,/ATLAS_PREPARED_SHA: \$\{\{ needs\.gate\.outputs\.prepared_sha \}\}/);
 assert.match(s,/python desktop\/tests\/installed-atlas0131-upgrade\.py/);
 assert.match(read(".github/workflows/manual-check.yml"),/python3 tests\/test_atlas0131_upgrade_evidence\.py/);
 const witness=read("desktop/tests/installed-atlas0131-upgrade.py");
 for(const marker of ["ATLAS0131_OLD_PORTFOLIO_SAVED_PASS","ATLAS0131_UPGRADE_COLD_READBACK_PASS","ATLAS0131_ROLLBACK_COLD_READBACK_PASS","ATLAS0131_UPGRADE_CONFIRM_COLD_READBACK_PASS"])assert.ok(witness.includes(marker));
 assert.match(witness,/OLD_ARTIFACT = 15526982950/);
 assert.match(witness,/--rollback-upgrade-file/);
 assert.match(witness,/--confirm-upgrade-file/);
});
