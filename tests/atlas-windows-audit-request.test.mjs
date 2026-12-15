import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {assertAuditRequest,assertQualificationRequest,auditWorkflow,auditProfile,auditRequestPath,pins} from "../scripts/atlas-qualification-request.mjs";

const prepared="1".repeat(40), head="2".repeat(40);
const event={created:false,deleted:false,forced:false,ref:"refs/heads/ci/once/"+auditWorkflow+"/"+prepared,before:prepared,after:head};
const request={workflow:auditWorkflow,profile:auditProfile,prepared_sha:prepared,pins:{...pins},reason:"Investigate installed Windows product routes"};
const details={head,parents:[prepared],changes:"A\t"+auditRequestPath};

test("audit admits only one exact push, never a release qualification",()=>{
 assert.equal(assertAuditRequest(event,request,details),prepared);
 assert.throws(()=>assertQualificationRequest(event,request,details));
 for(const patch of [{created:true},{forced:true},{before:head},{ref:event.ref+"/other"}])
   assert.throws(()=>assertAuditRequest({...event,...patch},request,details));
 assert.throws(()=>assertAuditRequest(event,request,{...details,changes:details.changes+"\nM\tdesktop/package.json"}));
 assert.throws(()=>assertAuditRequest(event,{...request,pins:{...pins,setupCore:head}},details));
});
test("audit delegates exact SHA but cannot upload either installer",()=>{
 const read=name=>readFileSync(new URL("../.github/workflows/"+name,import.meta.url),"utf8");
 const audit=read("atlas-windows-audit.yml"), native=read("atlas-0-11-v6-windows.yml");
 assert.match(audit,/atlas-0-11-v6-windows\.yml[\s\S]*prepared_sha:[^\n]+\n\s+audit_only: true/);
 const blocks=native.split(/\n      - name: /).filter(block=>block.includes("uses: actions/upload-artifact")&&block.includes("Setup.exe"));
 assert.equal(blocks.length,2);
 for(const block of blocks)assert.match(block,/if: success\(\) && !inputs\.audit_only/);
 assert.doesNotMatch(audit,/release|contents: write/);
 const uploads=audit.split(/\n      - name: /).filter(block=>block.includes("uses: actions/upload-artifact"));
 assert.equal(uploads.length,1);
 assert.match(uploads[0],/path: desktop\/tests\/visual-evidence\/\*\.png\n/);
 assert.doesNotMatch(uploads[0],/Setup\.exe|artifacts\//);
 assert.match(audit,/installed_upgrade_windows:[\s\S]*--audit-local/);
});

test("full Windows upgrade audits require weekly fixtures before build and positive outcome witnesses",()=>{
 const w=readFileSync(new URL("../.github/workflows/atlas-windows-audit.yml",import.meta.url),"utf8");
 const prepare=w.indexOf("Prepare synthetic portfolios and the native UI driver");
 const build=w.indexOf("Build exact candidate without installing it");
 assert.ok(prepare>=0&&build>prepare);
 assert.match(w.slice(prepare,build),/ATLAS0131_AUDIT_EMPTY_FIXTURE/);
 for(const evidence of ["ATLAS0131_NATIVE_FILE_PICKER_CANCEL_WITH_UNCHANGED_STORE_PASS","ATLAS0131_WEEKLY_UPGRADE_NATIVE_SAVE_PASS","ATLAS0131_WEEKLY_ROLLBACK_STABLE_NATIVE_COMMIT_PASS","ATLAS0131_WEEKLY_REUPGRADE_PRESERVED_ALL_FIELDS_PASS"])
  assert.ok(w.includes(evidence));
 assert.match(w,/ATLAS0131_AUDIT_MISSING_WITNESS/);
});
