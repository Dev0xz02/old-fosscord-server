process.on("uncaughtException", console.error);
process.on("unhandledRejection", console.error);

import { config } from "dotenv";
config();

import fs from "fs";
import cluster from "cluster";
import { WebrtcServer } from "./Server";

const port = Number(process.env.WRTC_WS_PORT || process.env.PORT) || 3004;
const server = new WebrtcServer({ port });

if (fs.existsSync("/proc/self/comm")) {
	fs.writeFileSync("/proc/self/comm", `fosscord-wrtc-${cluster.worker ? cluster.worker.id : port}`);
}
process.title = `fosscord-wrtc-${cluster.worker ? cluster.worker.id : port}`;

server.start().catch((e) => console.error("Failed to start WebRTC server:", e));
