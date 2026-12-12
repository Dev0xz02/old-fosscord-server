import { addStreamSubscriber } from "./StreamSetPaused";
import { WebSocket, Payload } from "@fosscord/gateway";
import { Send } from "../util/Send";
import { Config, emitEvent, Member, VoiceState, VoiceStateUpdateEvent } from "@fosscord/util";

// Opcode 18: STREAM_CREATE
export async function onStreamCreate(this: WebSocket, { d }: Payload) {
    const streamKey = `guild:${d.guild_id}:${d.channel_id}:${this.user_id}`;
    const regions = Config.get().regions;
    const endpoint = regions.available[0]?.endpoint || `${process.env.WRTC_PUBLIC_IP || "192.168.1.2"}:2004`;

    const voiceState = await VoiceState.findOne({ where: { user_id: this.user_id } });
    if (!voiceState) {
        console.error(`[Gateway] StreamCreate: no VoiceState for user ${this.user_id}`);
        return;
    }

    console.log(`[Gateway] Creating stream: ${streamKey} for user ${this.user_id}`);
    addStreamSubscriber(streamKey, this);

    // 1. Send STREAM_CREATE & STREAM_SERVER_UPDATE ONLY to the streamer
    await Send(this, {
        op: 0,
        t: "STREAM_CREATE",
        s: this.sequence++,
        d: {
            stream_key: streamKey,
            region: regions.available[0]?.id || "fosscord",
            viewer_ids: [],
            paused: false,
            rtc_server_id: d.guild_id || d.channel_id,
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

    // 2. Broadcast VOICE_STATE_UPDATE (self_stream: true) so others see the LIVE badge & Watch Stream button
    voiceState.self_stream = true;
    await voiceState.save();
    if (voiceState.guild_id) {
        try {
            voiceState.member = await Member.findOneOrFail({
                where: { id: voiceState.user_id, guild_id: voiceState.guild_id },
                relations: ["user", "roles"],
            });
        } catch (e) {}
    }
    const { id, token, ...vsData } = voiceState as any;
    if (vsData.member && Array.isArray(vsData.member.roles)) {
        vsData.member = { ...vsData.member, roles: vsData.member.roles.map((r: any) => r.id || r) };
    }
    await emitEvent({
        event: "VOICE_STATE_UPDATE",
        data: vsData,
        guild_id: voiceState.guild_id,
    } as VoiceStateUpdateEvent);
}
