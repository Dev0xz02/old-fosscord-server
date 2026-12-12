import { VoiceState } from "@fosscord/util";
import {
        CLOSECODES,
        mediaServer,
        Send,
        VoiceOPCodes,
        VoicePayload,
        WebRtcWebSocket,
} from "../util";

export async function onResume(this: WebRtcWebSocket, data: VoicePayload) {
        clearTimeout(this.readyTimeout);

        const { server_id, session_id, token } = data.d || {};
        if (!server_id || !session_id || !token) {
                return this.rawSocket.close(CLOSECODES.Bad_request, "Invalid resume payload");
        }

        const isTokenStream = token.endsWith("_stream");
        const lookupToken = isTokenStream ? token.slice(0, -"_stream".length) : token;

        const voiceState = await VoiceState.findOne({
                where: [
                        { guild_id: server_id, token: lookupToken, session_id },
                        { channel_id: server_id, token: lookupToken, session_id },
                ],
        });

        if (!voiceState) {
                console.log(`[WebRTC Resume] No voice state found for session ${session_id}, invalidating`);
                return this.rawSocket.close(CLOSECODES.Session_no_longer_valid);
        }

        const voiceRoomId = isTokenStream ? `${server_id}-${voiceState.user_id}` : server_id;
        const clients = mediaServer.getClientsForRtcServer<WebRtcWebSocket>(voiceRoomId);

        let existingClient: any = undefined;
        for (const client of clients) {
                if (client.user_id === voiceState.user_id) {
                        existingClient = client;
                        break;
                }
        }

        if (!existingClient) {
                console.log(`[WebRTC Resume] Existing SFU peer not found for user ${voiceState.user_id}, requiring IDENTIFY`);
                return this.rawSocket.close(CLOSECODES.Session_no_longer_valid);
        }

        this.user_id = voiceState.user_id;
        this.session_id = session_id;
        this.type = voiceState.guild_id === server_id ? "guild-voice" : "dm-voice";
        this.webRtcClient = existingClient;
        existingClient.websocket = this;

        console.log(`[WebRTC Resume] Successfully resumed session for user ${this.user_id}`);

        await Send(this, {
                op: VoiceOPCodes.RESUMED,
                d: null,
        });
}
