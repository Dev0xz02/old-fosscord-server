import { onVoiceServerPing } from "./VoiceServerPing";
import { onStreamPing } from "./StreamPing";
import { onStreamSetPaused } from "./StreamSetPaused";
import { WebSocket, Payload } from "@fosscord/gateway";
import { onHeartbeat } from "./Heartbeat";
import { onIdentify } from "./Identify";
import { onLazyRequest } from "./LazyRequest";
import { onPresenceUpdate } from "./PresenceUpdate";
import { onRequestGuildMembers } from "./RequestGuildMembers";
import { onResume } from "./Resume";
import { onVoiceStateUpdate } from "./VoiceStateUpdate";
import { onStreamCreate } from "./StreamCreate";
import { onStreamDelete } from "./StreamDelete";
import { onStreamWatch } from "./StreamWatch";

export type OPCodeHandler = (this: WebSocket, data: Payload) => any;

export default {
        1: onHeartbeat,
        2: onIdentify,
        3: onPresenceUpdate,
        4: onVoiceStateUpdate,
        5: onVoiceServerPing,
        6: onResume,
        // 7: Reconnect
        8: onRequestGuildMembers,
        // 9: Invalid Session
        // 10: Hello
        // 13: Dm_update
        14: onLazyRequest,
        18: onStreamCreate,
        19: onStreamDelete,
        20: onStreamWatch,
        21: onStreamPing,
        22: onStreamSetPaused,
};
