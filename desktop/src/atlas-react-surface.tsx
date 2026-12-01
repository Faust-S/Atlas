// The full Atlas UI is rendered inside the host's central React surface.
// U04 owns lifecycle and the consuming Agent supplies an approved Atlas port.
import React from "react";
import {createRoot,type Root} from "react-dom/client";
import {AtlasRenderBoundary,AtlasWorkspace} from "./main";
import {isAtlasEmbeddedHost,type AtlasEmbeddedHost} from "./embedded-host";
import css from "./style.css?inline";
import {createInstalledAtlasT3Host,createInstalledAtlasSignedFileSurfacePorts}
 from "./atlas-t3-installed-host.mjs";
// Stage 1: the ORIGINAL installed T3 Workspace Host imports this native
// recipient, registers it as nativeContinuationOwner, then passes its signed
// D6 continuation to Stage 2. Both use the SAME Atlas Tauri Store.
export {createInstalledAtlasT3NativeRecipient,
 createInstalledAtlasT3SignedFileRecipient} from "./atlas-t3-installed-host.mjs";
export {createInstalledAtlasT3Host} from "./atlas-t3-installed-host.mjs";
export {createOriginalAgentExchangeReceiptPort} from "./atlas-t3-original-agent-exchange.mjs";
// A ShadowRoot persists after unmount. Reuse only the one created by Atlas;
 // an unrelated host's existing shadow surface must remain untouched.
const ownedTargets=new WeakSet<HTMLElement>();
const activeTargets=new WeakSet<HTMLElement>();
export function mountAtlasSurface(target:HTMLElement,host:AtlasEmbeddedHost):()=>void {
 if(!isAtlasEmbeddedHost(host))throw Error("ATLAS_EMBEDDED_HOST_REQUIRED");
 if(activeTargets.has(target))throw Error("ATLAS_SURFACE_ALREADY_MOUNTED");
 if(target.shadowRoot&&!ownedTargets.has(target))
  throw Error("ATLAS_SURFACE_TARGET_OWNED_BY_HOST");
 if(!target.shadowRoot&&target.childElementCount>0)
  throw Error("ATLAS_SURFACE_TARGET_NOT_EMPTY");
 const shadow=target.shadowRoot??target.attachShadow({mode:"open"});
 ownedTargets.add(target);
 const style=document.createElement("style");
 style.textContent=css;shadow.append(style);
 const region=document.createElement("div");
 region.className="atlas-host-root";shadow.append(region);
 const root:Root=createRoot(region);
 activeTargets.add(target);
 root.render(<AtlasRenderBoundary logoUrl={host.assetUrl}><AtlasWorkspace host={host}/></AtlasRenderBoundary>);
 let detached=false;
 return ()=>{
  if(detached)return;
  detached=true;
  root.unmount();region.remove();style.remove();activeTargets.delete(target);
 };
}

// The compiled installed T3 Host calls this only AFTER it has connected its
// original signed native D6 to createInstalledAtlasT3NativeRecipient. No
// window/global injection, unsigned browser owner, alternate Store or fallback.
export async function mountInstalledAtlasT3Surface(
 target:HTMLElement,installedOwners:Parameters<typeof createInstalledAtlasT3Host>[0]
):Promise<()=>void>{
 const host=await createInstalledAtlasT3Host(installedOwners);
 return mountAtlasSurface(target,host);
}

/** Install the EXISTING Atlas React surface with its actual AppHandle and
 * an ORIGINAL T3 signed-file recipient, without an Agent on this PC.
 * The trusted native Atlas composition calls this instead of standalone.tsx;
 * never mount a second root over an already-running Atlas window.
 */
export async function mountInstalledAtlasSignedFileSurface(
 target:HTMLElement,owners:Parameters<typeof createInstalledAtlasSignedFileSurfacePorts>[0]
):Promise<()=>void>{
 const host=await createInstalledAtlasSignedFileSurfacePorts(owners);
 return mountAtlasSurface(target,host);
}
