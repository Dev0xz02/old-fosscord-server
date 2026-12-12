
async function getChannelBitrate(voiceRoomId: string): Promise<number> {
    try {
        const rawId = voiceRoomId.includes("-") ? voiceRoomId.split("-")[0] : voiceRoomId;
        const channel = await Channel.findOne({ where: [{ id: rawId }, { id: voiceRoomId }] });
        if (channel && channel.bitrate) return channel.bitrate;
    } catch (e) {}
    return 2500000;
}
import { Channel } from "@fosscord/util";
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

function safeAudioSsrc(userId: string, ssrc?: number): number {
        if (ssrc && ssrc !== 0) return ssrc;
        return (parseInt(userId.slice(-8), 10) & 0x7fffffff) || 1001;
}

const pendingSubs = new Set<string>();
async function safeSubscribe(subscriber: any, publisherUserId: string, type: "audio" | "video") {
        const key = `${subscriber.uniqueId || subscriber.user_id}_${publisherUserId}_${type}`;
        if (subscriber.isSubscribedToTrack(publisherUserId, type) || pendingSubs.has(key)) return false;
        pendingSubs.add(key);
        try {
                await subscriber.subscribeToTrack(publisherUserId, type);
                return true;
        } finally {
                pendingSubs.delete(key);
        }
}

