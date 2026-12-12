import { WebSocket, Payload } from "@fosscord/gateway";
import { Send } from "../util/Send";
import { OPCODES, CLOSECODES } from "../util/Constants";
import { checkToken, Config, Session } from "@fosscord/util";
import { setupListener } from "../listener/listener";

export async function onResume(this: WebSocket, data: Payload) {
        clearTimeout(this.readyTimeout);

        const { token, session_id, seq } = data.d || {};
        if (!token || !session_id) {
                await Send(this, {
                        op: OPCODES.Invalid_Session,
                        d: false,
                });
                return this.close(CLOSECODES.Invalid_session);
        }

        try {
                const config = Config.get();
                if (!config?.security?.jwtSecret) {
                        return this.close(CLOSECODES.Try_again_later);
                }
                const { decoded } = await checkToken(token, config.security.jwtSecret);
                this.user_id = decoded.id;
        } catch (e) {
                console.error("[Gateway Resume] Invalid token for resume:", e);
                await Send(this, {
                        op: OPCODES.Invalid_Session,
                        d: false,
                });
                return this.close(CLOSECODES.Authentication_failed);
        }

        const session = await Session.findOne({
                where: { session_id, user_id: this.user_id },
        });

        if (!session) {
                console.log(`[Gateway Resume] Session ${session_id} not found for user ${this.user_id}`);
                await Send(this, {
                        op: OPCODES.Invalid_Session,
                        d: false,
                });
                return this.close(CLOSECODES.Invalid_session);
        }

        this.session_id = session_id;
        this.sequence = typeof seq === "number" ? seq : (this.sequence || 0);

        await Send(this, {
                op: OPCODES.Dispatch,
                t: "RESUMED",
                s: this.sequence++,
                d: null,
        });

        await setupListener.call(this);

        console.log(`[Gateway Resume] Successfully resumed session ${session_id} for user ${this.user_id}`);
}
