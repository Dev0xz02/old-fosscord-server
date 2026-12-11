export interface VoiceIdentifySchema {
	server_id: string;
	user_id: string;
	session_id: string;
	channel_id?: string;
	token: string;
	video?: boolean;
	streams?: {
		type: "video" | "audio" | "screen";
		rid: string;
		quality: number;
	}[];
	max_secure_frames_version?: number;
	max_dave_protocol_version?: number;
}

export interface SelectProtocolSchema {
	protocol: "webrtc" | "udp";
	data:
		| string
		| {
				address: string;
				port: number;
				mode: string;
		  };
	sdp?: string;
	codecs?: {
		name: "opus" | "VP8" | "VP9" | "H264";
		type: "audio" | "video";
		priority: number;
		payload_type: number;
		rtx_payload_type?: number;
	}[];
	rtc_connection_id?: string;
}

export interface VoiceVideoSchema {
	audio_ssrc: number;
	video_ssrc: number;
	rtx_ssrc?: number;
	user_id?: string;
	streams?: {
		type: "video" | "audio" | "screen";
		rid: string;
		ssrc?: number;
		active?: boolean;
		quality?: number;
		rtx_ssrc?: number;
		max_bitrate?: number;
		max_framerate?: number;
		max_resolution?: { type: string; width: number; height: number };
	}[];
}

export function validateSchema(name: string, data: any): any {
	if (!data || typeof data !== "object") {
		throw new Error(`Invalid payload for ${name}`);
	}
	switch (name) {
		case "VoiceIdentifySchema":
			if (
				typeof data.server_id !== "string" ||
				typeof data.user_id !== "string" ||
				typeof data.session_id !== "string" ||
				typeof data.token !== "string"
			) {
				throw new Error("Invalid VoiceIdentifySchema payload");
			}
			break;
		case "SelectProtocolSchema":
			if (data.protocol !== "webrtc" && data.protocol !== "udp") {
				throw new Error("Invalid SelectProtocolSchema payload");
			}
			break;
		case "VoiceVideoSchema":
			if (typeof data.audio_ssrc !== "number" || typeof data.video_ssrc !== "number") {
				throw new Error("Invalid VoiceVideoSchema payload");
			}
			break;
	}
	return data;
}
