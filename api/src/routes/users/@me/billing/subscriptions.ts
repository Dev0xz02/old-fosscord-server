import { Request, Response, Router } from "express";
import { route } from "@fosscord/api";
import { Snowflake, User, emitEvent } from "@fosscord/util";
import fs from "fs";
import path from "path";

const router: Router = Router();
const STORE_PATH = path.join(process.cwd(), "fake_billing.json");

export function loadBillingStore(): { subscriptions: any[]; slots: any[] } {
	try {
		if (fs.existsSync(STORE_PATH)) return JSON.parse(fs.readFileSync(STORE_PATH, "utf8"));
	} catch (e) { }
	return { subscriptions: [], slots: [] };
}

export function saveBillingStore(data: { subscriptions: any[]; slots: any[] }) {
	fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2));
}

router.get("/", route({}), async (req: Request, res: Response) => {
	const store = loadBillingStore();
	res.json(store.subscriptions.filter((s) => s.user_id === req.user_id));
});

router.post("/preview", route({}), async (req: Request, res: Response) => {
	const now = new Date();
	const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
	const invoice_items = (req.body?.items || []).map((item: any) => ({
		id: Snowflake.generate(),
		quantity: item.quantity || 1,
		amount: 0,
		proration: false,
		subscription_plan_id: item.plan_id,
		subscription_plan_price: 0,
		discounts: []
	}));

	res.json({
		id: Snowflake.generate(),
		status: 1,
		currency: req.body?.currency || "usd",
		subtotal: 0,
		tax: 0,
		total: 0,
		tax_inclusive: true,
		invoice_items,
		items: invoice_items,
		subscription_period_start: now.toISOString(),
		subscription_period_end: end.toISOString()
	});
});

router.patch("/:id/preview", route({}), async (req: Request, res: Response) => {
	const store = loadBillingStore();
	const sub = store.subscriptions.find((s) => s.id === req.params.id && s.user_id === req.user_id);
	const now = new Date();
	const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
	const rawItems = req.body?.items || sub?.items || [];

	const invoice_items = rawItems.map((item: any) => ({
		id: Snowflake.generate(),
		quantity: item.quantity || 1,
		amount: 0,
		proration: false,
		subscription_plan_id: item.plan_id,
		subscription_plan_price: 0,
		discounts: []
	}));

	res.json({
		id: Snowflake.generate(),
		status: 1,
		currency: sub?.currency || "usd",
		subtotal: 0,
		tax: 0,
		total: 0,
		tax_inclusive: true,
		invoice_items,
		items: invoice_items,
		subscription_period_start: sub?.current_period_start || now.toISOString(),
		subscription_period_end: sub?.current_period_end || end.toISOString()
	});
});

router.patch("/:id", route({}), async (req: Request, res: Response) => {
	const store = loadBillingStore();
	const sub = store.subscriptions.find((s) => s.id === req.params.id && s.user_id === req.user_id);
	if (!sub) return res.sendStatus(404);
	if (req.body?.status !== undefined) sub.status = req.body.status;
	if (req.body?.items) {
		const newItems = req.body.items;
		const sameAsCurrent =
			JSON.stringify(newItems.map((x: any) => ({ plan_id: x.plan_id, quantity: x.quantity }))) ===
			JSON.stringify(sub.items.map((x: any) => ({ plan_id: x.plan_id, quantity: x.quantity })));
		if (sameAsCurrent) {
			sub.renewal_mutations = null;
		} else {
			sub.renewal_mutations = {
				items: newItems.map((x: any) => ({
					id: x.id || Snowflake.generate(),
					plan_id: x.plan_id,
					quantity: x.quantity || 1
				}))
			};
		}
	}
	saveBillingStore(store);
	res.json(sub);
});

router.post("/", route({}), async (req: Request, res: Response) => {
	const now = new Date();
	const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
	const subId = Snowflake.generate();
	const rawItems = req.body?.items || [];

	const items = rawItems.map((item: any) => ({
		id: Snowflake.generate(),
		plan_id: item.plan_id,
		quantity: item.quantity || 1
	}));

	const store = loadBillingStore();

	// Grant boost slots for every purchased boost item (or 2 slots if Nitro)
	let boostCount = 0;
	let grantedNitro = false;
	for (const item of items) {
		if (item.plan_id === "590665532894740483") {
			boostCount += item.quantity;
		} else {
			grantedNitro = true;
			boostCount += 2 * item.quantity;
		}
	}

	for (let i = 0; i < boostCount; i++) {
		store.slots.push({
			id: Snowflake.generate(),
			user_id: req.user_id,
			subscription_id: subId,
			premium_guild_subscription: null,
			canceled: false,
			cooldown_ends_at: null
		});
	}

	if (grantedNitro) {
		const user = await User.findOne({ id: req.user_id });
		if (user) {
			user.premium = true;
			user.premium_type = 2;
			if (!user.premium_since) user.premium_since = now;
			await user.save();
			await emitEvent({ event: "USER_UPDATE", user_id: req.user_id, data: user });
		}
	}

	let subscription = store.subscriptions.find((s) => s.user_id === req.user_id && s.type === 1);
	if (subscription) {
		for (const newItem of items) {
			const existingItem = subscription.items.find((i: any) => i.plan_id === newItem.plan_id);
			if (existingItem) {
				existingItem.quantity += newItem.quantity;
			} else {
				subscription.items.push(newItem);
			}
		}
		// Point newly created slots to the main subscription
		for (const slot of store.slots) {
			if (slot.subscription_id === subId) slot.subscription_id = subscription.id;
		}
	} else {
		subscription = {
			id: subId,
			user_id: req.user_id,
			type: 1,
			payment_gateway: 1,
			currency: req.body?.currency || "usd",
			items,
			current_period_start: now.toISOString(),
			current_period_end: end.toISOString(),
			status: 1,
			payment_source_id: req.body?.payment_source_id || "100000000000000001",
			created_at: now.toISOString(),
			canceled_at: null,
			renewal_mutations: null,
			country_code: "US",
			use_storekit_resubscribe: false
		};
		store.subscriptions.push(subscription);
	}

	saveBillingStore(store);
	res.json(subscription);
});

router.delete("/:id", route({}), async (req: Request, res: Response) => {
	const store = loadBillingStore();
	store.subscriptions = store.subscriptions.filter((s) => !(s.id === req.params.id && s.user_id === req.user_id));
	saveBillingStore(store);
	res.sendStatus(204);
});

export default router;