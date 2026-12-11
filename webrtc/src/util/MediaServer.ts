import type { SignalingDelegate } from "@spacebarchat/spacebar-webrtc-types";
import { green, red } from "picocolors";

export let mediaServer: SignalingDelegate;

export const WRTC_PUBLIC_IP = process.env.WRTC_PUBLIC_IP ?? "127.0.0.1";
export const WRTC_PORT_MIN = process.env.WRTC_PORT_MIN ? parseInt(process.env.WRTC_PORT_MIN) : 2000;
export const WRTC_PORT_MAX = process.env.WRTC_PORT_MAX ? parseInt(process.env.WRTC_PORT_MAX) : 65000;

const selectedWrtcLibrary = process.env.WRTC_LIBRARY;

class NoConfiguredLibraryError implements Error {
	name: string;
	message: string;
	stack?: string | undefined;

	constructor(message: string) {
		this.name = "NoConfiguredLibraryError";
		this.message = message;
	}
}

export const loadWebRtcLibrary = async () => {
	try {
		if (!selectedWrtcLibrary) throw new NoConfiguredLibraryError("No library configured in .env");

		// Use native dynamic import() so CommonJS can load ESM packages like @spacebarchat/pion-webrtc
		const nativeImport = new Function("specifier", "return import(specifier)");
		const mod = await nativeImport(selectedWrtcLibrary);
		const Delegate = mod.default || mod.PionSignalingDelegate;
		mediaServer = new Delegate();

		console.log(`[WebRTC] ${green(`Successfully loaded ${selectedWrtcLibrary}`)}`);
		return Promise.resolve();
	} catch (error) {
		console.log(
			`[WebRTC] ${red(
				`Failed to import ${selectedWrtcLibrary}: ${
					error instanceof NoConfiguredLibraryError ? error.message : (error as Error).message
				}`
			)}`
		);
		return Promise.reject(error);
	}
};

const MAX_INT32BIT = 2 ** 32;
let count = 1;
export const generateSsrc = () => {
	count++;
	if (count >= MAX_INT32BIT) count = 1;
	return count;
};
