import { IncomingMessage } from "http";
import { URL } from "url";
import WS from "ws";
import { VoiceOPCodes, WebRtcWebSocket, Send, CLOSECODES, setHeartbeat } from "../util";
import { onClose } from "./Close";
import { onMessage } from "./Message";

export async function Connection(this: WS.Server, rawSocket: WS, request: IncomingMessage) {
	const socket = new WebRtcWebSocket(rawSocket);
	try {
		socket.rawSocket.once("close", (code: number, reason: string | Buffer) => onClose(socket, code, reason));
		socket.rawSocket.on("message", (data: WS.Data) =>
			onMessage(socket, Buffer.isBuffer(data) ? data : Buffer.from(data as any))
		);
		console.log("[WebRTC] new connection", request.url);

		if (process.env.WS_LOGEVENTS) {
			["close", "error", "upgrade", "open", "ping", "pong", "unexpected-response"].forEach((x: string) => {
				socket.rawSocket.on(x, (y: any) => console.log("[WebRTC]", x, y));
			});
		}

		const { searchParams } = new URL(`http://localhost${request.url}`);

		socket.encoding = "json";
		socket.version = Number(searchParams.get("v")) || 9;
		if (socket.version < 3) return socket.rawSocket.close(CLOSECODES.Bad_request, "invalid version");

		setHeartbeat(socket);
		socket.readyTimeout = setTimeout(() => socket.rawSocket.close(CLOSECODES.Session_timeout), 1000 * 30);

		await Send(socket, {
			op: VoiceOPCodes.HELLO,
			d: {
				heartbeat_interval: 1000 * 30,
                                v: socket.version,
			},
		});
	} catch (error) {
		console.error("[WebRTC]", error);
		return socket.rawSocket.close(CLOSECODES.Bad_request);
	}
}
