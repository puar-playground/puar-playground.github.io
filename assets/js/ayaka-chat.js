(function () {
  const API_URL = "https://gpt-chat-backend-production.up.railway.app/chat";
  // Pocket Ayaka, run in the browser by ayaka-tts-worker.js; the backend only sends token ids.
  const MODEL_BASE = "https://huggingface.co/puar-playground/pocket-ayaka/resolve/main/onnx/";
  const SCRIPT_BASE = document.currentScript ? new URL(".", document.currentScript.src).href : "/assets/js/";
  // ?v=<build time> of this script (ayaka.md): passed on to the workers and their files, so that a new deploy is
  // used at once instead of the copies the browser keeps for a while
  const VERSION = document.currentScript ? new URL(document.currentScript.src).search : "";
  const WORKER_URL = SCRIPT_BASE + "ayaka-tts-worker.js" + VERSION;
  // Ayaka's ears: Silero VAD + Paraformer (Chinese + English) in sherpa-onnx, run by ayaka-asr-worker.js
  const ASR_WORKER_URL = SCRIPT_BASE + "ayaka-asr-worker.js" + VERSION;
  const ASR_LIB = new URL("../sherpa-onnx/", SCRIPT_BASE).href; // not under assets/lib: that is a git submodule
  const ASR_FILES = [
    { url: "https://huggingface.co/csukuangfj/vad/resolve/main/silero_vad.onnx", path: "silero_vad.onnx" },
    { url: "https://huggingface.co/csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09/resolve/main/model.int8.onnx",
      path: "paraformer.int8.onnx" },
    { url: "https://huggingface.co/csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09/resolve/main/tokens.txt",
      path: "paraformer-tokens.txt" },
  ];
  const VOICE_KEY = "ayaka_voice";
  const DEBUG = new URLSearchParams(location.search).has("debug");

  let sessionId = localStorage.getItem("chat_session_id");
  if (!sessionId) {
    sessionId = crypto.randomUUID();
    localStorage.setItem("chat_session_id", sessionId);
  }

  let history = [];
  let pending = null; // the request in flight: {controller, text, row}

  function debug(line) {
    if (!DEBUG) return;
    const box = document.getElementById("voice-debug");
    if (!box) return;
    const time = new Date().toTimeString().slice(0, 8);
    box.textContent = `${time} ${line}\n` + box.textContent.split("\n").slice(0, 80).join("\n");
  }

  // ---------------------------------------------------------------- voice (Ayaka speaks)

  const voiceSupported = typeof Worker !== "undefined" && typeof WebAssembly !== "undefined" &&
    (window.AudioContext || window.webkitAudioContext);

  const voice = {
    enabled: voiceSupported && localStorage.getItem(VOICE_KEY) !== "off",
    worker: null,
    state: "idle", // idle | loading | ready | failed
    audio: null,
    output: null, // gain (lowered while the visitor may be interrupting) -> analyser -> speakers
    analyser: null,
    nextId: 1,
    current: null, // {id, button, text, sources, done, nextTime}

    status(text) {
      const el = document.getElementById("voice-status");
      if (el) el.textContent = text || "";
    },

    // AudioContext must be created or resumed inside a click or key press (autoplay rules).
    unlock() {
      if (!voiceSupported) return;
      if (!this.audio) {
        this.audio = new (window.AudioContext || window.webkitAudioContext)();
        this.output = this.audio.createGain();
        this.analyser = this.audio.createAnalyser();
        this.analyser.fftSize = 1024;
        this.output.connect(this.analyser).connect(this.audio.destination);
      }
      if (this.audio.state === "suspended") this.audio.resume();
    },

    load() {
      if (!voiceSupported || this.state === "loading" || this.state === "ready") return;
      if (!this.worker) {
        this.worker = new Worker(WORKER_URL, { type: "module" });
        this.worker.onmessage = (e) => this.onMessage(e.data);
        this.worker.onerror = () => this.fail();
      }
      this.state = "loading";
      this.status("绫华正在准备声音… Getting my voice ready…");
      this.worker.postMessage({ type: "load", base: MODEL_BASE });
    },

    fail() {
      this.state = "failed";
      this.status("抱歉，绫华暂时出不了声 Sorry, I cannot speak right now.");
      if (this.current) this.finish(this.current);
    },

    onMessage(m) {
      if (m.type === "progress") {
        const mb = (n) => (n / 1048576).toFixed(0);
        this.status(`绫华正在准备声音 Getting my voice ready… ${mb(m.loaded)}${m.total ? " / " + mb(m.total) : ""} MB`);
      } else if (m.type === "ready") {
        this.state = "ready";
        this.status("");
      } else if (m.type === "audio") {
        if (this.current && this.current.id === m.id) this.play(this.current, m.samples);
      } else if (m.type === "done") {
        if (this.current && this.current.id === m.id) {
          this.current.done = true;
          if (!this.current.sources.size) this.finish(this.current);
        }
      } else if (m.type === "error") {
        console.error("Ayaka voice:", m.message);
        if (m.id === undefined || this.state !== "ready") this.fail();
        else if (this.current && this.current.id === m.id) this.finish(this.current);
      }
    },

    speak(pieces, button, text) {
      if (!voiceSupported || !pieces || !pieces.length || this.state === "failed") return;
      this.stop();
      this.unlock();
      this.load();
      this.duck(false);
      const id = this.nextId++;
      this.current = { id, button, text: text || "", sources: new Set(), done: false, nextTime: 0 };
      if (button) button.classList.add("playing");
      this.worker.postMessage({ type: "speak", id, pieces, temperature: 0.3 });
    },

    play(playback, samples) {
      const ctx = this.audio;
      const buffer = ctx.createBuffer(1, samples.length, 24000);
      buffer.copyToChannel(samples, 0);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(this.output);
      const start = Math.max(ctx.currentTime + 0.05, playback.nextTime);
      source.start(start);
      playback.nextTime = start + buffer.duration;
      playback.sources.add(source);
      source.onended = () => {
        playback.sources.delete(source);
        if (playback.done && !playback.sources.size) this.finish(playback);
      };
    },

    finish(playback) {
      if (playback.button) playback.button.classList.remove("playing");
      if (this.current === playback) this.current = null;
    },

    stop() {
      const playback = this.current;
      if (!playback) return;
      this.worker.postMessage({ type: "cancel", id: playback.id });
      for (const source of playback.sources) {
        source.onended = null;
        try { source.stop(); } catch (e) { /* already stopped */ }
      }
      playback.sources.clear();
      this.finish(playback);
    },

    speaking() {
      return Boolean(this.current);
    },

    // Lower her voice (the visitor may be interrupting) or bring it back
    duck(on) {
      if (!this.output) return;
      const volume = on ? window.AyakaTurns.CONFIG.DUCK_VOLUME : 1;
      this.output.gain.setTargetAtTime(volume, this.audio.currentTime, 0.03);
    },

    // Loudness of what she is saying now, at full volume (before ducking)
    level() {
      if (!this.analyser || !this.current) return 0;
      const data = new Float32Array(this.analyser.fftSize);
      this.analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (const x of data) sum += x * x;
      const gain = this.output.gain.value || 1;
      return Math.sqrt(sum / data.length) / gain;
    },

    render() {
      const button = document.getElementById("voice-button");
      if (!button) return;
      button.textContent = this.enabled ? "🔊" : "🔇";
      button.title = this.enabled ? "语音已开启 Voice on" : "语音已关闭 Voice off";
      button.setAttribute("aria-pressed", String(this.enabled));
    },

    setEnabled(enabled) {
      this.enabled = enabled;
      localStorage.setItem(VOICE_KEY, enabled ? "on" : "off");
      this.render();
      if (enabled) {
        this.unlock();
        this.load();
      } else {
        this.stop();
      }
    },
  };

  // ---------------------------------------------------------------- ears (the visitor speaks)

  const earsSupported = Boolean(voiceSupported && navigator.mediaDevices && navigator.mediaDevices.getUserMedia &&
    typeof AudioWorkletNode !== "undefined");

  const ears = {
    on: false,
    worker: null,
    state: "idle", // idle | loading | ready | failed
    ready: null,   // promise of the loaded models
    mic: null,
    turns: null,
    nextId: 1,
    waiting: new Map(), // recognition id -> resolve
    row: null,          // the grey bubble of what the visitor is saying
    hearing: false,

    load() {
      if (this.ready) return this.ready;
      if (!this.worker) this.worker = new Worker(ASR_WORKER_URL);
      this.state = "loading";
      this.ready = new Promise((resolve, reject) => {
        this.worker.onmessage = (e) => {
          const m = e.data;
          if (m.type === "progress") {
            const mb = (n) => (n / 1048576).toFixed(0);
            voice.status(`绫华正在准备聆听 Getting ready to listen… ${mb(m.loaded)}${m.total ? " / " + mb(m.total) : ""} MB`);
          } else if (m.type === "ready") {
            this.state = "ready";
            voice.status("");
            resolve();
          } else if (m.type === "vad") {
            this.hearing = m.speaking;
            debug(`VAD: ${m.speaking ? "speech" : "silence"}`);
            if (this.turns) this.turns.onVad(m.speaking);
          } else if (m.type === "text") {
            debug(`heard "${m.text}" (${m.seconds.toFixed(1)} s of audio, recognized in ${m.ms} ms)`);
            const done = this.waiting.get(m.id);
            this.waiting.delete(m.id);
            if (done) done(m.text);
          } else if (m.type === "error") {
            console.error("Ayaka ears:", m.message);
            debug(`error: ${m.message}`);
            if (this.state !== "ready") {
              this.state = "failed";
              this.ready = null;
              reject(new Error(m.message));
            }
          }
        };
      });
      this.worker.postMessage({ type: "load", lib: ASR_LIB, version: VERSION, files: ASR_FILES });
      return this.ready;
    },

    recognize(take) {
      if (!this.worker || this.state !== "ready") return Promise.resolve("");
      const id = this.nextId++;
      return new Promise((resolve) => {
        this.waiting.set(id, resolve);
        this.worker.postMessage({ type: "recognize", id, take });
      });
    },

    async start() {
      voice.unlock(); // still inside the click
      if (!voice.enabled) voice.setEnabled(true);
      voice.load();
      this.on = true;
      this.render();
      try {
        await this.load();
        if (!this.on) return;
        this.mic = await window.AyakaMic.open(voice.audio, (samples, rms) => {
          if (this.turns) this.turns.onLevels(rms, voice.level());
          this.worker.postMessage({ type: "audio", samples }, [samples.buffer]);
        });
      } catch (err) {
        console.error("Ayaka ears:", err);
        this.on = false;
        this.render();
        voice.status(err && err.name === "NotAllowedError"
          ? "请允许使用麦克风，绫华才能听见你 Please allow the microphone so that I can hear you."
          : "抱歉，绫华暂时听不见你的声音 Sorry, I cannot hear you right now.");
        return;
      }
      if (!this.on) return this.stop();
      this.turns = new window.AyakaTurns.Turns({
        ayakaState: () => (voice.speaking() ? "speaking" : pending ? "thinking" : "idle"),
        ayakaText: () => (voice.current ? voice.current.text : ""),
        duck: (on) => voice.duck(on),
        stopAyaka: () => interrupted(),
        cancelThinking: () => cancelPending(),
        recognize: (take) => this.recognize(take),
        drop: () => this.worker.postMessage({ type: "drop" }),
        send: (text) => sendMessage(text, true),
        show: (text, final) => this.show(text, final),
        ring: (p) => this.ring(p),
        debug,
      });
      debug("listening");
      this.render();
    },

    stop() {
      this.on = false;
      if (this.mic) this.mic.close();
      this.mic = null;
      if (this.turns) this.turns.reset();
      this.turns = null;
      if (this.worker) this.worker.postMessage({ type: "drop" });
      this.show(null);
      this.render();
      debug("stopped listening");
    },

    // What the visitor is saying, in a pale grey bubble until it is sent
    show(text, final) {
      if (!text || final) {
        if (this.row) this.row.remove();
        this.row = null;
        return;
      }
      if (!this.row) {
        this.row = document.createElement("div");
        this.row.className = "message-row user pending";
        const bubble = document.createElement("div");
        bubble.className = "message user";
        this.row.appendChild(bubble);
      }
      const messages = document.getElementById("messages");
      messages.appendChild(this.row); // always the last row
      this.row.firstChild.textContent = text;
      messages.scrollTop = messages.scrollHeight;
    },

    // The countdown before Ayaka answers: a ring around the microphone button
    ring(p) {
      const button = document.getElementById("mic-button");
      if (!button) return;
      button.classList.toggle("countdown", p !== null);
      button.style.setProperty("--p", p === null ? 0 : p);
    },

    // The button shows who has the turn
    render() {
      const button = document.getElementById("mic-button");
      if (!button) return;
      let state = "off";
      if (this.on) {
        if (this.state !== "ready" || !this.mic) state = "loading";
        else if (voice.speaking()) state = "speaking";
        else if (pending) state = "thinking";
        else if (this.hearing) state = "hearing";
        else state = "listening";
      }
      button.dataset.state = state;
      button.setAttribute("aria-pressed", String(this.on));
      button.title = {
        off: "和绫华说话 Talk to me",
        loading: "绫华正在准备… Getting ready…",
        listening: "绫华在听，点一下停止 I'm listening (click to stop)",
        hearing: "绫华在听，点一下停止 I'm listening (click to stop)",
        thinking: "绫华在想 Let me think",
        speaking: "你随时开口，绫华就会停下来听 Just speak, and I will stop to listen",
      }[state];
      const hint = document.getElementById("mic-hint");
      if (hint) {
        hint.textContent = {
          loading: "绫华正在准备… · Getting ready…",
          listening: "绫华在听，请说吧 · I'm listening",
          hearing: "绫华在听… · I'm listening…",
          thinking: "让绫华想一想… · Let me think…",
          speaking: "你随时开口，绫华就会停下来听 · Just speak, and I will stop to listen",
        }[state] || "";
      }
    },
  };

  // The visitor interrupted Ayaka: she stops, and the history says she did not finish
  function interrupted() {
    voice.stop();
    voice.duck(false);
    const last = history[history.length - 1];
    if (last && last.role === "assistant" && !last.interrupted) {
      last.interrupted = true;
      last.content += "\n（绫华说到这里被访客打断了，访客可能没有听完。）";
    }
  }

  // The visitor went on speaking while Ayaka was thinking: forget the request, keep the words
  function cancelPending() {
    if (!pending) return "";
    const { controller, text, row } = pending;
    pending = null;
    controller.abort();
    if (row) row.remove();
    if (history.length && history[history.length - 1].role === "user") history.pop();
    return text;
  }

  // ---------------------------------------------------------------- chat

  async function sendMessage(spokenText, fromVoice) {
    const input = document.getElementById("user-input");
    const text = (fromVoice ? spokenText : input.value).trim();
    if (!text) return;

    if (voice.enabled) {
      voice.unlock(); // still inside the key press or click
      voice.load();
      voice.stop();
    }
    if (pending) cancelPending(); // typed while she was still thinking: only the newest question counts

    const { row } = appendMessage("user", text);
    history.push({ role: "user", content: text });
    if (!fromVoice) input.value = "";

    const controller = new AbortController();
    const request = { controller, text, row };
    pending = request;
    ears.render();

    try {
      const response = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: sessionId,
          messages: history.map(({ role, content }) => ({ role, content })),
          input: fromVoice ? "voice" : "text",
        }),
        signal: controller.signal,
      });

      const data = await response.json().catch(() => ({}));
      if (pending !== request) return; // cancelled meanwhile
      pending = null;
      if (!response.ok) {
        // The backend says why in Ayaka's words (rate limits, trouble on its side)
        history.pop();
        appendMessage("speech", data.message || "⚠️ Error talking to server.");
        return;
      }

      // Two parts: what Ayaka says (read aloud) and, sometimes, what she writes down (long details)
      const spoken = data.content || "";
      const written = data.text || "";
      if (!spoken && !written) throw new Error("Empty reply");
      history.push({ role: "assistant", content: data.reply || spoken });
      const button = spoken ? appendMessage("speech", spoken, data.speech).button : null;
      if (written) appendMessage("note", written);
      if (voice.enabled && button) voice.speak(data.speech, button, spoken);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (pending === request) pending = null;
      if (history.length && history[history.length - 1].role === "user") history.pop(); // the unanswered message
      appendMessage("speech", "⚠️ Error talking to server.");
    } finally {
      ears.render();
    }
  }

  // The written part may hold ``` fenced blocks: they become <pre>, everything else stays plain text.
  function fillNote(container, text) {
    const parts = text.split(/```[^\n`]*\n?/);
    parts.forEach(function (part, i) {
      if (!part) return;
      if (i % 2 === 1) {
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = part.replace(/\n$/, "");
        pre.appendChild(code);
        container.appendChild(pre);
      } else {
        const span = document.createElement("span");
        span.textContent = part.replace(/^\n+|\n+$/g, "");
        container.appendChild(span);
      }
    });
  }

  // role: user (grey), speech (light blue, what Ayaka says) or note (pink, what she writes down).
  // Returns the row, and the play button of a message that can be read aloud.
  function appendMessage(role, content, speech) {
    const messagesDiv = document.getElementById("messages");
    const row = document.createElement("div");
    row.className = `message-row ${role}`;
    const messageDiv = document.createElement("div");
    messageDiv.className = `message ${role}`;
    if (role === "note") {
      fillNote(messageDiv, content);
    } else {
      const textSpan = document.createElement("span");
      textSpan.textContent = content;
      messageDiv.appendChild(textSpan);
    }
    row.appendChild(messageDiv);

    let button = null;
    if (voiceSupported && speech && speech.length) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "speak-button";
      button.title = "朗读 / 停止  Play / stop";
      button.setAttribute("aria-label", "Play / stop");
      button.addEventListener("click", function () {
        if (voice.current && voice.current.button === button) voice.stop();
        else voice.speak(speech, button, content);
      });
      messageDiv.appendChild(button);
    }

    // the bubble of what the visitor is still saying stays last
    if (ears.row && ears.row.parentNode === messagesDiv) messagesDiv.insertBefore(row, ears.row);
    else messagesDiv.appendChild(row);
    messagesDiv.scrollTop = messagesDiv.scrollHeight;
    return { row, button };
  }

  document.addEventListener("DOMContentLoaded", function () {
    const input = document.getElementById("user-input");
    const button = document.getElementById("send-button");
    const voiceButton = document.getElementById("voice-button");
    const micButton = document.getElementById("mic-button");

    if (voiceButton) {
      if (!voiceSupported) {
        voiceButton.style.display = "none";
      } else {
        voice.render(); // nothing is downloaded until the visitor starts typing or turns the voice on
        voiceButton.addEventListener("click", function () {
          voice.setEnabled(!voice.enabled);
          if (!voice.enabled && ears.on) ears.stop(); // a voice conversation needs her voice
        });
      }
    }

    if (micButton) {
      if (!earsSupported) {
        micButton.style.display = "none";
      } else {
        ears.render();
        micButton.addEventListener("click", function () {
          if (ears.on) ears.stop();
          else ears.start();
        });
        setInterval(() => ears.render(), 200);
      }
    }

    if (DEBUG) {
      const box = document.createElement("pre");
      box.id = "voice-debug";
      document.getElementById("chat-container").appendChild(box);
    }

    // Start the download while the visitor types, so the voice is ready with the first reply.
    input.addEventListener("focus", function () {
      if (voice.enabled) voice.load();
    });

    input.addEventListener("keydown", function (e) {
      // keyCode 229: Safari reports the IME confirm key after composition ends
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        sendMessage();
      }
    });

    button.addEventListener("click", function () {
      // while the visitor is speaking, Send ends the turn at once
      if (ears.turns && ears.turns.phase === "hearing" && !input.value.trim()) ears.turns.endTurn();
      else sendMessage();
    });
  });
})();
