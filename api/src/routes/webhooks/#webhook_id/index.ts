import { Router, Request, Response } from "express";
import { Webhook, emitEvent, trimSpecial } from "@fosscord/util";
import { route } from "@fosscord/api";
import { HTTPError } from "lambert-server";

const router = Router();

router.get("/", route({}), async (req: Request, res: Response) => {
	const webhook = await Webhook.findOneOrFail({ where: { id: req.params.webhook_id }, relations: ["user"] });
	res.json(webhook);
});

router.patch("/", route({ permission: "MANAGE_WEBHOOKS" }), async (req: Request, res: Response) => {
	const webhook = await Webhook.findOneOrFail({ where: { id: req.params.webhook_id }, relations: ["user"] });
	if (req.body?.name) {
		const name = trimSpecial(req.body.name);
		if (!name || name.toLowerCase() === "clyde") throw new HTTPError("Invalid name", 400);
		webhook.name = name;
	}
	if (req.body?.channel_id) webhook.channel_id = req.body.channel_id;
	if (req.body?.avatar !== undefined) webhook.avatar = req.body.avatar;

	await webhook.save();
	await emitEvent({
		event: "WEBHOOKS_UPDATE",
		guild_id: webhook.guild_id,
		data: { guild_id: webhook.guild_id, channel_id: webhook.channel_id }
	});

	res.json(webhook);
});

router.delete("/", route({ permission: "MANAGE_WEBHOOKS" }), async (req: Request, res: Response) => {
	const webhook = await Webhook.findOneOrFail({ where: { id: req.params.webhook_id } });
	await Webhook.delete({ id: webhook.id });
	await emitEvent({
		event: "WEBHOOKS_UPDATE",
		guild_id: webhook.guild_id,
		data: { guild_id: webhook.guild_id, channel_id: webhook.channel_id }
	});

	res.sendStatus(204);
});

export default router;