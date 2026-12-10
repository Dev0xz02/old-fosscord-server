import { Router, Response, Request } from "express";
import { route } from "@fosscord/api";
import { loadBillingStore, saveBillingStore } from "../../billing/subscriptions";

const router = Router();

router.get("/", route({}), (req: Request, res: Response) => {
        const store = loadBillingStore();
        res.json(store.slots.filter((s) => s.user_id === req.user_id));
});

router.post("/:slot_id/cancel", route({}), (req: Request, res: Response) => {
        const store = loadBillingStore();
        const slot = store.slots.find((s) => s.id === req.params.slot_id && s.user_id === req.user_id);
        if (!slot) return res.sendStatus(404);
        slot.canceled = true;
        saveBillingStore(store);
        res.json(slot);
});

router.post("/:slot_id/uncancel", route({}), (req: Request, res: Response) => {
        const store = loadBillingStore();
        const slot = store.slots.find((s) => s.id === req.params.slot_id && s.user_id === req.user_id);
        if (!slot) return res.sendStatus(404);
        slot.canceled = false;
        saveBillingStore(store);
        res.json(slot);
});

export default router;