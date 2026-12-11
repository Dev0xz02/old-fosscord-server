const fs = require("fs");
const path = require("path");

const file = path.join(__dirname, "../node_modules/@spacebarchat/pion-webrtc/dist/PionSignalingDelegate.js");
if (!fs.existsSync(file)) process.exit(0);

let content = fs.readFileSync(file, "utf8");
if (content.includes("nack pli")) {
    console.log("[patch-pion] Already patched.");
    process.exit(0);
}

content = content.replace(
    'videoCodec.addParam("x-google-max-bitrate", "2500");',
    'videoCodec.addParam("x-google-max-bitrate", "4000");'
);

content = content.replace(
    'const finalOffer = offer.toString().replace(" NaN ", " 3984 ").replace(":actpass", ":active");',
    `const h264Pt = videoCodec.getType();
        const rtcpFb = \`a=rtpmap:\${h264Pt} H264/90000\\r\\na=rtcp-fb:\${h264Pt} nack\\r\\na=rtcp-fb:\${h264Pt} nack pli\\r\\na=rtcp-fb:\${h264Pt} ccm fir\\r\\na=rtcp-fb:\${h264Pt} goog-remb\`;
        const finalOffer = offer.toString()
            .replace(" NaN ", " 3984 ")
            .replace(":actpass", ":active")
            .replace(\`a=rtpmap:\${h264Pt} H264/90000\`, rtcpFb);`
);

fs.writeFileSync(file, content);
console.log("[patch-pion] Applied H.264 rtcp-fb patch!");
