// Read-only release artifact audit; uses the already pinned TypeScript
// parser to distinguish actual JS comments from strings/regular expressions.
import assert from "node:assert/strict";
import {readFileSync,readdirSync,statSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {join,resolve,relative,sep} from "node:path";
import ts from "../desktop/node_modules/typescript/lib/typescript.js";
const root=fileURLToPath(new URL("../desktop/dist/",import.meta.url));
const files=[];
function walk(dir){for(const entry of readdirSync(dir,{withFileTypes:true})){
 const path=join(dir,entry.name);if(entry.isDirectory())walk(path);
 else if(entry.isFile())files.push(relative(root,path).split(sep).join("/"));
 else throw Error("Unexpected distributed entry: "+path);
}}
walk(root);
const has=new Set(files);
const asset=path=>{
 const resolved=resolve(root,path);
 assert.ok(resolved.startsWith(root.endsWith(sep)?root:root+sep),"Asset outside dist: "+path);
 assert.ok(has.has(relative(root,resolved).split(sep).join("/"))&&statSync(resolved).size>0,"Missing asset: "+path);
 return readFileSync(resolved,"utf8");
};
assert.ok(!files.some(p=>/\.(map|ts|tsx|rs|py|ps1|log|env)$/.test(p)),"Development file in dist");
const manifest=JSON.parse(asset(".vite/manifest.json"));
for(const entry of Object.values(manifest)){
 asset(entry.file);
 for(const p of [...(entry.css??[]),...(entry.assets??[])])asset(p);
 for(const key of [...(entry.imports??[]),...(entry.dynamicImports??[])])assert.ok(manifest[key],"Missing manifest key: "+key);
}
const html=asset("index.html");
for(const match of html.matchAll(/(?:src|href)="([^"]+)"/g)){
 const url=match[1];assert.ok(!/^(?:https?:|\/\/)/i.test(url),"External startup dependency: "+url);
 if(!url.startsWith("#")&&!url.startsWith("data:"))asset(url.replace(/^\.\//,"").replace(/^\//,""));
}
assert.ok(!/<!--/.test(html),"HTML comments in production");
const notices=asset("LICENSES.txt");
for(const name of ["IWXA Atlas","Toposort","@tauri-apps/api","fflate","react-dom","scheduler","MIT"])assert.ok(notices.includes(name),"Missing license: "+name);
let js=0,css=0,hostCss=false;
for(const p of files){
 if(p.endsWith(".css")){
  css++;const source=asset(p);
  assert.ok(!/\/\*/.test(source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,"")),"CSS comments in "+p);
 }
 if(!p.endsWith(".js"))continue;
 js++;const source=asset(p),tree=ts.createSourceFile(p,source,ts.ScriptTarget.ESNext,true,ts.ScriptKind.JS);
 assert.equal(tree.parseDiagnostics.length,0,"Invalid bundled JS: "+p);
 const comments=new Set();
 function examine(node){
  for(const c of [...(ts.getLeadingCommentRanges(source,node.pos)??[]),...(ts.getTrailingCommentRanges(source,node.end)??[])])
   comments.add(c.pos);
  if((ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node))&&node.text.includes(".atlas-host-root")&&node.text.includes(".atlas-execution-readiness")){
   hostCss=true;
   assert.ok(!/\/\*/.test(node.text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,"")),"Comments in embedded CSS");
  }
  for(const child of node.getChildren(tree))examine(child);
 }
 examine(tree);
 assert.equal(comments.size,0,"JS comments in "+p);
 assert.ok(!/sourceMappingURL=/.test(source),"Source map reference: "+p);
}
assert.ok(hostCss,"Embedded Atlas style misses execution readiness");
assert.ok(js>0&&css>0,"Missing production JS/CSS");
console.log("ATLAS_DIST_AUDIT_PASS",JSON.stringify({files:files.length,js,css,manifestEntries:Object.keys(manifest).length,hostCss,bytes:files.reduce((n,p)=>n+statSync(join(root,p)).size,0)}));
