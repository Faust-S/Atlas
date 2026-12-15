import {readFileSync,appendFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

const workflow='atlas-center-audit';
const requestPath='.github/ci-requests/'+workflow+'.json';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const event=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
const request=JSON.parse(readFileSync(requestPath,'utf8'));
const prepared=request.prepared_sha, head=git('rev-parse','HEAD');
const expectedKeys=['prepared_sha','profile','reason','workflow'].sort();
if (JSON.stringify(Object.keys(request).sort())!==JSON.stringify(expectedKeys)
    || request.workflow!==workflow || request.profile!=='installed-file-handoff-no-distribution'
    || !/^[a-f0-9]{40}$/.test(prepared??'')
    || typeof request.reason!=='string'||request.reason.trim().length<12)
  throw Error('ATLAS_CENTER_AUDIT_REQUEST_INVALID');
if (process.env.GITHUB_EVENT_NAME!=='push' || process.env.GITHUB_SHA!==head
    || event.created!==false || event.deleted!==false || event.forced!==false
    || event.ref!=='refs/heads/ci/once/'+workflow+'/'+prepared
    || event.before!==prepared || event.after!==head || head===prepared
    || git('show','-s','--format=%P',head)!==prepared
    || git('diff-tree','--no-commit-id','--name-status','-r',head)!=='A\t'+requestPath)
  throw Error('ATLAS_CENTER_AUDIT_REQUEST_NOT_SINGLE_APPEND');
appendFileSync(process.env.GITHUB_OUTPUT,'prepared_sha='+prepared+'\n');
console.log('ATLAS_CENTER_AUDIT_GATE_PASS');
