import { Router, Request, Response } from "express";
import { route } from "@fosscord/api";
import { Guild, GuildUpdateEvent, Member, Snowflake, emitEvent } from "@fosscord/util";
import { loadBillingStore, saveBillingStore } from "../../users/@me/billing/subscriptions";

const router = Router();

router.get("/subscriptions", route({}), async (req: Request, res: Response) => {
	const store = loadBillingStore();
	const applied = store.slots
		.filter((s) => s.premium_guild_subscription?.guild_id === req.params.guild_id)
		.map((s) => s.premium_guild_subscription);
	res.json(applied);
});

async function applyBoosts(req: Request, res: Response) {
	const { guild_id } = req.params;
	const slotIds: string[] = req.body?.user_premium_guild_subscription_slot_ids || [];

	const store = loadBillingStore();
	const created: any[] = [];

	for (const slotId of slotIds) {
		const slot = store.slots.find((s) => s.id === slotId && s.user_id === req.user_id);
		if (!slot) continue;

		const sub = {
			id: Snowflake.generate(),
			user_id: req.user_id,
			guild_id,
			ended: false
		};
		slot.premium_guild_subscription = sub;
		created.push(sub);
	}
	saveBillingStore(store);

	const totalBoosts = store.slots.filter(
		(s) => s.premium_guild_subscription?.guild_id === guild_id && !s.premium_guild_subscription?.ended
	).length;

	const tier = totalBoosts >= 14 ? 3 : totalBoosts >= 7 ? 2 : totalBoosts >= 2 ? 1 : 0;
	const member = await Member.findOne({ where: { id: req.user_id, guild_id } });

	await Guild.update({ id: guild_id }, { premium_subscription_count: totalBoosts, premium_tier: tier });
	if (member && !member.premium_since) {
		await Member.update({ id: req.user_id, guild_id }, { premium_since: Date.now() });
	}

	const guild = await Guild.findOneOrFail({ where: { id: guild_id }, relations: ["emojis", "roles", "stickers"] });
	const data = guild.toJSON();
	delete data.vanity_url_code;
	delete data.template_id;

	await emitEvent({ event: "GUILD_UPDATE", data, guild_id } as GuildUpdateEvent);

	res.json(created.length === 1 ? created[0] : created);
}

router.delete("/subscriptions/:subscription_id", route({}), async (req: Request, res: Response) => {
	const { guild_id, subscription_id } = req.params;
	const store = loadBillingStore();

	const slot = store.slots.find(
		(s) => s.premium_guild_subscription?.id === subscription_id && s.user_id === req.user_id
	);
	if (!slot) return res.sendStatus(404);

	slot.premium_guild_subscription = null;
	saveBillingStore(store);

	const stillBoosting = store.slots.some(
		(s) =>
			s.user_id === req.user_id &&
			s.premium_guild_subscription?.guild_id === guild_id &&
			!s.premium_guild_subscription?.ended
	);
	if (!stillBoosting) {
		await Member.update({ id: req.user_id, guild_id }, { premium_since: null as any });
	}

	const totalBoosts = store.slots.filter(
		(s) => s.premium_guild_subscription?.guild_id === guild_id && !s.premium_guild_subscription?.ended
	).length;
	const tier = totalBoosts >= 14 ? 3 : totalBoosts >= 7 ? 2 : totalBoosts >= 2 ? 1 : 0;

	await Guild.update({ id: guild_id }, { premium_subscription_count: totalBoosts, premium_tier: tier });
	const guild = await Guild.findOneOrFail({ where: { id: guild_id }, relations: ["emojis", "roles", "stickers"] });
	const data = guild.toJSON();
	delete data.vanity_url_code;
	delete data.template_id;

	await emitEvent({ event: "GUILD_UPDATE", data, guild_id } as GuildUpdateEvent);

	res.sendStatus(204);
});

router.put("/subscriptions", route({}), applyBoosts);
router.post("/subscriptions", route({}), applyBoosts);

export default router;