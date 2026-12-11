import { VoiceState } from "@fosscord/util";
import { SSRCs } from "@spacebarchat/spacebar-webrtc-types";
import {
	generateSsrc,
	mediaServer,
	Send,
	validateSchema,
	VoiceIdentifySchema,
	VoiceOPCodes,
	VoicePayload,
	WebRtcWebSocket,
	CLOSECODES,
} from "../util";
import { subscribeToProducers } from "./Video";

export async function onIdentify(this: WebRtcWebSocket, data: VoicePayload) {
	clearTimeout(this.readyTimeout);
	const { server_id, user_id, session_id, token, streams } = validateSchema(
		"VoiceIdentifySchema",
		data.d
	) as VoiceIdentifySchema;

	let type: "guild-voice" | "dm-voice" | "stream" = "guild-voice";
	let authenticated = false;

	const isTokenStream = token.endsWith("_stream");
	const lookupToken = isTokenStream ? token.slice(0, -"_stream".length) : token;
	const voiceState = await VoiceState.findOne({
		where: [
			{ guild_id: server_id, user_id, token: lookupToken, session_id },
			{ channel_id: server_id, user_id, token: lookupToken, session_id },
		],
	});

	if (voiceState) {
		type = voiceState.guild_id === server_id ? "guild-voice" : "dm-voice";
		authenticated = true;
	}
	// TODO: add Go Live StreamSession lookup when Stream/StreamSession entities are ported

	if (!authenticated || !voiceState) return this.rawSocket.close(CLOSECODES.Authentication_failed);

	this.user_id = user_id;
	this.session_id = session_id;
	this.type = type;

	const isStream = isTokenStream || (Array.isArray(streams) && streams.some((s: any) => s.type === "screen"));
        if (isStream) type = "stream";
        const voiceRoomId = isStream ? `${voiceState.channel_id}_stream` : voiceState.channel_id;
	try {
		this.webRtcClient = await mediaServer.join(voiceRoomId, this.user_id, this, type);
	} catch (e) {
		console.error("[WebRTC] mediaServer.join error:", e);
		return this.rawSocket.close(CLOSECODES.WebRTC_crashed);
	}

	this.rawSocket.once("close", () => {
		mediaServer.onClientClose(this.webRtcClient!);
	});

	this.webRtcClient.emitter.once("connected", async () => {
		await subscribeToProducers.call(this);
	});

	const generatedSsrc: SSRCs = {
		audio_ssrc: generateSsrc(),
		video_ssrc: generateSsrc(),
		rtx_ssrc: generateSsrc(),
	};
        this.webRtcClient.initIncomingSSRCs(isStream ? {} : { audio_ssrc: generatedSsrc.audio_ssrc });

	await Send(this, {
		op: VoiceOPCodes.READY,
		d: {
			ssrc: generatedSsrc.audio_ssrc,
			port: mediaServer.port,
			modes: [
				"aead_aes256_gcm_rtpsize",
				"aead_aes256_gcm",
				"aead_xchacha20_poly1305_rtpsize",
				"xsalsa20_poly1305_lite_rtpsize",
				"xsalsa20_poly1305_lite",
				"xsalsa20_poly1305_suffix",
				"xsalsa20_poly1305",
			],
			ip: mediaServer.ip,
			experiments: [],
			streams: streams?.map((x) => ({
				...x,
				ssrc: generatedSsrc.video_ssrc,
				rtx_ssrc: generatedSsrc.rtx_ssrc,
				type: "video",
			})),
		},
	});
}
