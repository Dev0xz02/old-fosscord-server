import { Request, Response, Router } from "express";
import {
	Guild,
	Role,
	getPermission,
	Member,
	GuildRoleCreateEvent,
	GuildRoleUpdateEvent,
	GuildRoleDeleteEvent,
	emitEvent,
	Config,
	DiscordApiErrors,
	handleFile
} from "@fosscord/util";
import { HTTPError } from "lambert-server";
import { route } from "@fosscord/api";

const router: Router = Router();

async function assertRoleHierarchy(userId: string, guildId: string, targetPosition: number) {
	const guild = await Guild.findOneOrFail({ where: { id: guildId } });
	if (guild.owner_id === userId) return;

	const actor = await Member.findOneOrFail({
		where: { id: userId, guild_id: guildId },
		relations: ["roles"],
	});
	const highestPosition = Math.max(0, ...actor.roles.map((r) => r.position));
	if (targetPosition >= highestPosition) {
		throw DiscordApiErrors.MISSING_PERMISSIONS;
	}
}


export interface RoleModifySchema {
	name?: string;
	permissions?: string;
	color?: number;
	hoist?: boolean; // whether the role should be displayed separately in the sidebar
	mentionable?: boolean; // whether the role should be mentionable
	position?: number;
	icon?: string;
	unicode_emoji?: string;
}

export type RolePositionUpdateSchema = {
	id: string;
	position: number;
}[];

router.get("/", route({}), async (req: Request, res: Response) => {
	const guild_id = req.params.guild_id;

	await Member.IsInGuildOrFail(req.user_id, guild_id);

	const roles = await Role.find({ guild_id: guild_id });

	return res.json(roles);
});

router.post("/", route({ body: "RoleModifySchema", permission: "MANAGE_ROLES" }), async (req: Request, res: Response) => {
	const guild_id = req.params.guild_id;
	const body = req.body as RoleModifySchema;

	const role_count = await Role.count({ guild_id });
	const { maxRoles } = Config.get().limits.guild;

	if (role_count > maxRoles) throw DiscordApiErrors.MAXIMUM_ROLES.withParams(maxRoles);

	const role = new Role({
		// values before ...body are default and can be overriden
		position: 0,
		hoist: false,
		color: 0,
		mentionable: false,
		...body,
		guild_id: guild_id,
		managed: false,
		permissions: String(req.permission!.bitfield & BigInt(body.permissions || "0")),
		tags: undefined,
		icon: null,
		unicode_emoji: null
	});

	await Promise.all([
		role.save(),
		emitEvent({
			event: "GUILD_ROLE_CREATE",
			guild_id,
			data: {
				guild_id,
				role: role
			}
		} as GuildRoleCreateEvent)
	]);

	res.json(role);
});

router.delete("/:role_id", route({ permission: "MANAGE_ROLES" }), async (req: Request, res: Response) => {
	const guild_id = req.params.guild_id;
	const { role_id } = req.params;
	if (role_id === guild_id) throw new HTTPError("You can't delete the @everyone role");
	const targetRole = await Role.findOneOrFail({ where: { id: role_id, guild_id } });
	await assertRoleHierarchy(req.user_id, guild_id, targetRole.position);

	await Promise.all([
		Role.delete({
			id: role_id,
			guild_id: guild_id
		}),
		emitEvent({
			event: "GUILD_ROLE_DELETE",
			guild_id,
			data: {
				guild_id,
				role_id
			}
		} as GuildRoleDeleteEvent)
	]);

	res.sendStatus(204);
});

router.patch("/:role_id", route({ body: "RoleModifySchema", permission: "MANAGE_ROLES" }), async (req: Request, res: Response) => {
	const { role_id, guild_id } = req.params;
	const body = req.body as RoleModifySchema;
	const existingRole = await Role.findOneOrFail({ where: { id: role_id, guild_id } });
	await assertRoleHierarchy(req.user_id, guild_id, existingRole.position);
	if (body.position !== undefined) await assertRoleHierarchy(req.user_id, guild_id, body.position);

	if (body.icon) body.icon = await handleFile(`/role-icons/${role_id}`, body.icon as string);

	const role = new Role({
		...body,
		id: role_id,
		guild_id,
		permissions: String(req.permission!.bitfield & BigInt(body.permissions || "0"))
	});

	await Promise.all([
		role.save(),
		emitEvent({
			event: "GUILD_ROLE_UPDATE",
			guild_id,
			data: {
				guild_id,
				role
			}
		} as GuildRoleUpdateEvent)
	]);

	res.json(role);
});

router.patch("/", route({ body: "RolePositionUpdateSchema" }), async (req: Request, res: Response) => {
	const { guild_id } = req.params;
	const body = req.body as RolePositionUpdateSchema;

	const perms = await getPermission(req.user_id, guild_id);
	perms.hasThrow("MANAGE_ROLES");
	for (const item of body) {
		const r = await Role.findOneOrFail({ where: { id: item.id, guild_id } });
		await assertRoleHierarchy(req.user_id, guild_id, r.position);
		await assertRoleHierarchy(req.user_id, guild_id, item.position);
	}

	await Promise.all(body.map(async (x) => Role.update({ guild_id, id: x.id }, { position: x.position })));

	const roles = await Role.find({ where: body.map((x) => ({ id: x.id, guild_id })) });

	await Promise.all(
		roles.map((x) =>
			emitEvent({
				event: "GUILD_ROLE_UPDATE",
				guild_id,
				data: {
					guild_id,
					role: x
				}
			} as GuildRoleUpdateEvent)
		)
	);

	res.json(roles);
});

router.patch("/:role_id/members", route({ permission: "MANAGE_ROLES" }), async (req: Request, res: Response) => {
	const { guild_id, role_id } = req.params;
	const { member_ids } = req.body;

	if (Array.isArray(member_ids)) {
		await Promise.all(member_ids.map((id: string) => Member.addRole(id, guild_id, role_id)));
	}

	res.sendStatus(204);
});

router.put("/:role_id/members/:member_id", route({ permission: "MANAGE_ROLES" }), async (req: Request, res: Response) => {
	const { guild_id, role_id, member_id } = req.params;
	const targetRole = await Role.findOneOrFail({ where: { id: role_id, guild_id } });
	await assertRoleHierarchy(req.user_id, guild_id, targetRole.position);

	await Member.addRole(member_id, guild_id, role_id);

	res.sendStatus(204);
});

router.delete("/:role_id/members/:member_id", route({ permission: "MANAGE_ROLES" }), async (req: Request, res: Response) => {
	const { guild_id, role_id, member_id } = req.params;
	const targetRole = await Role.findOneOrFail({ where: { id: role_id, guild_id } });
	await assertRoleHierarchy(req.user_id, guild_id, targetRole.position);

	await Member.removeRole(member_id, guild_id, role_id);

	res.sendStatus(204);
});

export default router;
