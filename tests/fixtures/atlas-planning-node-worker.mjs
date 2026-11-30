import {parentPort} from "node:worker_threads";
import {calculatePlanningRequest} from "../../desktop/src/planning-worker-protocol.mjs";
parentPort.on("message",request=>parentPort.postMessage(calculatePlanningRequest(request)));
