import { Router, Response, Request } from "express";
import { Config, Snowflake } from "@fosscord/util";
import { storage } from "../util/Storage";
import FileType from "file-type";
import { HTTPError } from "lambert-server";
import { multer } from "../util/multer";
import imageSize from "image-size";
import path from "path";
import fs from "fs";

const router = Router();

const SANITIZED_CONTENT_TYPE = [
	"text/html",
	"text/mhtml",
	"multipart/related",
	"application/xhtml+xml",
];

router.post(
	"/:channel_id",
	multer.single("file"),
	async (req: Request, res: Response) => {
		if (req.headers.signature !== Config.get().security.requestSignature)
			throw new HTTPError("Invalid request signature");
		if (!req.file) throw new HTTPError("file missing");

		const { buffer, mimetype, size, originalname } = req.file;
		const { channel_id } = req.params;
		const filename = originalname
			.replaceAll(" ", "_")
			.replace(/[^a-zA-Z0-9._]+/g, "");
		const id = Snowflake.generate();
		const relPath = `attachments/${channel_id}/${id}/${filename}`;

		const endpoint =
			Config.get()?.cdn.endpointPublic || "http://localhost:3001";

		await storage.set(relPath, buffer);
		var width: number | undefined;
		var height: number | undefined;

		if (mimetype.includes("image")) {
			try {
				const dimensions = imageSize(buffer);
				if (dimensions) {
					width = dimensions.width;
					height = dimensions.height;
				}
			} catch (e) { }
		}

		const file = {
			id,
			content_type: mimetype,
			filename: filename,
			size,
			url: `${endpoint}/${relPath}`,
			width,
			height,
		};

		return res.json(file);
	}
);

router.get(
	"/:channel_id/:id/:filename",
	async (req: Request, res: Response) => {
		const { channel_id, id, filename } = req.params;
		const relPath = path.join("attachments", channel_id, id, filename);
		const storageLocation = process.env.STORAGE_LOCATION || path.join(process.cwd(), "files");
		const fullPath = path.resolve(storageLocation, relPath);

		if (req.query.poster === "1") {
			// 1x1 dark #202225 PNG for video poster background
			const darkPng = Buffer.from(
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNgYGAAAAAEAAHI6uv5AAAAAElFTkSuQmCC",
				"base64"
			);
			res.set("Content-Type", "image/png");
			res.set("Cache-Control", "public, max-age=31536000");
			return res.send(darkPng);
		}

		if (fs.existsSync(fullPath)) {
			res.set("Access-Control-Allow-Origin", "*");
			res.set("Accept-Ranges", "bytes");
			res.set("Cache-Control", "public, max-age=31536000");

			// Express sendFile natively handles HTTP Range / 206 Partial Content requests
			return res.sendFile(fullPath, {
				acceptRanges: true,
				dotfiles: "allow"
			});
		}

		const file = await storage.get(relPath);
		if (!file) throw new HTTPError("File not found", 404);
		const type = await FileType.fromBuffer(file);
		let content_type = type?.mime || "application/octet-stream";

		if (SANITIZED_CONTENT_TYPE.includes(content_type)) {
			content_type = "application/octet-stream";
		}

		res.set("Content-Type", content_type);
		res.set("Accept-Ranges", "bytes");
		res.set("Cache-Control", "public, max-age=31536000");

		return res.send(file);
	}
);

router.delete(
	"/:channel_id/:id/:filename",
	async (req: Request, res: Response) => {
		if (req.headers.signature !== Config.get().security.requestSignature)
			throw new HTTPError("Invalid request signature");

		const { channel_id, id, filename } = req.params;
		const relPath = `attachments/${channel_id}/${id}/${filename}`;

		await storage.delete(relPath);

		return res.send({ success: true });
	}
);

export default router;