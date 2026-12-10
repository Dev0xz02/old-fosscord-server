import {
	Channel,
	ChannelPinsUpdateEvent,
	Config,
	emitEvent,
	Message,
	MessageCreateEvent,
	MessageUpdateEvent,
	DiscordApiErrors,
	User
} from "@fosscord/util";
import { Router, Request, Response } from "express";
import { route } from "@fosscord/api";

const router: Router = Router();
const PIN_RELATIONS = ["author", "webhook", "application", "mentions", "mention_roles", "mention_channels", "sticker_items", "attachments"];

router.put("/:message_id", route({ permission: "VIEW_CHANNEL" }), async (req: Request, res: Response) => {
	const { channel_id, message_id } = req.params;

	const message = await Message.findOneOrFail({ where: { id: message_id, channel_id }, relations: PIN_RELATIONS });

	// * in dm channels anyone can pin messages -> only check for guilds
	if (message.guild_id) req.permission!.hasThrow("MANAGE_MESSAGES");

	const pinned_count = await Message.count({ channel: { id: channel_id }, pinned: true });
	const { maxPins } = Config.get().limits.channel;
	if (pinned_count >= maxPins) throw DiscordApiErrors.MAXIMUM_PINS.withParams(maxPins);

	message.pinned = true;

	const author = await User.getPublicUser(req.user_id);
	const sysMsg = new Message({
		channel_id,
		guild_id: message.guild_id,
		author_id: req.user_id,
		author,
		type: 6, // CHANNEL_PINNED_MESSAGE
		content: "",
		embeds: [],
		reactions: [],
		attachments: [],
		tts: false,
		mention_everyone: false,
		pinned: false,
		timestamp: new Date(),
		message_reference: {
			message_id: message.id,
			channel_id,
			guild_id: message.guild_id
		}
	});

	await Promise.all([
		message.save(),
		sysMsg.save(),
		emitEvent({
			event: "MESSAGE_UPDATE",
			channel_id,
			data: message
		} as MessageUpdateEvent),
		emitEvent({
			event: "MESSAGE_CREATE",
			channel_id,
			data: sysMsg.toJSON()
		} as MessageCreateEvent),
		emitEvent({
			event: "CHANNEL_PINS_UPDATE",
			channel_id,
			data: {
				channel_id,
				guild_id: message.guild_id,
				last_pin_timestamp: undefined
			}
		} as ChannelPinsUpdateEvent)
	]);

	res.sendStatus(204);
});

router.delete("/:message_id", route({ permission: "VIEW_CHANNEL" }), async (req: Request, res: Response) => {
	const { channel_id, message_id } = req.params;

	const channel = await Channel.findOneOrFail({ id: channel_id });
	if (channel.guild_id) req.permission!.hasThrow("MANAGE_MESSAGES");

	const message = await Message.findOneOrFail({ where: { id: message_id, channel_id }, relations: PIN_RELATIONS });
	message.pinned = false;

	await Promise.all([
		message.save(),
		emitEvent({
			event: "MESSAGE_UPDATE",
			channel_id,
			data: message
		} as MessageUpdateEvent),
		emitEvent({
			event: "CHANNEL_PINS_UPDATE",
			channel_id,
			data: {
				channel_id,
				guild_id: channel.guild_id,
				last_pin_timestamp: undefined
			}
		} as ChannelPinsUpdateEvent)
	]);

	res.sendStatus(204);
});

router.get("/", route({ permission: ["READ_MESSAGE_HISTORY"] }), async (req: Request, res: Response) => {
	const { channel_id } = req.params;

	const pins = await Message.find({
		where: { channel_id, pinned: true },
		relations: PIN_RELATIONS,
		order: { timestamp: "DESC" }
	});

	res.json(pins);
});

export default router;