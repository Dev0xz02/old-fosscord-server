import { mediaServer, VoiceOPCodes, VoicePayload, WebRtcWebSocket, Send } from "../util";

// {"speaking":1,"delay":5,"ssrc":2805246727}

export async function onSpeaking(this: WebRtcWebSocket, data: VoicePayload) {
    if (!this.webRtcClient) return;

    const speakingFlag = typeof data.d?.speaking === "number"
        ? data.d.speaking
        : (data.d?.speaking ? 1 : 0);
    const delay = typeof data.d?.delay === "number" ? data.d.delay : 0;

    await Promise.all(
        Array.from(mediaServer.getClientsForRtcServer<any>(this.webRtcClient.voiceRoomId)).map(async (client) => {
            if (client.user_id === this.user_id) return;

            if (client.isSubscribedToTrack && !client.isSubscribedToTrack(this.user_id, "audio") && this.webRtcClient!.isProducingAudio()) {
                try {
                    await client.subscribeToTrack(this.user_id, "audio");
                    const updatedSsrc = client.getOutgoingStreamSSRCsForUser(this.user_id);
                    if (updatedSsrc?.audio_ssrc) {
                        await Send(client.websocket, {
                            op: VoiceOPCodes.VIDEO,
                            d: {
                                user_id: this.user_id,
                                audio_ssrc: updatedSsrc.audio_ssrc,
                                video_ssrc: updatedSsrc.video_ssrc ?? 0,
                                rtx_ssrc: updatedSsrc.rtx_ssrc ?? 0,
                                streams: [],
                            },
                        });
                    }
                } catch (e) {}
            }

            const ssrc = client.getOutgoingStreamSSRCsForUser ? client.getOutgoingStreamSSRCsForUser(this.user_id) : {};
            const audioSSRC = ssrc?.audio_ssrc || data.d?.ssrc || 0;

            console.log(`[Speaking] user ${this.user_id} speaking=${speakingFlag} delay=${delay} -> target=${client.user_id} ssrc=${audioSSRC}`);

            return Send(client.websocket, {
                op: VoiceOPCodes.SPEAKING,
                d: {
                    user_id: this.user_id,
                    speaking: speakingFlag,
                    delay: delay,
                    ssrc: audioSSRC,
                },
            });
        }),
    );
}
