import { WebSocket, Payload } from "@fosscord/gateway";
import { emitEvent } from "@fosscord/util";
import { Send } from "../util/Send";
import { OPCODES } from "../util/Constants";

export const pausedStreams = new Map<string, boolean>();

export async function onStreamSetPaused(this: WebSocket, { d }: Payload) {
        const streamKey = d?.stream_key;
        const paused = !!d?.paused;
        if (!streamKey) return;

        pausedStreams.set(streamKey, paused);

        const parts = streamKey.split(":");
        const guildId = parts[1];

        console.log(`[Gateway] Stream ${streamKey} paused: ${paused}`);

        await emitEvent({
                event: "STREAM_UPDATE",
                data: {
                        stream_key: streamKey,
                        paused,
                },
                guild_id: guildId,
        });

        await Send(this, {
                op: OPCODES.Dispatch,
                t: "STREAM_UPDATE",
                s: this.sequence++,
                d: {
                        stream_key: streamKey,
                        paused,
                },
        });
}
