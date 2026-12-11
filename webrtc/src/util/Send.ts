import { VoicePayload } from "./Constants";
import { WebRtcWebSocket } from "./WebRtcWebSocket";

export function Send(socket: WebRtcWebSocket, data: VoicePayload) {
	if (process.env.WRTC_WS_VERBOSE) console.log(`[WebRTC] Outgoing message: ${JSON.stringify(data)}`);

	let buffer: Buffer | string;
	if (socket.encoding === "json") buffer = JSON.stringify(data);
	else return;

	return new Promise((res, rej) => {
		if (socket.rawSocket.readyState !== 1) {
			socket.rawSocket.close();
			return;
		}

		socket.rawSocket.send(buffer, (err?: Error) => {
			if (err) return rej(err);
			return res(null);
		});
	});
}
