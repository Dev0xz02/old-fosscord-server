import { Router, Response, Request } from "express";
import { route } from "@fosscord/api";
import { Channel, Config, trimSpecial, Webhook, WebhookType, User, DiscordApiErrors, emitEvent } from "@fosscord/util";
import { HTTPError } from "lambert-server";
import { isTextChannel } from "./messages/index";
import crypto from "crypto";

const router: Router = Router();

export interface WebhookCreateSchema {
	/**
	 * @maxLength 80
	 */
	name: string;
	avatar?: string;
}

router.get("/", route({ permission: "MANAGE_WEBHOOKS" }), async (req: Request, res: Response) => {
	const { channel_id } = req.params;
	const webhooks = await Webhook.find({ where: { channel_id }, relations: ["user"] });
	res.json(webhooks);
});

router.post("/", route({ permission: "MANAGE_WEBHOOKS" }), async (req: Request, res: Response) => {
	if (!req.body?.name || typeof req.body.name !== "string") throw new HTTPError("Missing name", 400);
	const channel_id = req.params.channel_id;
	const channel = await Channel.findOneOrFail({ id: channel_id });

	isTextChannel(channel.type);
	if (!channel.guild_id) throw new HTTPError("Not a guild channel", 400);

	const webhook_count = await Webhook.count({ channel_id });
	const { maxWebhooks } = Config.get().limits.channel;
	if (webhook_count >= maxWebhooks) throw DiscordApiErrors.MAXIMUM_WEBHOOKS.withParams(maxWebhooks);

	var { avatar, name } = req.body as WebhookCreateSchema;
	name = trimSpecial(name);
	if (!name || name.toLowerCase() === "clyde") throw new HTTPError("Invalid name", 400);

	const user = await User.getPublicUser(req.user_id);
	const token = crypto.randomBytes(32).toString("hex");

	const webhook = new Webhook({
		type: WebhookType.Incoming,
		name,
		avatar: avatar || undefined,
		token,
		guild_id: channel.guild_id,
		channel_id,
		user_id: req.user_id
	});
	await webhook.save();

	await emitEvent({
		event: "WEBHOOKS_UPDATE",
		guild_id: channel.guild_id,
		data: { guild_id: channel.guild_id, channel_id }
	});

	const data = webhook.toJSON();
	data.user = user;
	return res.json(data);
});

export default router;