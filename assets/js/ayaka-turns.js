// When to reply and when Ayaka has been interrupted: the turn-taking rules of the voice conversation.
//
// This file only decides; it does not touch the page or the audio. ayaka-chat.js gives it the events (the VAD hears
// speech or silence, microphone and speaker levels) and the actions it may take (lower Ayaka's voice, stop her,
// recognize what was said, send a message). Every decision is written to the debug log (?debug=1 on the chat page).
//
// The rules, in short:
//   reply:      the visitor pauses END_PAUSE seconds (longer, UNFINISHED_PAUSE, when the words sound unfinished)
//   interrupt:  speech while Ayaka speaks lowers her voice at once; after CONFIRM seconds the words are recognized,
//               and she stops only for real words: not a backchannel (嗯, 对, yeah), not her own voice (echo)
//   rethink:    speech while Ayaka is still thinking cancels the request; both sentences are sent together

(function () {
  // ------------------------------------------------------------------ settings (the numbers to tune)
  const CONFIG = {
    END_PAUSE: 0.8,           // 停顿多少秒算说完（秒）
    UNFINISHED_PAUSE: 1.6,    // 话像没说完时（嗯、然后、and…），多等多少秒
    CONFIRM: 0.6,             // 绫华说话时，访客说话持续多少秒后确认是否打断
    GIVE_UP: 1.5,             // 疑似打断多少秒内未确认，就恢复绫华的音量
    DUCK_VOLUME: 0.2,         // 疑似打断时，绫华的音量降到多少（0–1）
    ECHO_RATIO: 0.35,         // 麦克风音量低于「绫华音量 × 这个数」时，当作回声，不理会
    MIN_CHARS: 2,             // 至少几个汉字（或几个英文单词）才算真的在说话
    ECHO_OVERLAP: 0.6,        // 识别出的字有多大比例和绫华正在说的话相同，就当作回声
  };

  // Backchannels: the visitor is listening, not taking the turn
  const BACKCHANNELS = new Set([
    "嗯", "嗯嗯", "嗯哼", "哦", "噢", "喔", "啊", "哈", "哈哈", "呵呵", "对", "对对", "对的", "是", "是的", "是啊", "好",
    "好的", "好啊", "行", "可以", "没错", "确实", "真的", "真的吗", "是吗", "这样啊", "原来如此", "明白", "懂了", "收到",
    "yeah", "yes", "yep", "yup", "ok", "okay", "right", "sure", "uh huh", "mhm", "mm", "hmm", "oh", "ah", "i see", "cool",
    "nice", "got it", "really",
  ]);
  // The visitor will probably go on
  const UNFINISHED = /(嗯|呃|那个|然后|就是|还有|而且|但是|不过|所以|因为|如果|比如|还是|或者|和|跟|的|地|得|在|把|被|给|对于|关于|\b(?:and|but|so|or|because|if|um|uh|like|the|a|an|to|of|with|about)\b)$/i;

  function clean(text) {
    return (text || "").toLowerCase().replace(/[\s,.?!，。？！、…~～'"]+/g, " ").trim();
  }

  // Number of words: Hanzi count one each, English words one each
  function size(text) {
    const t = clean(text);
    return (t.match(/[\u4e00-\u9fff]/g) || []).length + (t.match(/[a-z]+/g) || []).length;
  }

  function isBackchannel(text) {
    const t = clean(text);
    if (BACKCHANNELS.has(t)) return true;
    // 嗯嗯嗯, 对对对, ok ok
    return t.split(" ").every((w) => BACKCHANNELS.has(w)) || /^(.)\1+$/.test(t.replace(/ /g, ""));
  }

  // Share of the recognized characters (or words) that also occur in what Ayaka is saying
  function overlap(heard, said) {
    const units = (s) => clean(s).match(/[\u4e00-\u9fff]|[a-z]+/g) || [];
    const h = units(heard);
    if (!h.length) return 0;
    const s = new Set(units(said));
    return h.filter((u) => s.has(u)).length / h.length;
  }

  class Turns {
    // io: {ayakaState() -> "idle" | "thinking" | "speaking", ayakaText() -> what she is saying, duck(on),
    //      stopAyaka(), cancelThinking() -> the visitor's unanswered words, recognize(take) -> Promise<text>,
    //      drop(), send(text), show(text, final), ring(progress or null), debug(line)}
    constructor(io, config) {
      this.io = io;
      this.config = Object.assign({}, CONFIG, config || {});
      this.speaking = false;   // the VAD hears the visitor now
      this.phase = "idle";     // idle | hearing (a turn of the visitor) | suspect (maybe an interruption) | ignored
      this.since = 0;          // when the current speech started
      this.carry = "";         // words of an earlier turn, sent with this one (rethink)
      this.levels = { mic: 0, out: 0 };
      this.timers = {};
      this.token = 0;          // invalidates recognitions that were started for an earlier state
    }

    log(text) {
      this.io.debug(`[${this.phase}] ${text}`);
    }

    clear(name) {
      if (this.timers[name]) {
        clearTimeout(this.timers[name]);
        clearInterval(this.timers[name]);
        delete this.timers[name];
      }
    }

    onLevels(mic, out) {
      this.levels = { mic, out };
    }

    onVad(speaking) {
      this.speaking = speaking;
      return speaking ? this.speechStarted() : this.speechStopped();
    }

    speechStarted() {
      const c = this.config;
      this.since = performance.now();
      this.clear("end");
      this.io.ring(null);
      const ayaka = this.io.ayakaState();
      if (this.phase === "hearing") {
        this.log("visitor goes on");
        return;
      }
      if (ayaka === "speaking") {
        const { mic, out } = this.levels;
        if (out > 0 && mic < out * c.ECHO_RATIO) {
          this.phase = "ignored";
          this.log(`speech while Ayaka speaks, but mic ${mic.toFixed(3)} < out ${out.toFixed(3)} × ${c.ECHO_RATIO}: echo`);
          return;
        }
        this.phase = "suspect";
        this.io.duck(true);
        this.log("speech while Ayaka speaks: her voice lowered, checking the words");
        this.timers.confirm = setTimeout(() => this.confirm(), c.CONFIRM * 1000);
        this.timers.giveUp = setTimeout(() => this.release("not confirmed in time"), c.GIVE_UP * 1000);
        return;
      }
      this.phase = "hearing";
      if (ayaka === "thinking") {
        this.log("speech while Ayaka thinks: checking the words");
        this.timers.confirm = setTimeout(() => this.confirm(), c.CONFIRM * 1000);
      } else {
        this.log("visitor starts speaking");
      }
    }

    async speechStopped() {
      if (this.phase === "ignored") {
        this.phase = "idle";
        this.io.drop();
        return;
      }
      if (this.phase === "suspect") {
        if (this.timers.confirm) {
          this.clear("confirm");
          this.confirm(); // short speech: check it now
        }
        return;
      }
      if (this.phase === "hearing") {
        if (this.timers.confirm) {
          this.clear("confirm");
          await this.confirm(); // spoken while Ayaka thinks: is it a correction?
          if (this.speaking) return;
        }
        if (this.phase === "hearing") this.pause();
      }
    }

    // Is this speech an interruption (Ayaka speaking) or a correction (Ayaka thinking)?
    async confirm() {
      this.clear("confirm");
      const token = ++this.token;
      const text = await this.io.recognize(false);
      if (token !== this.token) return;
      const c = this.config;
      const said = this.io.ayakaText();
      let reason = "";
      if (size(text) < c.MIN_CHARS) reason = "too short";
      else if (isBackchannel(text)) reason = "a backchannel";
      else if (said && overlap(text, said) >= c.ECHO_OVERLAP) reason = `echo of her own words (${Math.round(overlap(text, said) * 100)}% the same)`;

      if (this.phase === "suspect") {
        if (reason) return this.release(`"${text}" is ${reason}`);
        this.clear("giveUp");
        this.log(`"${text}": interruption, Ayaka stops`);
        this.io.stopAyaka();
        this.phase = "hearing";
        this.io.show(text, false);
        if (!this.speaking) this.pause();
      } else if (this.phase === "hearing" && this.io.ayakaState() === "thinking") {
        if (reason) {
          this.log(`"${text}" while Ayaka thinks is ${reason}: she goes on`);
          if (!this.speaking) {
            this.io.drop();
            this.io.show(null);
            this.phase = "idle";
          }
          return;
        }
        this.carry = this.io.cancelThinking();
        this.log(`"${text}": the visitor goes on, the request is cancelled; earlier words: "${this.carry}"`);
        this.io.show((this.carry ? this.carry + " " : "") + text, false);
      }
    }

    // Not an interruption after all: Ayaka's voice comes back
    release(why) {
      this.clear("confirm");
      this.clear("giveUp");
      this.token++;
      this.log(`${why}: not an interruption, her voice comes back`);
      this.io.duck(false);
      this.io.drop();
      this.phase = "idle";
    }

    // The visitor paused: wait, then take the turn
    async pause() {
      if (this.phase !== "hearing") return;
      const token = ++this.token;
      const text = await this.io.recognize(false);
      if (token !== this.token || this.speaking) return;
      if (size(text) < 1 && !this.carry) {
        this.log("only noise, nothing to send");
        this.io.drop();
        this.io.show(null);
        this.phase = "idle";
        return;
      }
      this.io.show((this.carry ? this.carry + " " : "") + text, false);
      const c = this.config;
      const unfinished = UNFINISHED.test(clean(text)) || size(text) < c.MIN_CHARS;
      const wait = (unfinished ? c.UNFINISHED_PAUSE : c.END_PAUSE) * 1000;
      this.log(`pause after "${text}": ${unfinished ? "sounds unfinished, " : ""}waiting ${wait / 1000} s`);
      const start = performance.now();
      this.timers.end = setInterval(() => {
        const p = (performance.now() - start) / wait;
        if (p < 1) return this.io.ring(p);
        this.clear("end");
        this.io.ring(null);
        this.endTurn();
      }, 50);
    }

    // The visitor clicked send, or the pause is over
    async endTurn() {
      this.clear("end");
      this.io.ring(null);
      const token = ++this.token;
      const text = await this.io.recognize(true);
      if (token !== this.token) return;
      const all = ((this.carry ? this.carry + " " : "") + text).trim();
      this.carry = "";
      this.phase = "idle";
      if (!all) {
        this.io.show(null);
        return;
      }
      this.log(`turn over: sending "${all}"`);
      this.io.show(all, true);
      this.io.send(all);
    }

    reset() {
      for (const name of Object.keys(this.timers)) this.clear(name);
      this.token++;
      this.phase = "idle";
      this.carry = "";
      this.io.ring(null);
      this.io.duck(false);
    }
  }

  window.AyakaTurns = { Turns, CONFIG, isBackchannel, overlap, size };
})();
