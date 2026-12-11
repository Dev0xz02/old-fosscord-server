import fs from "fs";
import http from "http";
import { ChildProcessWithoutNullStreams, spawn } from "child_process";
import ws from "ws";
import { green, yellow } from "picocolors";
import { closeDatabase, Config, initDatabase, initEvent } from "@fosscord/util";
import { Connection } from "./events/Connection";
import { loadWebRtcLibrary, mediaServer, WRTC_PORT_MAX, WRTC_PORT_MIN, WRTC_PUBLIC_IP } from "./util";

export class WebrtcServer {
public ws: ws.Server;
public port: number;
public server: http.Server;
public production: boolean;
private sfuProcess?: ChildProcessWithoutNullStreams;

constructor({ port, server, production }: { port: number; server?: http.Server; production?: boolean }) {
this.port = port;
this.production = production || false;

if (server) this.server = server;
else {
this.server = http.createServer((req, res) => {
res.writeHead(200).end("Online");
});
}

this.ws = new ws.Server({
maxPayload: 1024 * 1024 * 100,
server: this.server,
});
this.ws.on("connection", Connection);
this.ws.on("error", console.error);
}

private async startSfuAndWait(sfuBin: string, sockPath: string): Promise<void> {
if (fs.existsSync(sockPath)) fs.unlinkSync(sockPath);

let exited = false;
const proc = spawn(sfuBin, ["-port", String(WRTC_PORT_MIN), "-ip", WRTC_PUBLIC_IP]);
this.sfuProcess = proc;

proc.stdout.on("data", (d: Buffer) => console.log(`[Pion SFU] ${d.toString().trimEnd()}`));
proc.stderr.on("data", (d: Buffer) => console.error(`[Pion SFU] ${d.toString().trimEnd()}`));
proc.once("exit", () => {
exited = true;
});
process.once("exit", () => proc.kill());

const start = Date.now();
while (!fs.existsSync(sockPath)) {
if (exited) throw new Error("pion-sfu exited before creating IPC socket");
if (Date.now() - start > 5000) throw new Error(`Timed out waiting for ${sockPath}`);
await new Promise((r) => setTimeout(r, 50));
}
}

async start(): Promise<void> {
await initDatabase();
await Config.init();
await initEvent();

try {
const sfuBin = process.env.PION_SFU_BIN;
if (sfuBin && process.platform !== "win32") {
await this.startSfuAndWait(sfuBin, "/tmp/sfu-ipc.sock");
delete process.env.PION_SFU_BIN;
}

await loadWebRtcLibrary();
await mediaServer.start(WRTC_PUBLIC_IP, WRTC_PORT_MIN, WRTC_PORT_MAX);
} catch (e) {
console.log(`[WebRTC] ${yellow("WEBRTC disabled")}`, (e as Error)?.message || "");
return;
}

if (!this.server.listening) {
this.server.listen(this.port);
console.log(`[WebRTC] ${green(`online on 0.0.0.0:${this.port}`)}`);
}
}

async stop() {
closeDatabase();
this.server.close();
await mediaServer?.stop();
this.sfuProcess?.kill();
}
}

export { WebrtcServer as Server };
