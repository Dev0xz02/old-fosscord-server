(() => {
    const TAIL_HOLD_MS = 250;

    // ---------------------------------------------------------
    // 1. Native WebRTC SDP Munger: Kill TWCC starvation & lock 4Mbps
    // ---------------------------------------------------------
    if (!window.__webrtcSdpMunged) {
        window.__webrtcSdpMunged = true;
        const origSetRemoteDescription = RTCPeerConnection.prototype.setRemoteDescription;
        RTCPeerConnection.prototype.setRemoteDescription = function (desc) {
            if (desc && typeof desc.sdp === "string") {
                let sdp = desc.sdp;
                // Strip TWCC completely so Chromium uses REMB/NACK
                sdp = sdp.replace(/a=rtcp-fb:\d+ transport-cc[^\r\n]*\r?\n/g, "");
                sdp = sdp.replace(/a=extmap:\d+ http:\/\/www\.ietf\.org\/id\/draft-holmer-rmcat-transport-wide-cc-extensions-01[^\r\n]*\r?\n/g, "");

                // Ensure goog-remb is enabled on video
                if (sdp.includes("H264/90000") && !sdp.includes("goog-remb")) {
                    sdp = sdp.replace(/(a=rtpmap:(\d+) H264\/90000[^\r\n]*\r?\n)/g, "$1a=rtcp-fb:$2 goog-remb\r\n");
                }

                // Inject 4 Mbps bandwidth on all video sections
                sdp = sdp.replace(/(m=video[^\r\n]*\r?\n)/g, "$1b=AS:4000\r\nb=TIAS:4000000\r\n");

                try {
                    desc = new RTCSessionDescription({ type: desc.type, sdp: sdp });
                } catch (_) {
                    desc.sdp = sdp;
                }
            }
            return origSetRemoteDescription.call(this, desc);
        };
        console.log("[MicGate] Hooked RTCPeerConnection.prototype.setRemoteDescription for 4Mbps REMB");
    }

    // ---------------------------------------------------------
    // 2. Discord Web Audio/Voice & Quality Hooks
    // ---------------------------------------------------------
    function getWebpackRequire() {
        let wp;
        const id = "__micGate_" + Date.now() + "_" + Math.floor(Math.random() * 1e6);
        try {
            if (window.webpackJsonp) {
                window.webpackJsonp.push([[id], { [id]: (_m, _e, r) => { wp = r; } }, [[id]]]);
            } else if (window.webpackChunkdiscord_app) {
                window.webpackChunkdiscord_app.push([[Symbol()], {}, (r) => { wp = r; }]);
            }
        } catch (_) {
            return null;
        }
        return wp || null;
    }

    function findClasses() {
        const wp = getWebpackRequire();
        if (!wp || !wp.c) return { Input: null, Output: null, Connection: null };
        let Input = null;
        let Output = null;
        let Connection = null;

        for (const mod of Object.values(wp.c)) {
            const exp = mod && mod.exports && mod.exports.default;
            if (!exp || !exp.prototype) continue;

            if (
                !Input &&
                typeof exp.prototype.getDelayedStream === "function" &&
                typeof exp.prototype.updateAudioTracks === "function" &&
                typeof exp.prototype.setSpeaking === "function"
            ) {
                Input = exp;
            }

            if (
                !Output &&
                typeof exp.prototype.addTrack === "function" &&
                typeof exp.prototype.setSpeakingFlags === "function" &&
                typeof exp.prototype.updateAudioElement === "function"
            ) {
                Output = exp;
            }

            if (
                !Connection &&
                typeof exp.prototype.setSpeakingFlags === "function" &&
                typeof exp.prototype.createOutput === "function" &&
                typeof exp.prototype.destroyOutput === "function"
            ) {
                Connection = exp;
            }

            if (Input && Output && Connection) break;
        }
        return { Input, Output, Connection };
    }

    function patchInput(Input) {
        if (Input.prototype.__micGatePatched) return;
        Input.prototype.__micGatePatched = true;

        const origEnable = Input.prototype.enable;
        const origEmit = Input.prototype.emit;
        const origSetSpeaking = Input.prototype.setSpeaking;
        const origSetupVAD = Input.prototype.setupVoiceActivity;
        const origDestroy = Input.prototype.destroy;

        function stopTxStream(inst) {
            if (inst._gateTxStream) {
                for (const t of inst._gateTxStream.getTracks()) {
                    try { t.stop(); } catch (_) {}
                }
                inst._gateTxStream = null;
            }
        }

        Input.prototype.enable = function () {
            if (this._gateHoldTimer) {
                clearTimeout(this._gateHoldTimer);
                this._gateHoldTimer = null;
            }
            stopTxStream(this);
            if (this._gateRawStream) {
                this.stream = this._gateRawStream;
                this._gateRawStream = null;
            }
            return origEnable.apply(this, arguments);
        };

        Input.prototype.setupVoiceActivity = function (opts) {
            if (!this._gateRawStream) return origSetupVAD.call(this, opts);
            const cur = this.stream;
            this.stream = this._gateRawStream;
            try {
                return origSetupVAD.call(this, opts);
            } finally {
                this.stream = cur;
            }
        };

        Input.prototype.emit = function (event, ...args) {
            if (event === "stream" && args[0] && typeof args[0].getAudioTracks === "function") {
                stopTxStream(this);
                this._gateRawStream = args[0];
                const rawTracks = args[0].getAudioTracks();
                if (rawTracks.length > 0) {
                    const txTracks = rawTracks.map((t) => t.clone());
                    this._gateTxStream = new MediaStream(txTracks);
                    this.stream = this._gateTxStream;
                    this.updateAudioTracks();
                    return origEmit.call(this, event, this._gateTxStream, ...args.slice(1));
                }
            }
            return origEmit.call(this, event, ...args);
        };

        Input.prototype.updateAudioTracks = function () {
            const rawStream = this._gateRawStream || this.stream;
            if (rawStream) {
                for (const t of rawStream.getAudioTracks()) {
                    t.enabled = !this._mute;
                }
            }
            if (this._gateTxStream) {
                const allow = !this._mute && Boolean(this._gateOpen || this.speaking);
                for (const t of this._gateTxStream.getAudioTracks()) {
                    t.enabled = allow;
                }
            }
        };

        Input.prototype.setSpeaking = function (speaking) {
            origSetSpeaking.call(this, speaking);
            if (this._mute) {
                if (this._gateHoldTimer) {
                    clearTimeout(this._gateHoldTimer);
                    this._gateHoldTimer = null;
                }
                this._gateOpen = false;
                this.updateAudioTracks();
                return;
            }
            if (speaking) {
                if (this._gateHoldTimer) {
                    clearTimeout(this._gateHoldTimer);
                    this._gateHoldTimer = null;
                }
                this._gateOpen = true;
                this.updateAudioTracks();
            } else if (!this._gateHoldTimer) {
                this._gateHoldTimer = setTimeout(() => {
                    this._gateHoldTimer = null;
                    if (!this.speaking || this._mute) {
                        this._gateOpen = false;
                        this.updateAudioTracks();
                    }
                }, TAIL_HOLD_MS);
            }
        };

        Input.prototype.destroy = function () {
            if (this._gateHoldTimer) {
                clearTimeout(this._gateHoldTimer);
                this._gateHoldTimer = null;
            }
            stopTxStream(this);
            if (this._gateRawStream) {
                this.stream = this._gateRawStream;
                this._gateRawStream = null;
            }
            return origDestroy.call(this);
        };

        console.log("[MicGate] Patched Discord Web Input audio gate");
    }

    function patchOutput(Output) {
        if (Output.prototype.__micGateOutputPatched) return;
        Output.prototype.__micGateOutputPatched = true;

        const origOutEmit = Output.prototype.emit;
        Output.prototype.emit = function (event, ...args) {
            if (event === "speaking") return false;
            return origOutEmit.call(this, event, ...args);
        };

        console.log("[MicGate] Patched Output to ignore level-processor speaking events");
    }

    function patchConnection(Connection) {
        if (Connection.prototype.__micGateConnPatched) return;
        Connection.prototype.__micGateConnPatched = true;

        const origSetSpeakingFlags = Connection.prototype.setSpeakingFlags;
        Connection.prototype.setSpeakingFlags = function (userId, flags) {
            const res = origSetSpeakingFlags.call(this, userId, flags);
            this.emit("speaking", userId, flags || 0);
            return res;
        };

        function configureVideoSenders(pc) {
            if (!pc || !pc.getSenders) return;
            for (const s of pc.getSenders()) {
                if (s.track && s.track.kind === "video") {
                    s.track.contentHint = "motion";
                    try {
                        const p = s.getParameters();
                        let changed = false;
                        if (p.degradationPreference !== "maintain-resolution") {
                            p.degradationPreference = "maintain-resolution";
                            changed = true;
                        }
                        if (p.encodings && p.encodings[0]) {
                            if (p.encodings[0].scaleResolutionDownBy !== 1.0) {
                                p.encodings[0].scaleResolutionDownBy = 1.0;
                                changed = true;
                            }
                            if (p.encodings[0].maxBitrate !== 4000000) {
                                p.encodings[0].maxBitrate = 4000000;
                                changed = true;
                            }
                            if (p.encodings[0].maxFramerate !== 30) {
                                p.encodings[0].maxFramerate = 30;
                                changed = true;
                            }
                        }
                        if (changed) s.setParameters(p).catch(() => {});
                    } catch (_) {}
                }
            }
        }

        const origSetStream = Connection.prototype.setStream;
        if (typeof origSetStream === "function") {
            Connection.prototype.setStream = function () {
                const res = origSetStream.apply(this, arguments);
                setTimeout(() => configureVideoSenders(this.pc), 100);
                setTimeout(() => configureVideoSenders(this.pc), 500);
                setTimeout(() => configureVideoSenders(this.pc), 1500);
                return res;
            };
        }

        console.log("[MicGate] Patched WebRTC Connection for op:5 and 30fps HD screen video");
    }

    const timer = setInterval(() => {
        const { Input, Output, Connection } = findClasses();
        if (Input) patchInput(Input);
        if (Output) patchOutput(Output);
        if (Connection) patchConnection(Connection);
        if (Input && Output && Connection) clearInterval(timer);
    }, 100);
})();
