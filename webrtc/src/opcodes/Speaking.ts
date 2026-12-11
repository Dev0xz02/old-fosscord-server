import { mediaServer, VoiceOPCodes, VoicePayload, WebRtcWebSocket, Send } from "../util";

// {"speaking":1,"delay":5,"ssrc":2805246727}

export async function onSpeaking(this: WebRtcWebSocket, data: VoicePayload) {
    if (!this.webRtcClient) return;

    await Promise.all(
        Array.from(mediaServer.getClientsForRtcServer<any>(this.webRtcClient.voiceRoomId)).map((client) => {
            if (client.user_id === this.user_id) return Promise.resolve();

            const ssrc = client.getOutgoingStreamSSRCsForUser ? client.getOutgoingStreamSSRCsForUser(this.user_id) : {};
            const audioSSRC = ssrc?.audio_ssrc || data.d?.ssrc || 0;
            const speakingFlag = (data.d?.speaking === true || data.d?.speaking === 1) ? 1 : 0;
            const delay = typeof data.d?.delay === "number" ? data.d.delay : 0;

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
