import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {assertQualifiedDevelopmentArtifact} from "./fixtures/native-qualified-artifact.mjs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");

test("Atlas 0.13.1 development package preserves the accepted product identity and exact release version",()=>{
 const desktop=JSON.parse(read("desktop/package.json"));
 const tauri=JSON.parse(read("desktop/src-tauri/tauri.conf.json"));
 const setup=JSON.parse(read("desktop/installer/atlas.json"));
 assert.equal(desktop.version,"0.13.1");
 assert.equal(tauri.version,desktop.version);
 assert.equal(setup.version,desktop.version);
 assert.equal(tauri.identifier,"ru.iwxa.atlas");
 assert.equal(setup.data_namespace,tauri.identifier);
 assert.equal(setup.id,"iwxa.atlas");
 assert.equal(setup.architecture,"windows-x64");
 assert.equal(setup.install_dir,"IWXA Atlas");
 assert.equal(setup.entrypoint,"iwxa-atlas-desktop.exe");
 assert.equal(tauri.bundle.active,false);
 assert.doesNotMatch(read("desktop/installer/build-setup-core.ps1"),/0\.12\.0-dev/);
 assert.match(read("desktop/tests/installed-atlas11-v6-design.py"),/d\.wait_text\("0\.13\.1",20\)/);
});
test("Stable publication depends on complete source, original integration and native jobs in the same run",()=>{
 const release=read(".github/workflows/atlas-0-12-release.yml");
 // Owner policy 25.11: the archived stable release may not auto-run.
 assert.match(release,/on:\n  workflow_dispatch:\n\npermissions:/);
 assert.doesNotMatch(release,/^  (push|pull_request|schedule|workflow_run):/m);
 assert.match(release,/needs: \[source, integration, native\]/);
 assert.match(release,/if: success\(\) && github\.ref == 'refs\/heads\/release\/0\.12'/);
 assert.match(release,/\[publish-release-0\.12\]/);
 assert.match(release,/uses: actions\/download-artifact@v4/);
 assert.match(release,/RELEASE_ARTIFACT: IWXA-Atlas-0\.12\.0-Setup/);
 assert.match(release,/--target "\$GITHUB_SHA"/);
 assert.match(release,/sha256sum --check "\$RELEASE_ARTIFACT.exe.sha256"/);
 assert.match(release,/cmp "publish\/\$RELEASE_ARTIFACT.exe" "uploaded\/\$RELEASE_ARTIFACT.exe"/);
 assert.ok(release.indexOf("--draft")<release.indexOf("ATLAS12_DRAFT_ASSET_BYTES_VERIFIED"));
 assert.ok(release.indexOf("ATLAS12_DRAFT_ASSET_BYTES_VERIFIED")<release.indexOf("--draft=false --latest"));
 assert.match(release,/git\/ref\/tags\/\$RELEASE_TAG/);
 assert.doesNotMatch(release,/npm run desktop:build|cargo build|build-setup-core\.ps1/);
 for(const path of [".github/workflows/atlas-0-11-baseline.yml",".github/workflows/manual-check.yml",".github/workflows/atlas-0-11-v6-windows.yml"])assert.match(read(path),/  workflow_call:/);
});
test("Accepted native installer cannot be uploaded before both scenarios, and Rust and original integrations are qualified",()=>{
 const win=read(".github/workflows/atlas-0-11-v6-windows.yml");
 const integration=read(".github/workflows/manual-check.yml");
 assert.match(win,/cargo test --release --locked --manifest-path desktop\/src-tauri\/Cargo.toml --lib/);
 assert.match(win,/steps\.resource_qualification\.outcome/);
 assert.match(win,/steps\.compound_qualification\.outcome/);
 assert.match(win,/steps\.review_qualification\.outcome/);
 assert.match(win,/\$env:REVIEW_OUTCOME -ne 'success'/);
 assert.match(win,/python desktop\/tests\/installed-atlas-plan-amendment-review\.py/);
 assert.match(win,/steps\.recovery_qualification\.outcome/);
 assert.match(win,/\$env:RECOVERY_OUTCOME -ne 'success'/);
 assert.match(win,/python desktop\/tests\/installed-atlas12-plan-recovery\.py/);
 assert.match(win,/steps\.coordinated_qualification\.outcome/);
 assert.match(win,/\$env:COORDINATED_OUTCOME -ne 'success'/);
 assert.match(win,/python desktop\/tests\/installed-atlas12-portfolio-plan-sets\.py/);
 assert.match(win,/steps\.leveling_qualification\.outcome/);
 assert.match(win,/\$env:LEVELING_OUTCOME -ne 'success'/);
 assert.match(win,/python desktop\/tests\/installed-atlas12-resource-leveling\.py/);
 assert.match(win,/steps\.work_leveling_qualification\.outcome/);
 assert.match(win,/\$env:WORK_LEVELING_OUTCOME -ne 'success'/);
 assert.match(win,/python desktop\/tests\/installed-atlas12-work-resource-leveling\.py/);
 assert.match(win,/steps\.conflict_resolution_qualification\.outcome/);
 assert.match(win,/\$env:CONFLICT_RESOLUTION_OUTCOME -ne 'success'/);
 assert.match(win,/python desktop\/tests\/installed-atlas12-resource-conflict-resolution\.py/);
 assert.match(win,/steps\.network_qualification\.outcome/);
 assert.match(win,/\$env:NETWORK_OUTCOME -ne 'success'/);
 assert.match(win,/python desktop\/tests\/installed-atlas-unified-network\.py/);
 assert.match(win,/ATLAS_UNIFIED_NATIVE_PORTFOLIO_TIMELINE_PASS/);
 const network=read("desktop/tests/installed-atlas-unified-network.py");
 assert.match(network,/ATLAS_UNIFIED_NATIVE_PORTFOLIO_TIMELINE_PASS/);
 assert.match(win,/ATLAS_UNIFIED_NATIVE_PLAN_FACT_PASS/);
 assert.match(win,/ATLAS_UNIFIED_NATIVE_GANTT_PAGE_PASS/);
 assert.match(network,/ATLAS_UNIFIED_NATIVE_PLAN_FACT_PASS/);
 assert.match(network,/ATLAS_UNIFIED_NATIVE_GANTT_PAGE_PASS/);
 assert.match(win,/ATLAS_UNIFIED_NATIVE_EXECUTION_FORECAST_PASS/);
 assert.match(network,/ATLAS_UNIFIED_NATIVE_EXECUTION_FORECAST_PASS/);
 assertQualifiedDevelopmentArtifact(win);
 assert.match(integration,/tests\/atlas-t3-original-d6-qualification.mjs/);
 assert.match(integration,/tests\/atlas09-original-t3-sender-contract.mjs/);
 assert.match(integration,/node tests\/atlas-center-interop.mjs/);
 assert.match(integration,/node tests\/iwxa-python-carrier.mjs/);
 assert.match(integration,/node tests\/verify-atlas09-host-dist.mjs/);
});

