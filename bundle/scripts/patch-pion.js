const fs = require("fs");
const path = require("path");

const file = path.join(__dirname, "../node_modules/@spacebarchat/pion-webrtc/dist/PionSignalingDelegate.js");
if (!fs.existsSync(file)) process.exit(0);

let content = fs.readFileSync(file, "utf8");
let changed = false;

// 1. H.264 rtcp-fb + max bitrate patch
if (!content.includes("nack pli")) {
    content = content.replace(
        "videoCodec.addParam(\"x-google-max-bitrate\", \"2500\");",
        "videoCodec.addParam(\"x-google-max-bitrate\", \"4000\");"
    );

    content = content.replace(
        "const finalOffer = offer.toString().replace(\" NaN \", \" 3984 \").replace(\":actpass\", \":active\");",
        `const h264Pt = videoCodec.getType();
        const videoCodecName = typeof useVp8Primary !== "undefined" && useVp8Primary ? "VP8" : "H264";
        const rtcpFb = \`a=rtpmap:\${h264Pt} \${videoCodecName}/90000\\r\\na=rtcp-fb:\${h264Pt} nack\\r\\na=rtcp-fb:\${h264Pt} nack pli\\r\\na=rtcp-fb:\${h264Pt} ccm fir\\r\\na=rtcp-fb:\${h264Pt} goog-remb\`;
        const finalOffer = offer.toString()
            .replace(" NaN ", " 3984 ")
            .replace(":actpass", ":active")
            .replace(\`a=rtpmap:\${h264Pt} \${videoCodecName}/90000\`, rtcpFb);`
    );
    changed = true;
    console.log("[patch-pion] Applied H.264 rtcp-fb patch!");
}

// 2. VP8 fallback negotiation patch
if (!content.includes("useVp8Primary")) {
    const oldVideoBlock = `        const videoMedia = new MediaInfo("1", "video");
        const videoCodec = new CodecInfo("H264", codecs.find((val) => val.name == "H264")?.payload_type ?? 102);
        videoCodec.setRTX(codecs.find((val) => val.name == "H264")?.rtx_payload_type ?? 103);
        videoCodec.addParam("level-asymmetry-allowed", "1");
        videoCodec.addParam("packetization-mode", "1");
        videoCodec.addParam("profile-level-id", "42e01f");
        videoCodec.addParam("x-google-max-bitrate", "4000");
        videoMedia.addCodec(videoCodec);`;

    const newVideoBlock = `        const videoMedia = new MediaInfo("1", "video");
        const h264Offer = codecs.find((val) => val.name == "H264");
        const vp8Offer = codecs.find((val) => val.name == "VP8");
        const useVp8Primary = !h264Offer && !!vp8Offer;
        const videoCodec = useVp8Primary
            ? new CodecInfo("VP8", vp8Offer.payload_type ?? 96)
            : new CodecInfo("H264", h264Offer?.payload_type ?? 102);
        if (useVp8Primary) {
            if (vp8Offer.rtx_payload_type) videoCodec.setRTX(vp8Offer.rtx_payload_type);
        } else {
            videoCodec.setRTX(h264Offer?.rtx_payload_type ?? 103);
            videoCodec.addParam("level-asymmetry-allowed", "1");
            videoCodec.addParam("packetization-mode", "1");
            videoCodec.addParam("profile-level-id", "42e01f");
            videoCodec.addParam("x-google-max-bitrate", "4000");
        }
        videoMedia.addCodec(videoCodec);
        if (!useVp8Primary && vp8Offer) {
            const vp8Fallback = new CodecInfo("VP8", vp8Offer.payload_type ?? 96);
            if (vp8Offer.rtx_payload_type) vp8Fallback.setRTX(vp8Offer.rtx_payload_type);
            videoMedia.addCodec(vp8Fallback);
        }`;

    if (content.includes(oldVideoBlock)) {
        content = content.replace(oldVideoBlock, newVideoBlock);
        content = content.replace(
            "const rtcpFb = `a=rtpmap:${h264Pt} H264/90000\\r\\na=rtcp-fb:${h264Pt} nack\\r\\na=rtcp-fb:${h264Pt} nack pli\\r\\na=rtcp-fb:${h264Pt} ccm fir\\r\\na=rtcp-fb:${h264Pt} goog-remb`;",
            "const videoCodecName = useVp8Primary ? \"VP8\" : \"H264\";\n        const rtcpFb = `a=rtpmap:${h264Pt} ${videoCodecName}/90000\\r\\na=rtcp-fb:${h264Pt} nack\\r\\na=rtcp-fb:${h264Pt} nack pli\\r\\na=rtcp-fb:${h264Pt} ccm fir\\r\\na=rtcp-fb:${h264Pt} goog-remb`;"
        );
        content = content.replace(
            ".replace(`a=rtpmap:${h264Pt} H264/90000`, rtcpFb);",
            ".replace(`a=rtpmap:${h264Pt} ${videoCodecName}/90000`, rtcpFb);"
        );
        changed = true;
        console.log("[patch-pion] Applied VP8 fallback patch!");
    }
}

// 3. updateSDP renegotiation patch
if (!content.includes("updateSDP renegotiation invoked")) {
    content = content.replace(
        `updateSDP(offer) {\n        throw new Error("Method not implemented.");\n    }`,
        `async updateSDP(offer, client) {\n        console.log("[WebRTC] updateSDP renegotiation invoked");\n        if (client) return await this.onOffer(client, offer, []);\n    }`
    );
    changed = true;
    console.log("[patch-pion] Applied updateSDP patch!");
}


// 4. Disable TWCC on video/audio so Chromium uses REMB/NACK instead of decaying to 30kbps
if (!content.includes("/* twcc disabled */")) {
    content = content.replace(
        "if (transportWideCcHeaderId > -1) {\n            videoMedia.addExtension(transportWideCcHeaderId, \"http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01\");\n        }",
        "/* twcc disabled */"
    );
    content = content.replace(
        "if (transportWideCcHeaderId > -1) {\n                audioMedia.addExtension(transportWideCcHeaderId, \"http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01\");\n            }",
        "/* twcc disabled */"
    );
    changed = true;
    console.log("[patch-pion] Disabled TWCC in favor of REMB!");
}

if (changed) {
    fs.writeFileSync(file, content);
} else {
    console.log("[patch-pion] All patches already applied.");
}
