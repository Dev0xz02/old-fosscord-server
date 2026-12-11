import http from "http";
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

	async start(): Promise<void> {
		await initDatabase();
		await Config.init();
		await initEvent();

		try {
			await loadWebRtcLibrary();
			await mediaServer.start(WRTC_PUBLIC_IP, WRTC_PORT_MIN, WRTC_PORT_MAX);
		} catch (e) {
			console.log(`[WebRTC] ${yellow("WEBRTC disabled")}`);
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
	}
}

export { WebrtcServer as Server };
