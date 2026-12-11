import {
	mediaServer,
	SelectProtocolSchema,
	Send,
	validateSchema,
	VoiceOPCodes,
	VoicePayload,
	WebRtcWebSocket,
} from "../util";

export async function onSelectProtocol(this: WebRtcWebSocket, payload: VoicePayload) {
	if (!this.webRtcClient) return;

	const data = validateSchema("SelectProtocolSchema", payload.d) as SelectProtocolSchema;

	if (data.protocol !== "webrtc") return this.rawSocket.close(4000, "only webrtc protocol supported currently");

	const response = await mediaServer.onOffer(this.webRtcClient, data.sdp!, data.codecs ?? []);

	await Send(this, {
		op: VoiceOPCodes.SESSION_DESCRIPTION,
		d: {
			video_codec: response.selectedVideoCodec,
			sdp: response.sdp,
			media_session_id: this.session_id,
			audio_codec: "opus",
		},
	});

	const { voiceRoomId } = this.webRtcClient;
	const connectedClients = mediaServer.getClientsForRtcServer<WebRtcWebSocket>(voiceRoomId);
	const clientConnectData = {
		user_ids: Array.from(connectedClients).map((c) => c.user_id),
	};

	for (const client of connectedClients) {
		await Send(client.websocket, {
			op: VoiceOPCodes.CLIENTS_CONNECT,
			d: clientConnectData,
		});
		await Send(this, {
			op: VoiceOPCodes.CLIENT_FLAGS,
			d: {
				user_id: client.user_id,
				flags: 0,
			},
		});
		await Send(this, {
			op: VoiceOPCodes.CLIENT_PLATFORM,
			d: {
				user_id: client.user_id,
				platform: 0,
			},
		});
	}
}
