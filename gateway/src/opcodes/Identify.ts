import { WebSocket, Payload } from "@fosscord/gateway";
import {
	checkToken,
	Intents,
	Member,
	ReadyEventData,
	User,
	Session,
	EVENTEnum,
	Config,
	PublicMember,
	PublicUser,
	PrivateUserProjection,
	ReadState,
	Application,
	emitEvent,
	SessionsReplace,
	PrivateSessionProjection,
	MemberPrivateProjection,
	PresenceUpdateEvent,
	VoiceState,
} from "@fosscord/util";
import { Send } from "../util/Send";
import { CLOSECODES, OPCODES } from "../util/Constants";
import { genSessionId } from "../util/SessionUtils";
import { setupListener } from "../listener/listener";
import { IdentifySchema } from "../schema/Identify";
// import experiments from "./experiments.json";
const experiments: any = [];
import { check } from "./instanceOf";
import { Recipient } from "@fosscord/util";

// TODO: bot sharding
// TODO: check priviliged intents
// TODO: check if already identified

export async function onIdentify(this: WebSocket, data: Payload) {
	clearTimeout(this.readyTimeout);
	check.call(this, IdentifySchema, data.d);

	const identify: IdentifySchema = data.d;

	try {
		const config = Config.get();
		if (!config || !config.security) {
			return this.close(CLOSECODES.Try_again_later);
		}
		const { jwtSecret } = config.security;
		var { decoded } = await checkToken(identify.token, jwtSecret); // will throw an error if invalid
	} catch (error) {
		console.error("invalid token", error);
		return this.close(CLOSECODES.Authentication_failed);
	}
	this.user_id = decoded.id;

	const session_id = genSessionId();
	this.session_id = session_id; //Set the session of the WebSocket object

	const [user, read_states, members, recipients, session, application] =
		await Promise.all([
			User.findOneOrFail({
				where: { id: this.user_id },
				relations: ["relationships", "relationships.to"],
				select: [...PrivateUserProjection, "relationships"],
			}),
			ReadState.find({ user_id: this.user_id }),
			Member.find({
				where: { id: this.user_id },
				select: MemberPrivateProjection,
				relations: [
					"guild",
					"guild.channels",
					"guild.emojis",
					"guild.emojis.user",
					"guild.roles",
					"guild.stickers",
					"user",
					"roles",
				],
			}),
			Recipient.find({
				where: { user_id: this.user_id, closed: false },
				relations: [
					"channel",
					"channel.recipients",
					"channel.recipients.user",
				],
				// TODO: public user selection
			}),
			// save the session and delete it when the websocket is closed
			new Session({
				user_id: this.user_id,
				session_id: session_id,
				// TODO: check if status is only one of: online, dnd, offline, idle
				status: identify.presence?.status || "online", //does the session always start as online?
				client_info: {
					//TODO read from identity
					client: (identify.properties?.browser && !String(identify.properties.browser).toLowerCase().includes("discord") && !String(identify.properties.browser).toLowerCase().includes("electron")) ? "web" : "desktop",
					os: identify.properties?.os,
					version: 0,
				},
				activities: [],
			}).save(),
			Application.findOne({ id: this.user_id }),
		]);

	if (!user) return this.close(CLOSECODES.Authentication_failed);

	if (!identify.intents) identify.intents = BigInt("0b11111111111111");
	this.intents = new Intents(identify.intents);
	if (identify.shard) {
		this.shard_id = identify.shard[0];
		this.shard_count = identify.shard[1];
		if (
			this.shard_count == null ||
			this.shard_id == null ||
			this.shard_id >= this.shard_count ||
			this.shard_id < 0 ||
			this.shard_count <= 0
		) {
			console.log(identify.shard);
			return this.close(CLOSECODES.Invalid_shard);
		}
	}
	var users: PublicUser[] = [];

	const merged_members = members.map((x: Member) => {
		return [
			{
				...x,
				roles: x.roles.map((x) => x.id),
				settings: undefined,
				guild: undefined,
			},
		];
	}) as PublicMember[][];
	let guilds = members.map((x) => ({ ...x.guild, joined_at: x.joined_at }));

	// @ts-ignore
	guilds = guilds.map((guild) => {
		if (user.bot) {
			setTimeout(() => {
				Send(this, {
					op: OPCODES.Dispatch,
					t: EVENTEnum.GuildCreate,
					s: this.sequence++,
					d: guild,
				});
			}, 500);
			return { id: guild.id, unavailable: true };
		}

		return guild;
	});

	const user_guild_settings_entries = members.map((x) => x.settings);

	const channels = recipients.map((x) => {
		// @ts-ignore
		x.channel.recipients = x.channel.recipients?.map((x) => x.user);
		//TODO is this needed? check if users in group dm that are not friends are sent in the READY event
		users = users.concat(x.channel.recipients as unknown as User[]);
		if (x.channel.isDm()) {
			x.channel.recipients = x.channel.recipients!.filter(
				(x) => x.id !== this.user_id
			);
		}
		return x.channel;
	});

	for (let relation of user.relationships) {
		const related_user = relation.to;
		const public_related_user = {
			username: related_user.username,
			discriminator: related_user.discriminator,
			id: related_user.id,
			public_flags: related_user.public_flags,
			avatar: related_user.avatar,
			bot: related_user.bot,
			bio: related_user.bio,
			premium_since: user.premium_since
		};
		users.push(public_related_user);
	}

	setImmediate(async () => {
		// run in seperate "promise context" because ready payload is not dependent on those events
		emitEvent({
			event: "SESSIONS_REPLACE",
			user_id: this.user_id,
			data: await Session.find({
				where: { user_id: this.user_id },
				select: PrivateSessionProjection,
			}),
		} as SessionsReplace);
		emitEvent({
			event: "PRESENCE_UPDATE",
			user_id: this.user_id,
			data: {
				user: await User.getPublicUser(this.user_id),
				activities: session.activities,
				client_status: session?.client_info,
				status: session.status,
			},
		} as PresenceUpdateEvent);
	});

	read_states.forEach((s: any) => {
		s.id = s.channel_id;
		delete s.user_id;
		delete s.channel_id;
	});

	const privateUser = {
		avatar: user.avatar,
		mobile: user.mobile,
		desktop: user.desktop,
		discriminator: user.discriminator,
		email: user.email,
		flags: user.flags,
		id: user.id,
		mfa_enabled: user.mfa_enabled,
		nsfw_allowed: user.nsfw_allowed,
		phone: user.phone,
		premium: user.premium,
		premium_type: user.premium_type,
		public_flags: user.public_flags,
		username: user.username,
		verified: user.verified,
		bot: user.bot,
		accent_color: user.accent_color || 0,
		banner: user.banner,
		bio: user.bio,
		premium_since: user.premium_since
	};

	const guildIds = guilds.map((g: any) => g.id);
	const allVoiceStates = guildIds.length
		? await VoiceState.find({ where: guildIds.map((gid: string) => ({ guild_id: gid })) })
		: [];
	console.log("[Gateway Identify] guildIds:", guildIds, "allVoiceStates:", allVoiceStates.length);
	const activeVoiceStates = allVoiceStates.filter((vs: any) => vs.channel_id !== null && vs.channel_id !== undefined);
	for (const vs of activeVoiceStates as any[]) {
		if (vs.guild_id) {
			const m = await Member.findOne({
				where: { id: vs.user_id, guild_id: vs.guild_id },
				relations: ["user", "roles"],
			});
			if (m) vs.member = m;
		}
	}

	console.log("[Gateway Identify] activeVoiceStates:", JSON.stringify(activeVoiceStates));
	const relatedUserIds = new Set<string>();
        for (const rel of user.relationships) relatedUserIds.add(rel.to_id);
        for (const ch of channels as any[]) {
                if (Array.isArray(ch?.recipients)) {
                        for (const u of ch.recipients) {
                                if (u?.id && u.id !== this.user_id) relatedUserIds.add(u.id);
                        }
                }
        }
        const relatedIdsArr = Array.from(relatedUserIds);
        const relatedSessions = relatedIdsArr.length
                ? await Session.find({
                        where: relatedIdsArr.map((uid) => ({ user_id: uid })),
                        select: PrivateSessionProjection,
                  })
                : [];
        const initialPresences = relatedSessions
                .filter((s) => s.status && s.status !== "offline" && s.status !== "invisible")
                .map((s) => ({
                        user: { id: s.user_id },
                        status: s.status,
                        activities: s.activities || [],
                        client_status: { [(s.client_info?.client === "web" ? "web" : "desktop")]: s.status },
                }));

        const d: ReadyEventData = {
		v: 8,
		application,
		user: privateUser,
		user_settings: user.settings,
		// @ts-ignore
		guilds: guilds.map((x) => {
			// @ts-ignore
			x.guild_hashes = {}; // @ts-ignore
			x.guild_scheduled_events = []; // @ts-ignore
			x.threads = []; // @ts-ignore
			x.voice_states = activeVoiceStates
				.filter((vs: any) => vs.guild_id === x.id)
				.map((vs: any) => {
					const { id, token, ...rest } = vs;
					if (rest.member && Array.isArray(rest.member.roles)) {
						rest.member = { ...rest.member, roles: rest.member.roles.map((r: any) => r.id || r) };
					}
					return rest;
				});
			return x;
		}),
		guild_experiments: [], // TODO
		geo_ordered_rtc_regions: [], // TODO
		presences: initialPresences,
                relationships: user.relationships.map((x) => x.toPublicRelationship()),
		read_state: {
			entries: read_states,
			partial: false,
			version: 304128,
		},
		user_guild_settings: {
			entries: user_guild_settings_entries,
			partial: false, // TODO partial
			version: 642,
		},
		private_channels: channels,
		session_id: session_id,
		analytics_token: "", // TODO
		connected_accounts: [], // TODO
		consents: {
			personalization: {
				consented: false, // TODO
			},
		},
		country_code: user.settings.locale,
		friend_suggestion_count: 0, // TODO
		// @ts-ignore
		experiments: experiments, // TODO
		guild_join_requests: [], // TODO what is this?
		users: users.filter((x) => x).unique(),
		merged_members: merged_members,
		// shard // TODO: only for bots sharding
	};

	// TODO: send real proper data structure
	await Send(this, {
		op: OPCODES.Dispatch,
		t: EVENTEnum.Ready,
		s: this.sequence++,
		d,
	});

        // Dispatch READY_SUPPLEMENTAL
        await Send(this, {
                op: OPCODES.Dispatch,
                t: "READY_SUPPLEMENTAL",
                s: this.sequence++,
                d: {
                        merged_presences: {
                                guilds: [],
                                friends: initialPresences,
                        },
                        merged_members: merged_members,
                        guilds: (d.guilds || []).map((g: any) => ({
                                id: g.id,
                                voice_states: g.voice_states || [],
                                embedded_activities: [],
                        })),
                        lazy_private_channels: [],
                        disclose: ["eula"],
                },
        });

        // Dispatch SESSIONS_REPLACE
        const allUserSessions = await Session.find({ where: { user_id: this.user_id } });
        await Send(this, {
                op: OPCODES.Dispatch,
                t: "SESSIONS_REPLACE",
                s: this.sequence++,
                d: allUserSessions.map((s: any) => ({
                        session_id: s.session_id,
                        status: s.status,
                        activities: s.activities || [],
                        client_info: s.client_info || { os: "unknown", client: "unknown", version: 0 },
                        active: s.session_id === this.session_id,
                })),
        });
	for (const vs of activeVoiceStates as any[]) {
		const { id, token, ...rest } = vs;
		if (rest.member && Array.isArray(rest.member.roles)) {
			rest.member = { ...rest.member, roles: rest.member.roles.map((r: any) => r.id || r) };
		}
		await Send(this, {
			op: OPCODES.Dispatch,
			t: "VOICE_STATE_UPDATE",
			s: this.sequence++,
			d: rest,
		});
	}

	await setupListener.call(this);
}
