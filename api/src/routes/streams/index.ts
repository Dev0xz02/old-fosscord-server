import { Router, Request, Response } from "express";
import { route } from "@fosscord/api";
import { HTTPError } from "lambert-server";

const router: Router = Router();

interface StreamPreviewEntry {
buffer: Buffer;
contentType: string;
updatedAt: number;
}

const streamPreviews = new Map<string, StreamPreviewEntry>();

router.post("/:stream_key/preview", route({}), async (req: Request, res: Response) => {
const streamKey = decodeURIComponent(req.params.stream_key || "");
const parts = streamKey.split(":");
const streamerId = parts[parts.length - 1];

if (!streamKey || !streamerId) {
throw new HTTPError("Invalid stream key", 400);
}
if (req.user_id && req.user_id !== streamerId) {
throw new HTTPError("You cannot update another user's stream preview", 403);
}

const thumbnail = req.body?.thumbnail;
if (typeof thumbnail !== "string" || !thumbnail.startsWith("data:")) {
return res.status(204).end();
}

const match = thumbnail.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
if (!match) {
throw new HTTPError("Invalid thumbnail data URI", 400);
}

const contentType = match[1];
const buffer = Buffer.from(match[2], "base64");
const updatedAt = Date.now();

streamPreviews.set(streamKey, { buffer, contentType, updatedAt });

return res.status(200).json({
url: `/api/v9/streams/${encodeURIComponent(streamKey)}/preview?version=${updatedAt}&raw=1`,
});
});

router.get("/:stream_key/preview", async (req: Request, res: Response) => {
const streamKey = decodeURIComponent(req.params.stream_key || "");
const entry = streamPreviews.get(streamKey);
if (!entry) {
return res.status(404).end();
}

if (req.query.raw === "1" || (req.headers.accept && req.headers.accept.includes("image/") && !req.headers.accept.includes("application/json"))) {
res.set("Content-Type", entry.contentType);
res.set("Cache-Control", "no-store");
return res.status(200).send(entry.buffer);
}

return res.status(200).json({
url: `/api/v9/streams/${encodeURIComponent(streamKey)}/preview?version=${entry.updatedAt}&raw=1`,
});
});

export default router;
