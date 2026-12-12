import { mediaServer, Send, VoiceOPCodes, VoicePayload, WebRtcWebSocket } from "../util";

export async function onClientDisconnect(this: WebRtcWebSocket, payload: VoicePayload) {
        console.log(`[WebRTC] Client disconnect requested for user ${this.user_id}`);
        const targetUserId = payload?.d?.user_id || this.user_id;

        if (this.webRtcClient && mediaServer) {
                const { voiceRoomId } = this.webRtcClient;
                const connectedClients = mediaServer.getClientsForRtcServer<WebRtcWebSocket>(voiceRoomId);

                for (const client of connectedClients) {
                        if (client.user_id === targetUserId) continue;
                        try {
                                await Send(client.websocket, {
                                        op: VoiceOPCodes.CLIENT_DISCONNECT,
                                        d: { user_id: targetUserId },
                                });
                        } catch (err) {
                                console.error(`[WebRTC] Failed to send CLIENT_DISCONNECT to client ${client.user_id}:`, err);
                        }
                }

                try {
                        mediaServer.onClientClose(this.webRtcClient);
                } catch (e) {
                        console.error(`[WebRTC] Error calling mediaServer.onClientClose:`, e);
                }
                this.webRtcClient = undefined;
        }

        try {
                this.rawSocket.close(1000, "Client Disconnected");
        } catch (e) {}
}
