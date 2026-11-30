import {defineConfig} from "vite";
import {fileURLToPath} from "node:url";
import {resolve,join} from "node:path";
import {readFileSync,readdirSync} from "node:fs";
const desktopRoot = fileURLToPath(new URL(".", import.meta.url));
// Keep all copyright/license text, not implementation comments, in a
// separately distributed file. Runtime packages are selected from the
// exact npm lock; dev-only tools do not enter the license inventory.
function atlasLicenses(){
 return {name:"atlas-distributed-licenses",apply:"build" as const,
  generateBundle(this:any){
   const lock=JSON.parse(readFileSync(join(desktopRoot,"package-lock.json"),"utf8"));
   const notices=["IWXA Atlas\n"+readFileSync(resolve(desktopRoot,"../LICENSE"),"utf8"),
    "Vendored topological sort\n"+readFileSync(resolve(desktopRoot,"../src/vendor/LICENSE-toposort.txt"),"utf8")];
   for(const [path,value] of Object.entries<any>(lock.packages)){
    if(!path.startsWith("node_modules/")||value.dev||value.optional)continue;
    const directory=join(desktopRoot,path);
    const names=readdirSync(directory).filter(name=>/^(licen[cs]e|notice|copying)(?:$|[._-])/i.test(name)).sort();
    if(!names.length)throw Error("Missing distributed license: "+path);
    notices.push(path+" @ "+value.version+" ("+value.license+")\n"+names.map(name=>name+"\n"+readFileSync(join(directory,name),"utf8")).join("\n\n"));
   }
   this.emitFile({type:"asset",fileName:"LICENSES.txt",source:notices.join("\n\n")});
  }};
}
export default defineConfig({
  root: desktopRoot,
  base: "./",
  plugins:[atlasLicenses()],
  esbuild:{legalComments:"none"},
  // One final Atlas dist: existing standalone UI plus a separately importable
  // original T3/Agent Host entry. The hosted entry is NOT auto-mounted by the
  // standalone index.html; the trusted owner explicitly imports/mounts it.
  build: {
    outDir: resolve(desktopRoot,"dist"),emptyOutDir: true,manifest:true,
    sourcemap:false,minify:"esbuild",cssMinify:"esbuild",
    // Preserve the public mounted-Host exports of the secondary JS entry.
    // Without a strict entry signature Rollup may eliminate these exports,
    // leaving an asset that exists but cannot be imported by the T3 owner.
    rollupOptions:{preserveEntrySignatures:"strict",input:{
      desktop:resolve(desktopRoot,"index.html"),
      installedT3Host:resolve(desktopRoot,"src/atlas-react-surface.tsx")
    }}
  },
  server: {
    strictPort:true,port:1420,host:"127.0.0.1",
    fs:{allow:[resolve(desktopRoot,"..")]}
  },
  clearScreen:false
});