test("Development artifact gate rejects renamed identity, failed or bypassed native gates and premature uploads",()=>{
 const win=read(".github/workflows/atlas-0-11-v6-windows.yml");
 assertQualifiedDevelopmentArtifact(win);
 const renamed=win.replace("Preserve qualified development candidate installer and SHA-256","Development package");
 assertQualifiedDevelopmentArtifact(renamed);
 const mutations=[
  win.replace("id: qualified_installer_artifact\n        if: success()","id: qualified_installer_artifact\n        if: always()"),
  win.replace("Atlas-0.13.1-qualified-development-"+'$'+"{{ inputs.prepared_sha || github.sha }}","IWXA-Atlas-0.13.1-Setup"),
  win.replace("Atlas-0.13.1-qualified-development-"+'$'+"{{ inputs.prepared_sha || github.sha }}","IWXA-Atlas-0.13.0-Setup"),
  win.replace("$env:RECOVERY_OUTCOME -ne 'success'","$env:RECOVERY_OUTCOME -ne 'failure'"),
  win.replace("id: native_qualification_gate\n        shell: pwsh","id: native_qualification_gate\n        continue-on-error: true\n        shell: pwsh"),
  win.replace("id: qualified_installer_artifact","id: unrecognized_artifact"),
  win.replace("id: native_qualification_gate","id: TEMP").replace("id: qualified_installer_artifact","id: native_qualification_gate").replace("id: TEMP","id: qualified_installer_artifact")
 ];
 for(const variant of mutations){assert.notEqual(variant,win);assert.throws(()=>assertQualifiedDevelopmentArtifact(variant));}
});
