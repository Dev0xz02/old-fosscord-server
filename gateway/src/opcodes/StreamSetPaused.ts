import { WebSocket, Payload } from "@fosscord/gateway";
import { Config } from "@fosscord/util";
import { Send } from "../util/Send";
import { OPCODES } from "../util/Constants";

export const pausedStreams = new Map<string, boolean>();
export const streamWatchers = new Map<string, Set<WebSocket>>();

export function addStreamSubscriber(streamKey: string, ws: WebSocket) {
        if (!streamWatchers.has(streamKey)) streamWatchers.set(streamKey, new Set());
        streamWatchers.get(streamKey)!.add(ws);
        ws.once("close", () => {
                streamWatchers.get(streamKey)?.delete(ws);
        });
}

export function removeStream(streamKey: string) {
        pausedStreams.delete(streamKey);
        streamWatchers.delete(streamKey);
}

export async function onStreamSetPaused(this: WebSocket, { d }: Payload) {
        const streamKey = d?.stream_key;
        const paused = !!d?.paused;
        if (!streamKey) return;

        pausedStreams.set(streamKey, paused);

        const parts = streamKey.split(":");
        const guildId = parts[1];
        const channelId = parts[2];
        const region = Config.get().regions.available[0]?.id || "fosscord";

        console.log(`[Gateway] Stream ${streamKey} paused: ${paused}`);

        const subscribers = streamWatchers.get(streamKey);
        const targets = new Set<WebSocket>(subscribers ? Array.from(subscribers) : []);
        targets.add(this);

        const viewerIds = Array.from(targets)
                .map((ws) => ws.user_id)
                .filter((id) => id && id !== this.user_id);

        const payloadData = {
                stream_key: streamKey,
                region,
                viewer_ids: viewerIds,
                paused,
                rtc_server_id: guildId || channelId,
        };

        for (const target of targets) {
                if (target.readyState !== 1) continue;
                try {
                        await Send(target, {
                                op: OPCODES.Dispatch,
                                t: "STREAM_UPDATE",
                                s: target.sequence++,
                                d: payloadData,
                        });
                } catch (e) {}
        }
}
