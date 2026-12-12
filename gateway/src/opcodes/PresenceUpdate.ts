import { WebSocket, Payload } from "@fosscord/gateway";
import { emitEvent, PresenceUpdateEvent, Session, User } from "@fosscord/util";
import { ActivitySchema } from "../schema/Activity";
import { check } from "./instanceOf";

export async function onPresenceUpdate(this: WebSocket, { d }: Payload) {
        check.call(this, ActivitySchema, d);
        const presence = d as ActivitySchema;

        await Session.update(
                { session_id: this.session_id },
                { status: presence.status, activities: presence.activities }
        );

        const sessions = await Session.find({ where: { user_id: this.user_id } });
        const client_status: { desktop?: string; mobile?: string; web?: string } = {};

        for (const s of sessions) {
                const client = s.client_info?.client?.toLowerCase() || "";
                const os = s.client_info?.os?.toLowerCase() || "";
                if (client.includes("mobile") || os.includes("android") || os.includes("ios")) {
                        client_status.mobile = s.status;
                } else if (client.includes("desktop") || client.includes("electron") || client.includes("discord")) {
                        client_status.desktop = s.status;
                } else {
                        client_status.web = s.status;
                }
        }

        if (Object.keys(client_status).length === 0) {
                client_status.desktop = presence.status;
        }

        await emitEvent({
                event: "PRESENCE_UPDATE",
                user_id: this.user_id,
                data: {
                        user: await User.getPublicUser(this.user_id),
                        activities: presence.activities,
                        client_status,
                        status: presence.status,
                },
        } as PresenceUpdateEvent);
}
