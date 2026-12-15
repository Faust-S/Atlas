import assert from "node:assert/strict";

// Qualification must remain independent of translated or edited step names.
// A development artifact must not masquerade as the accepted stable package.
export function assertQualifiedDevelopmentArtifact(workflow){
 const steps=workflow.split(/^      - name: /m).slice(1);
 const locate=id=>{
  const matches=steps.map((step,index)=>({step,index})).filter(({step})=>
   step.split("\n").includes("        id: "+id));
  assert.equal(matches.length,1,"Missing or duplicate workflow step "+id);
  return matches[0];
 };
 const gate=locate("native_qualification_gate");
 const upload=locate("qualified_installer_artifact");
 assert.ok(upload.index>gate.index,"Qualified artifact must follow the native gate");
 for(const item of ["resource","compound","review","recovery","coordinated","leveling","work_leveling","conflict_resolution","network"]){
  const outcome=item.toUpperCase()+"_OUTCOME";
  assert.ok(gate.step.includes("steps."+item+"_qualification.outcome"),"Missing native outcome "+item);
  assert.ok(gate.step.includes("$env:"+outcome+" -ne 'success'"),"Missing rejection of "+item);
 }
 assert.match(gate.step,/throw "ATLAS12_NATIVE_HOLD /);
 assert.doesNotMatch(gate.step,/^        continue-on-error: true$/m);
 assert.match(upload.step,/^        if: success\(\) && !inputs\.audit_only$/m);
 assert.match(upload.step,/^        uses: actions\/upload-artifact@v4$/m);
 assert.ok(upload.step.includes("          name: Atlas-0.13.1-qualified-development-"+'$'+"{{ inputs.prepared_sha || github.sha }}\n"));
 assert.match(upload.step,/^          path: \|\n            artifacts\/IWXA-Atlas-0\.13\.1-Setup\.exe\n            artifacts\/IWXA-Atlas-0\.13\.1-Setup\.exe\.sha256$/m);
 assert.match(upload.step,/^          if-no-files-found: error$/m);
 assert.doesNotMatch(upload.step,/^          name: IWXA-Atlas-0\.13\.[01]-Setup$/m);
}
