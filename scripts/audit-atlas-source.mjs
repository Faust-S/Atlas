import assert from "node:assert/strict";
import {existsSync,readFileSync,readdirSync,statSync} from "node:fs";
import {resolve,relative,dirname,join,sep} from "node:path";
import {fileURLToPath} from "node:url";
import ts from "../desktop/node_modules/typescript/lib/typescript.js";

const root=fileURLToPath(new URL("../",import.meta.url)),paths=[];
function walk(dir){for(const item of readdirSync(dir,{withFileTypes:true})){
 const p=join(dir,item.name);if(item.isDirectory())walk(p);
 else if(/\.(mjs|tsx?|css)$/.test(item.name))paths.push(relative(root,p).split(sep).join("/"));
}}
walk(resolve(root,"src"));walk(resolve(root,"desktop/src"));
const code=paths.filter(p=>/\.(mjs|tsx?)$/.test(p)&&!p.endsWith(".d.ts"));
const graph=new Map(),external=new Set(),anchors=[],punctuation=[],linesByFile=[];
function resolveLocal(path,source){
 const clean=source.split("?")[0];
 if(!clean.startsWith(".")){external.add(clean);return null}
 const base=resolve(root,dirname(path),clean);
 const target=[base,base+".mjs",base+".tsx",base+".ts",base+".css",base+".json"].find(p=>existsSync(p)&&statSync(p).isFile());
 assert.ok(target,"Missing relative source: "+path+" → "+source);
 const local=relative(root,target).split(sep).join("/");
 assert.ok(!local.startsWith("../"),"Source escapes repository: "+path);
 return local;
}
for(const path of code){
 const source=readFileSync(resolve(root,path),"utf8");
 const tree=ts.createSourceFile(path,source,ts.ScriptTarget.ESNext,true,path.endsWith(".tsx")?ts.ScriptKind.TSX:path.endsWith(".ts")?ts.ScriptKind.TS:ts.ScriptKind.JS);
 assert.equal(tree.parseDiagnostics.length,0,"Syntax diagnostics: "+path);
 const deps=new Set(),reference=value=>{if(value&&ts.isStringLiteralLike(value)){const p=resolveLocal(path,value.text);if(p)deps.add(p)}};
 function visit(n){
  if(ts.isImportDeclaration(n)||ts.isExportDeclaration(n))reference(n.moduleSpecifier);
  if(ts.isCallExpression(n)&&n.expression.kind===ts.SyntaxKind.ImportKeyword)reference(n.arguments[0]);
  if(ts.isNewExpression(n)&&n.expression.getText(tree)==="URL"&&n.arguments?.[1]?.getText(tree)==="import.meta.url")reference(n.arguments[0]);
  if(ts.isJsxAttribute(n)&&n.name.getText(tree)==="href"){
   const v=n.initializer;anchors.push({path,expression:v?.getText(tree)??""});
   if(v&&ts.isStringLiteral(v)&&v.text.startsWith("."))resolveLocal(path,v.text);
  }
  if(ts.isJsxText(n)&&/\s—\s/.test(n.getText(tree)))punctuation.push(path+":"+(tree.getLineAndCharacterOfPosition(n.getStart(tree)).line+1));
  ts.forEachChild(n,visit);
 }
 visit(tree);graph.set(path,[...deps]);linesByFile.push([path,source.split("\n").length]);
}
function closure(entries){const seen=new Set();function add(p){if(seen.has(p))return;seen.add(p);for(const q of graph.get(p)??[])add(q)}entries.forEach(add);return seen}
const product=closure(["desktop/src/standalone.tsx","desktop/src/bootstrap.ts","desktop/src/atlas-react-surface.tsx"]);
const historical=closure(["src/app.mjs"]);
assert.ok(!product.has("src/app.mjs"),"Historical browser app entered current desktop build");
assert.ok(product.has("desktop/src/planning.worker.mjs"),"Worker missing in dependency graph");
assert.ok(product.has("src/execution-forecast.mjs")&&product.has("src/plan-amendment.mjs"),"Subject models missing");
assert.ok(![...product].some(p=>p==="src/storage.mjs"),"Legacy browser Store entered current build");
const unreferenced=code.filter(p=>!product.has(p)&&!historical.has(p));
const main=readFileSync(resolve(root,"desktop/src/main.tsx"),"utf8");
const tabs=[...main.matchAll(/\{key:"([^"]+)",title:"([^"]+)"\}/g)].map(m=>[m[1],m[2]]);
assert.equal(tabs.length,10,"Project tab inventory changed");
assert.equal(new Set(tabs.map(t=>t[0])).size,tabs.length);
for(const [id] of tabs)assert.ok(main.includes('tab==="'+id+'"'),"Missing project tab body: "+id);
console.log("ATLAS_SOURCE_GRAPH_PASS",JSON.stringify({modules:code.length,production:code.filter(p=>product.has(p)).length,
 historicalOnly:code.filter(p=>historical.has(p)&&!product.has(p)),unreferenced,external:[...external].sort(),tabs,
 anchors,jsxPunctuation:punctuation,largest:linesByFile.sort((a,b)=>b[1]-a[1]).slice(0,8)}));