export async function onVideo(this: WebRtcWebSocket, payload: VoicePayload) {
        if (!this.webRtcClient) return;

        const { voiceRoomId } = this.webRtcClient;
        const d = validateSchema("VoiceVideoSchema", payload.d) as VoiceVideoSchema;

        console.log("[WebRTC] VIDEO payload:", JSON.stringify(d));
        const stream = d.streams?.find((element) => element.active || (element.ssrc && element.ssrc !== 0)) || d.streams?.[0];
        const clientsThatNeedUpdate = new Set<WebRtcClient<WebRtcWebSocket>>();
        const targetBitrate = await getChannelBitrate(voiceRoomId);
        const wantsToProduceAudio = d.audio_ssrc !== 0;

        const videoSSRC = d.video_ssrc || stream?.ssrc || 0;
        const rtxSSRC = d.rtx_ssrc || stream?.rtx_ssrc || 0;
        const wantsToProduceVideo = videoSSRC > 100;

        if (!this.webRtcClient.webrtcConnected) {
                if (wantsToProduceAudio || wantsToProduceVideo) {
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

        const sinkWants: Record<string, number> = { any: 100 };
        if (videoSSRC !== 0) sinkWants[String(videoSSRC)] = 100;
        await Send(this, { op: VoiceOPCodes.MEDIA_SINK_WANTS, d: sinkWants });

        if (!wantsToProduceVideo && this.webRtcClient.isProducingVideo()) {
                this.webRtcClient.stopPublishingTrack("video");
                this.webRtcClient.videoStream = undefined;
                for (const client of mediaServer.getClientsForRtcServer<any>(voiceRoomId)) {
                        if (client.user_id === this.user_id) continue;
                        if (client.isSubscribedToTrack(this.user_id, "video")) {
                                try {
                                        client.unSubscribeFromTrack(this.user_id, "video");
                                } catch (e) {}
                        }
                        await Send(client.websocket, {
                                op: VoiceOPCodes.VIDEO,
                                d: {
                                        user_id: this.user_id,
                                        audio_ssrc: safeAudioSsrc(this.user_id, client.getOutgoingStreamSSRCsForUser(this.user_id)?.audio_ssrc ?? this.webRtcClient.getIncomingStreamSSRCs().audio_ssrc),
                                        video_ssrc: 0,
                                        rtx_ssrc: 0,
                                        streams: [{ type: "video", rid: "100", ssrc: 0, active: false, quality: 100, rtx_ssrc: 0 }],
                                } as VoiceVideoSchema,
                        });
                }
        }

        if (wantsToProduceAudio) {
                if (!this.webRtcClient.isProducingAudio()) {
                        console.log(`[${this.user_id}] publishing new audio track ssrc:${d.audio_ssrc}`);
                        await this.webRtcClient.publishTrack("audio", {
                                audio_ssrc: d.audio_ssrc,
                        });
                }

                for (const client of mediaServer.getClientsForRtcServer<any>(voiceRoomId)) {
                        if (client.user_id === this.user_id) continue;

                        if (!client.isSubscribedToTrack(this.user_id, "audio")) {
                                try {
                                        await client.subscribeToTrack(this.webRtcClient.user_id, "audio");
                                        clientsThatNeedUpdate.add(client);
                                } catch (e) {
                                        console.error(`[WebRTC] Failed to subscribe ${client.user_id} to audio:`, e);
                                }
                        }
                }
        }

        if (wantsToProduceVideo) {
                this.webRtcClient.videoStream = { ...stream, ssrc: videoSSRC, rtx_ssrc: rtxSSRC, active: true, type: "video" } as any;
                const prevVideoSsrc = this.webRtcClient.getIncomingStreamSSRCs().video_ssrc;
                if (!this.webRtcClient.isProducingVideo()) {
                        console.log(`[${this.user_id}] publishing new video track ssrc:${videoSSRC}`);
                        await this.webRtcClient.publishTrack("video", {
                                video_ssrc: videoSSRC,
                                rtx_ssrc: rtxSSRC,
                        });
                } else if (prevVideoSsrc !== videoSSRC) {
                        const cur = this.webRtcClient.getIncomingStreamSSRCs();
                        cur.video_ssrc = videoSSRC;
                        cur.rtx_ssrc = rtxSSRC;
                }

                for (const client of mediaServer.getClientsForRtcServer<any>(voiceRoomId)) {
                        if (client.user_id === this.user_id) continue;

                        if (!client.isSubscribedToTrack(this.user_id, "video")) {
                                try {
                                        console.log(`[${client.user_id}] subscribing to video track ssrc: ${videoSSRC}`);
                                        await safeSubscribe(client, this.webRtcClient.user_id, "video");
                                } catch (e) {
                                        console.error(`[WebRTC] Failed to subscribe ${client.user_id} to video:`, e);
                                }
                        }
                        clientsThatNeedUpdate.add(client);
                }
        }

        await Promise.all(
                Array.from(clientsThatNeedUpdate).map((client) => {
                        const ssrcs = client.getOutgoingStreamSSRCsForUser(this.user_id);

                        return Send(client.websocket, {
                                op: VoiceOPCodes.VIDEO,
                                d: {
                                        user_id: this.user_id,
                                        audio_ssrc: safeAudioSsrc(this.user_id, ssrcs.audio_ssrc ?? this.webRtcClient!.getIncomingStreamSSRCs().audio_ssrc),
                                        video_ssrc: ssrcs.video_ssrc ?? videoSSRC,
                                        rtx_ssrc: ssrcs.rtx_ssrc ?? rtxSSRC,
                                        streams: [
                                                this.webRtcClient!.videoStream ?? {
                                                        type: "video",
                                                        rid: "100",
                                                        ssrc: ssrcs.video_ssrc ?? videoSSRC,
                                                        active: true,
                                                        quality: 100,
                                                        rtx_ssrc: ssrcs.rtx_ssrc ?? rtxSSRC,
                                                        max_bitrate: targetBitrate,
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

export async function subscribeToProducers(this: WebRtcWebSocket): Promise<void> {
        if (!this.webRtcClient || !this.webRtcClient.webrtcConnected) return;

        const clients = mediaServer.getClientsForRtcServer<any>(this.webRtcClient.voiceRoomId);
        const targetBitrate = await getChannelBitrate(this.webRtcClient.voiceRoomId);

        await Promise.all(
                Array.from(clients).map(async (client) => {
                        if (client.user_id === this.user_id) return;

                        // 1. New client subscribes to existing client (audio AND video)
                        let newNeedsUpdate = false;
                        if (client.isProducingAudio() && !this.webRtcClient!.isSubscribedToTrack(client.user_id, "audio")) {
                                try {
                                        await this.webRtcClient!.subscribeToTrack(client.user_id, "audio");
                                        newNeedsUpdate = true;
                                } catch (e) {
                                        console.error(`[WebRTC] Failed to subscribe to audio for ${client.user_id}:`, e);
                                }
                        }
                        if (client.isProducingVideo() && !this.webRtcClient!.isSubscribedToTrack(client.user_id, "video")) {
                                try {
                                        if (await safeSubscribe(this.webRtcClient!, client.user_id, "video")) newNeedsUpdate = true;
                                } catch (e) {
                                        console.error(`[WebRTC] Failed to subscribe to video for ${client.user_id}:`, e);
                                }
                        }
                        if (newNeedsUpdate) {
                                const ssrcs = this.webRtcClient!.getOutgoingStreamSSRCsForUser(client.user_id);
                                console.log(`[WebRTC] Sending VIDEO to ${this.user_id} for ${client.user_id}:`, JSON.stringify(ssrcs));
                                if (ssrcs.video_ssrc) {
                                        await Send(client.websocket, { op: VoiceOPCodes.MEDIA_SINK_WANTS, d: { any: 100, [String(ssrcs.video_ssrc)]: 100 } });
                                }
                                await Send(this, {
                                        op: VoiceOPCodes.VIDEO,
                                        d: {
                                                user_id: client.user_id,
                                                audio_ssrc: safeAudioSsrc(client.user_id, ssrcs.audio_ssrc ?? client.getIncomingStreamSSRCs().audio_ssrc),
                                                video_ssrc: ssrcs.video_ssrc ?? 0,
                                                rtx_ssrc: (ssrcs.rtx_ssrc && ssrcs.rtx_ssrc !== 10) ? ssrcs.rtx_ssrc : 0,
                                                streams: [
                                                        client.videoStream ?? {
                                                                type: "video",
                                                                rid: "100",
                                                                ssrc: ssrcs.video_ssrc ?? 0,
                                                                active: client.isProducingVideo(),
                                                                quality: 100,
                                                                rtx_ssrc: (ssrcs.rtx_ssrc && ssrcs.rtx_ssrc !== 10) ? ssrcs.rtx_ssrc : 0,
                                                                max_bitrate: targetBitrate,
                                                                max_framerate: 20,
                                                                max_resolution: {
                                                                        type: "fixed",
                                                                        width: 1280,
                                                                        height: 720,
                                                                },
                                                        },
                                                ],
                                        },
                                });
                        }

                        // 2. Existing client subscribes to new client (audio AND video)
                        let existingNeedsUpdate = false;
                        if (this.webRtcClient!.isProducingAudio() && !client.isSubscribedToTrack(this.user_id, "audio")) {
                                try {
                                        await client.subscribeToTrack(this.user_id, "audio");
                                        existingNeedsUpdate = true;
                                } catch (e) {
                                        console.error(`[WebRTC] Failed to subscribe existing user ${client.user_id} to audio:`, e);
                                }
                        }
                        if (this.webRtcClient!.isProducingVideo() && !client.isSubscribedToTrack(this.user_id, "video")) {
                                try {
                                        if (await safeSubscribe(client, this.user_id, "video")) existingNeedsUpdate = true;
                                } catch (e) {
                                        console.error(`[WebRTC] Failed to subscribe existing user ${client.user_id} to video:`, e);
                                }
                        }
                        if (existingNeedsUpdate) {
                                const ssrcs = client.getOutgoingStreamSSRCsForUser(this.user_id);
                                await Send(client.websocket, {
                                        op: VoiceOPCodes.VIDEO,
                                        d: {
                                                user_id: this.user_id,
                                                audio_ssrc: safeAudioSsrc(this.user_id, ssrcs.audio_ssrc ?? this.webRtcClient!.getIncomingStreamSSRCs().audio_ssrc),
                                                video_ssrc: ssrcs.video_ssrc ?? 0,
                                                rtx_ssrc: (ssrcs.rtx_ssrc && ssrcs.rtx_ssrc !== 10) ? ssrcs.rtx_ssrc : 0,
                                                streams: [
                                                        this.webRtcClient!.videoStream ?? {
                                                                type: "video",
                                                                rid: "100",
                                                                ssrc: ssrcs.video_ssrc ?? 0,
                                                                active: this.webRtcClient!.isProducingVideo(),
                                                                quality: 100,
                                                                rtx_ssrc: (ssrcs.rtx_ssrc && ssrcs.rtx_ssrc !== 10) ? ssrcs.rtx_ssrc : 0,
                                                                max_bitrate: targetBitrate,
                                                                max_framerate: 20,
                                                                max_resolution: {
                                                                        type: "fixed",
                                                                        width: 1280,
                                                                        height: 720,
                                                                },
                                                        },
                                                ],
                                        },
                                });
                        }
                })
        );
}
