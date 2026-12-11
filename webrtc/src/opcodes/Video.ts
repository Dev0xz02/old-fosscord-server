import type { WebRtcClient } from "@spacebarchat/spacebar-webrtc-types";
import {
	mediaServer,
	Send,
	validateSchema,
	VoiceOPCodes,
	VoicePayload,
	VoiceVideoSchema,
	WebRtcWebSocket,
} from "../util";

export async function onVideo(this: WebRtcWebSocket, payload: VoicePayload) {
	if (!this.webRtcClient) return;

	const { voiceRoomId } = this.webRtcClient;
	const d = validateSchema("VoiceVideoSchema", payload.d) as VoiceVideoSchema;

	// TODO: verify Go Live stream ownership when Stream entity is ported

	const stream = d.streams?.find((element) => element.active);
	const clientsThatNeedUpdate = new Set<WebRtcClient<WebRtcWebSocket>>();
	const wantsToProduceAudio = d.audio_ssrc !== 0;
	const wantsToProduceVideo = d.video_ssrc !== 0 && !!stream?.active;

	if (!this.webRtcClient.webrtcConnected) {
		if (wantsToProduceAudio) {
			try {
				await Promise.race([
					new Promise<void>((resolve) => {
						this.webRtcClient?.emitter.once("connected", () => resolve());
					}),
					new Promise<void>((resolve, reject) => {
						setTimeout(() => {
							if (this.webRtcClient?.webrtcConnected) resolve();
							else reject();
						}, 3000);
					}),
				]);
			} catch (e) {
				return;
			}
		} else return;
	}

	await Send(this, { op: VoiceOPCodes.MEDIA_SINK_WANTS, d: { any: 100 } });

	if (!wantsToProduceAudio && this.webRtcClient.isProducingAudio()) {
		this.webRtcClient.stopPublishingTrack("audio");
	}

	if (!wantsToProduceVideo && this.webRtcClient.isProducingVideo()) {
		this.webRtcClient.stopPublishingTrack("video");
	}

	if (wantsToProduceAudio) {
		if (!this.webRtcClient!.isProducingAudio()) {
			console.log(`[${this.user_id}] publishing new audio track ssrc:${d.audio_ssrc}`);
			await this.webRtcClient.publishTrack("audio", {
				audio_ssrc: d.audio_ssrc,
			});
		}

		for (const client of mediaServer.getClientsForRtcServer<WebRtcWebSocket>(voiceRoomId)) {
			if (client.user_id === this.user_id) continue;

			if (!client.isSubscribedToTrack(this.user_id, "audio")) {
				console.log(`[${client.user_id}] subscribing to audio track ssrcs: ${d.audio_ssrc}`);
				await client.subscribeToTrack(this.webRtcClient.user_id, "audio");
				clientsThatNeedUpdate.add(client);
			}
		}
	}

	if (wantsToProduceVideo) {
		this.webRtcClient!.videoStream = { ...stream, type: "video" } as any;
		if (!this.webRtcClient!.isProducingVideo()) {
			console.log(`[${this.user_id}] publishing new video track ssrc:${d.video_ssrc}`);
			await this.webRtcClient.publishTrack("video", {
				video_ssrc: d.video_ssrc,
				rtx_ssrc: d.rtx_ssrc,
			});
		}

		for (const client of mediaServer.getClientsForRtcServer<WebRtcWebSocket>(voiceRoomId)) {
			if (client.user_id === this.user_id) continue;

			if (!client.isSubscribedToTrack(this.user_id, "video")) {
				console.log(`[${client.user_id}] subscribing to video track ssrc: ${d.video_ssrc}`);
				await client.subscribeToTrack(this.webRtcClient.user_id, "video");
				clientsThatNeedUpdate.add(client);
			}
		}
	}

	await Promise.all(
		Array.from(clientsThatNeedUpdate).map((client) => {
			const ssrcs = client.getOutgoingStreamSSRCsForUser(this.user_id);

			return Send(client.websocket, {
				op: VoiceOPCodes.VIDEO,
				d: {
					user_id: this.user_id,
					audio_ssrc: ssrcs.audio_ssrc ?? this.webRtcClient!.getIncomingStreamSSRCs().audio_ssrc,
					video_ssrc: ssrcs.video_ssrc ?? 0,
					rtx_ssrc: ssrcs.rtx_ssrc ?? 0,
					streams: d.streams?.map((x) => ({
						...x,
						ssrc: ssrcs.video_ssrc ?? 0,
						rtx_ssrc: ssrcs.rtx_ssrc ?? 0,
						type: "video",
					})),
				} as VoiceVideoSchema,
			});
		})
	);
}

export async function subscribeToProducers(this: WebRtcWebSocket): Promise<void> {
	if (!this.webRtcClient || !this.webRtcClient.webrtcConnected) return;

	const clients = mediaServer.getClientsForRtcServer<WebRtcWebSocket>(this.webRtcClient.voiceRoomId);

	await Promise.all(
		Array.from(clients).map(async (client) => {
			let needsUpdate = false;
			if (client.user_id === this.user_id) return;

			if (client.isProducingAudio() && !this.webRtcClient!.isSubscribedToTrack(client.user_id, "audio")) {
				await this.webRtcClient!.subscribeToTrack(client.user_id, "audio");
				needsUpdate = true;
			}

			if (client.isProducingVideo() && !this.webRtcClient!.isSubscribedToTrack(client.user_id, "video")) {
				await this.webRtcClient!.subscribeToTrack(client.user_id, "video");
				needsUpdate = true;
			}

			if (!needsUpdate) return;

			const ssrcs = this.webRtcClient!.getOutgoingStreamSSRCsForUser(client.user_id);

			await Send(this, {
				op: VoiceOPCodes.VIDEO,
				d: {
					user_id: client.user_id,
					audio_ssrc: ssrcs.audio_ssrc ?? client.getIncomingStreamSSRCs().audio_ssrc,
					video_ssrc: ssrcs.video_ssrc ?? 0,
					rtx_ssrc: ssrcs.rtx_ssrc ?? 0,
					streams: [
						client.videoStream ?? {
							type: "video",
							rid: "100",
							ssrc: ssrcs.video_ssrc ?? 0,
							active: client.isProducingVideo(),
							quality: 100,
							rtx_ssrc: ssrcs.rtx_ssrc ?? 0,
							max_bitrate: 2500000,
							max_framerate: 20,
							max_resolution: {
								type: "fixed",
								width: 1280,
								height: 720,
							},
						},
					],
				} as VoiceVideoSchema,
			});
		})
	);
}
