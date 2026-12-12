import { addStreamSubscriber, pausedStreams } from "./StreamSetPaused";
import { WebSocket, Payload } from "@fosscord/gateway";
import { Send } from "../util/Send";
import { Config, VoiceState } from "@fosscord/util";

// Opcode 20: STREAM_WATCH
export async function onStreamWatch(this: WebSocket, { d }: Payload) {
    const streamKey = d?.stream_key || "";
    const parts = streamKey.split(":");
    const guildId = parts[1];
    const channelId = parts[2];

    const voiceState = await VoiceState.findOne({ where: { user_id: this.user_id } });
    if (!voiceState || !channelId) return;

    const regions = Config.get().regions;
    const endpoint = regions.available[0]?.endpoint || `${process.env.WRTC_PUBLIC_IP || "192.168.1.2"}:2004`;

    console.log(`[Gateway] User ${this.user_id} watching stream ${streamKey}`);
    addStreamSubscriber(streamKey, this);

    await Send(this, {
        op: 0,
        t: "STREAM_CREATE",
        s: this.sequence++,
        d: {
            stream_key: streamKey,
            region: regions.available[0]?.id || "fosscord",
            viewer_ids: [this.user_id],
            paused: pausedStreams.get(streamKey) ?? false,
            rtc_server_id: guildId || channelId,
        },
    });

    await Send(this, {
        op: 0,
        t: "STREAM_SERVER_UPDATE",
        s: this.sequence++,
        d: {
            stream_key: streamKey,
            endpoint: endpoint,
            token: `${voiceState.token}_stream`,
        },
    });
}
