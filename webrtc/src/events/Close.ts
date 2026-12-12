import { mediaServer, Send, VoiceOPCodes, WebRtcWebSocket } from "../util";

export async function onClose(socket: WebRtcWebSocket, code: number, reason: Buffer | string) {
	console.log("[WebRTC] closed", code, reason.toString());

	if (socket.user_id && socket.webRtcClient && mediaServer) {
		const { voiceRoomId } = socket.webRtcClient;
		const connectedClients = mediaServer.getClientsForRtcServer<WebRtcWebSocket>(voiceRoomId);

		for (const client of connectedClients) {
			await Send(client.websocket, {
				op: VoiceOPCodes.CLIENT_DISCONNECT,
				d: {
					user_id: socket.user_id,
				},
			});
		}
	}

	try { if (socket.webRtcClient) mediaServer.onClientClose(socket.webRtcClient); } catch (e) {}
        socket.webRtcClient = undefined;
        socket.rawSocket.removeAllListeners();
}
