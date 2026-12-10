import { Request, Response, Router } from "express";
import { Channel, emitEvent, MessageCreateEvent, Sticker } from "@fosscord/util";
import { HTTPError } from "lambert-server";
import { handleMessage, postHandleMessage, route } from "@fosscord/api";

const router = Router();

export interface MessageGreetSchema {
	sticker_ids?: string[];
}

router.post("/", route({ permission: "SEND_MESSAGES" }), async (req: Request, res: Response) => {
	const { channel_id } = req.params;
	const channel = await Channel.findOneOrFail({ where: { id: channel_id }, relations: ["recipients", "recipients.user"] });
	if (!channel) throw new HTTPError("Channel not found", 404);

	const body = req.body as MessageGreetSchema;
	const sticker_ids = body.sticker_ids || [];

	let message = await handleMessage({
		content: "",
		type: 0,
		pinned: false,
		author_id: req.user_id,
		channel_id,
		attachments: [],
		embeds: [],
		sticker_ids,
		edited_timestamp: undefined,
		timestamp: new Date()
	});

	channel.last_message_id = message.id;

	await message.save();

	await Promise.all([
		emitEvent({ event: "MESSAGE_CREATE", channel_id: channel_id, data: message } as MessageCreateEvent),
		channel.save()
	]);

	postHandleMessage(message).catch(() => { });

	return res.json(message);
});

export default router;