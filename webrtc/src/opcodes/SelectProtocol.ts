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

	// Clean SDP: strip transport-cc so Chromium uses REMB, and inject 4Mbps bit budget
	let cleanSdp = (response.sdp || "")
		.replace(/a=rtcp-fb:\d+ transport-cc[\r\n]+/g, "")
		.replace(/a=extmap:\d+ http:\/\/www\.ietf\.org\/id\/draft-holmer-rmcat-transport-wide-cc-extensions-01[\r\n]+/g, "");

	if (cleanSdp.includes("m=video")) {
		cleanSdp = cleanSdp.replace(/(m=video[^\r\n]*[\r\n]+)/, "$1b=AS:4000\r\nb=TIAS:4000000\r\n");
	}

	await Send(this, {
		op: VoiceOPCodes.SESSION_DESCRIPTION,
		d: {
			video_codec: response.selectedVideoCodec,
			sdp: cleanSdp,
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
