import { WebSocket, Payload } from "@fosscord/gateway";

export async function onStreamPing(this: WebSocket, { d }: Payload) {
        // Stream keepalive heartbeat - prevents stream timeout
}
