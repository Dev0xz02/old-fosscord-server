import { WebSocket, Payload } from "@fosscord/gateway";
import { Send } from "../util/Send";
import { OPCODES } from "../util/Constants";

export async function onVoiceServerPing(this: WebSocket, { d }: Payload) {
        await Send(this, {
                op: OPCODES.Voice_Server_Ping,
                d: d ?? null,
        });
}
