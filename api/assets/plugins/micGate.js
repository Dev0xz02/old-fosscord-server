(() => {
    const TAIL_HOLD_MS = 250;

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

        console.log("[MicGate] Patched WebRTC Connection to emit speaking from op:5");
    }

    const timer = setInterval(() => {
        const { Input, Output, Connection } = findClasses();
        if (Input) patchInput(Input);
        if (Output) patchOutput(Output);
        if (Connection) patchConnection(Connection);
        if (Input && Output && Connection) clearInterval(timer);
    }, 100);
})();
