import { Router, Request, Response } from "express";
import { Webhook, Message, emitEvent, MessageCreateEvent } from "@fosscord/util";
import { HTTPError } from "lambert-server";
import { postHandleMessage } from "@fosscord/api";

const router = Router();

router.post("/", async (req: Request, res: Response) => {
	const { webhook_id, token } = req.params;
	const webhook = await Webhook.findOne({ where: { id: webhook_id, token } });
	if (!webhook) throw new HTTPError("Unknown Webhook", 404);

	const content = req.body?.content || "";
	const embeds = req.body?.embeds || [];
	if (!content && !embeds.length) throw new HTTPError("Cannot send an empty message", 400);

	const message = new Message({
		channel_id: webhook.channel_id,
		guild_id: webhook.guild_id,
		webhook_id: webhook.id,
		content,
		embeds,
		reactions: [],
		attachments: [],
		tts: Boolean(req.body?.tts),
		mention_everyone: false,
		pinned: false,
		type: 0,
		timestamp: new Date()
	});

	await message.save();

	const data = message.toJSON();
	data.author = {
		id: webhook.id,
		username: req.body?.username || webhook.name || "Webhook",
		discriminator: "0000",
		avatar: webhook.avatar || null,
		bot: true
	};

	await emitEvent({
		event: "MESSAGE_CREATE",
		channel_id: webhook.channel_id,
		data
	} as MessageCreateEvent);

	postHandleMessage(message).catch(() => { });

	if (req.query.wait === "true") return res.json(data);
	return res.sendStatus(204);
});

export default router;