// Vite bundles this worker into the same Atlas dist. It has only a cloned
// source portfolio and explicit comparison conditions, not the native Store.
import {calculatePlanningRequest} from "./planning-worker-protocol.mjs";
self.addEventListener("message",event=>{
 self.postMessage(calculatePlanningRequest(event.data));
});
