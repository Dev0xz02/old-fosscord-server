import { Router, Response, Request } from "express";
import { Webhook } from "@fosscord/util";
import { route } from "@fosscord/api";

const router = Router();

router.get("/", route({ permission: "MANAGE_WEBHOOKS" }), async (req: Request, res: Response) => {
        const { guild_id } = req.params;
        const webhooks = await Webhook.find({ where: { guild_id }, relations: ["user"] });
        res.json(webhooks);
});

export default router;