import { removeStream } from "./StreamSetPaused";
import { WebSocket, Payload } from "@fosscord/gateway";
import { Send } from "../util/Send";
import { emitEvent, Member, VoiceState, VoiceStateUpdateEvent } from "@fosscord/util";

// Opcode 19: STREAM_DELETE
export async function onStreamDelete(this: WebSocket, { d }: Payload) {
    const streamKey = d?.stream_key || "";
    if (streamKey) removeStream(streamKey);
    const parts = streamKey.split(":");
    const guildId = parts[1];
    const streamerId = parts[3];
    const isOwner = streamerId === this.user_id;

    console.log(`[Gateway] StreamDelete: ${streamKey} by ${this.user_id} (isOwner=${isOwner})`);

    const streamDeleteData = {
        stream_key: streamKey,
        unavailable: false,
        reason: isOwner ? "stopped" : "user_requested",
    };

    // Always notify the requester
    await Send(this, {
        op: 0,
        t: "STREAM_DELETE",
        s: this.sequence++,
        d: streamDeleteData,
    });

    // ONLY end the stream for everyone else if the streamer themselves stopped it
    if (!isOwner) return;

    if (guildId) {
        await emitEvent({
            event: "STREAM_DELETE",
            data: streamDeleteData,
            guild_id: guildId,
        } as any);
    }

    const voiceState = await VoiceState.findOne({ where: { user_id: this.user_id } });
    if (voiceState && voiceState.self_stream) {
        voiceState.self_stream = false;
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
}
