import { getPermission, listenEvent, Member, Role } from "@fosscord/util";
import { LazyRequest } from "../schema/LazyRequest";
import { Send } from "../util/Send";
import { OPCODES } from "../util/Constants";
import { WebSocket, Payload, handlePresenceUpdate } from "@fosscord/gateway";
import { check } from "./instanceOf";
import "missing-native-js-functions";
import { getRepository } from "typeorm";

async function getMembers(guild_id: string, channel_id: string, range: [number, number]) {
        if (!Array.isArray(range) || range.length !== 2) {
                throw new Error("range is not a valid array");
        }

        const rawMembers = await getRepository(Member)
                .createQueryBuilder("member")
                .where("member.guild_id = :guild_id", { guild_id })
                .leftJoinAndSelect("member.roles", "role")
                .leftJoinAndSelect("member.user", "user")
                .leftJoinAndSelect("user.sessions", "session")
                .addSelect(
                        "CASE WHEN session.status = 'offline' OR session.status = 'invisible' OR session.status IS NULL THEN 0 ELSE 1 END",
                        "_status"
                )
                .orderBy("role.position", "DESC")
                .addOrderBy("_status", "DESC")
                .addOrderBy("user.username", "ASC")
                .offset(Number(range[0]) || 0)
                .limit(Number(range[1]) || 100)
                .getMany();

        // Filter members who actually have VIEW_CHANNEL permission on this channel
        const members: Member[] = [];
        for (const m of rawMembers) {
                try {
                        const perm = await getPermission(m.id, guild_id, channel_id);
                        if (perm.has("VIEW_CHANNEL")) {
                                members.push(m);
                        }
                } catch (e) {
                        members.push(m);
                }
        }

        const isOnline = (m: Member) => {
                const s = m.user?.sessions?.first();
                return s && s.status !== "offline" && s.status !== "invisible";
        };

        let onlineMembers = members.filter(isOnline);
        const offlineMembers = members.filter((m) => !isOnline(m));

        const groups = [] as any[];
        const items = [] as any[];

        const member_roles = onlineMembers
                .map((m) => m.roles)
                .flat()
                .filter((r: Role) => r.hoist || r.id === guild_id)
                .unique((r: Role) => r.id);

        for (const role of member_roles) {
                // @ts-ignore
                const [role_members, other_members] = partition(onlineMembers, (m: Member) =>
                        m.roles.find((r) => r.id === role.id)
                );
                if (role_members.length === 0) continue;

                const group = {
                        count: role_members.length,
                        id: role.id === guild_id ? "online" : role.id,
                };

                items.push({ group });
                groups.push(group);

                for (const member of role_members) {
                        const roles = member.roles
                                .filter((x: Role) => x.id !== guild_id)
                                .map((x: Role) => x.id);

                        const session = member.user.sessions.first();
                        const status = session?.status === "invisible" || !session?.status ? "offline" : session.status;

                        items.push({
                                member: {
                                        ...member,
                                        roles,
                                        user: { ...member.user, sessions: undefined },
                                        presence: {
                                                status,
                                                activities: status === "offline" ? [] : (session?.activities || []),
                                                user: { id: member.user.id },
                                        },
                                },
                        });
                }
                onlineMembers = other_members;
        }

        // Remaining online members without hoisted roles
        if (onlineMembers.length > 0) {
                const group = { count: onlineMembers.length, id: "online" };
                items.push({ group });
                groups.push(group);
                for (const member of onlineMembers) {
                        const roles = member.roles.filter((x: Role) => x.id !== guild_id).map((x: Role) => x.id);
                        const session = member.user.sessions.first();
                        items.push({
                                member: {
                                        ...member,
                                        roles,
                                        user: { ...member.user, sessions: undefined },
                                        presence: {
                                                status: session?.status || "online",
                                                activities: session?.activities || [],
                                                user: { id: member.user.id },
                                        },
                                },
                        });
                }
        }

        // Offline / invisible members group
        if (offlineMembers.length > 0) {
                const group = { count: offlineMembers.length, id: "offline" };
                items.push({ group });
                groups.push(group);
                for (const member of offlineMembers) {
                        const roles = member.roles.filter((x: Role) => x.id !== guild_id).map((x: Role) => x.id);
                        items.push({
                                member: {
                                        ...member,
                                        roles,
                                        user: { ...member.user, sessions: undefined },
                                        presence: {
                                                status: "offline",
                                                activities: [],
                                                user: { id: member.user.id },
                                        },
                                },
                        });
                }
        }

        return {
                items,
                groups,
                range,
                onlineCount: members.length - offlineMembers.length,
                members: items.map((x) => x.member).filter((x) => x),
        };
}

export async function onLazyRequest(this: WebSocket, { d }: Payload) {
        check.call(this, LazyRequest, d);
        const { guild_id, typing, channels, activities } = d as LazyRequest;

        const channel_id = Object.keys(channels || {}).first();
        if (!channel_id) return;

        const permissions = await getPermission(this.user_id, guild_id, channel_id);
        permissions.hasThrow("VIEW_CHANNEL");

        const ranges = channels![channel_id];
        if (!Array.isArray(ranges)) throw new Error("Not a valid Array");

        const member_count = await Member.count({ guild_id });
        const ops = await Promise.all(ranges.map((x) => getMembers(guild_id, channel_id, x)));
        const online_count = ops.reduce((acc, op) => acc + op.onlineCount, 0);

        ops.forEach((op) => {
                op.members.forEach(async (member) => {
                        if (this.events[member.user.id]) return;
                        if (this.member_events[member.user.id]) return;
                        this.member_events[member.user.id] = await listenEvent(
                                member.user.id,
                                handlePresenceUpdate.bind(this),
                                this.listen_options
                        );
                });
        });

        return Send(this, {
                op: OPCODES.Dispatch,
                s: this.sequence++,
                t: "GUILD_MEMBER_LIST_UPDATE",
                d: {
                        ops: ops.map((x) => ({
                                items: x.items,
                                op: "SYNC",
                                range: x.range,
                        })),
                        online_count,
                        member_count,
                        id: "everyone",
                        guild_id,
                        groups: ops
                                .map((x) => x.groups)
                                .flat()
                                .unique(),
                },
        });
}

function partition<T>(array: T[], isValid: Function) {
        // @ts-ignore
        return array.reduce(
                // @ts-ignore
                ([pass, fail], elem) => {
                        return isValid(elem)
                                ? [[...pass, elem], fail]
                                : [pass, [...fail, elem]];
                },
                [[], []]
        );
}
