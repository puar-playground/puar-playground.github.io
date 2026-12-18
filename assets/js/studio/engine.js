/* engine.js — multitrack playback and offline mixdown (same scheduling code for both). */
import { makeFx, defaultFx, fxTail } from './fx.js';

/** Stereo width stage: M/S matrix. width 1 = unchanged, 0 = mono, 2 = twice as wide. */
function makeWidth(ctx, w) {
  const input = ctx.createGain();
  input.channelCount = 2; input.channelCountMode = 'explicit'; input.channelInterpretation = 'speakers';
  const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
  const ll = ctx.createGain(), rr = ctx.createGain(), rl = ctx.createGain(), lr = ctx.createGain();
  input.connect(split);
  split.connect(ll, 0); split.connect(rl, 1); split.connect(lr, 0); split.connect(rr, 1);
  ll.connect(merge, 0, 0); rl.connect(merge, 0, 0); lr.connect(merge, 0, 1); rr.connect(merge, 0, 1);
  const set = (v, ramp) => {
    const a = (1 + v) / 2, b = (1 - v) / 2, t = ctx.currentTime;
    for (const [n, x] of [[ll, a], [rr, a], [rl, b], [lr, b]]) { if (ramp) n.gain.setTargetAtTime(x, t, 0.01); else n.gain.value = x; }
  };
  set(w, false);
  return { input, output: merge, set };
}

/** Schedule all clips of `tracks` for [from, to] onto `dest`. Returns per-track gain and width nodes. */
function schedule(ctx, dest, project, tracks, from, to, when, live) {
  const gains = new Map(), widths = new Map(), fxs = new Map();
  for (const t of tracks) {
    const g = ctx.createGain();
    g.gain.value = live ? (project.audible(t) ? t.gain : 0) : t.gain;
    const ws = makeWidth(ctx, t.width == null ? 1 : t.width);
    const fxn = makeFx(ctx, t.fx || defaultFx());
    ws.output.connect(fxn.input); fxn.output.connect(g); g.connect(dest);
    gains.set(t.id, g); widths.set(t.id, ws); fxs.set(t.id, fxn);
    for (const c of t.clips) {
      const cs = c.start, ce = c.start + c.dur;
      const s = Math.max(cs, from), e = Math.min(ce, to);
      if (e - s <= 1e-4) continue;
      const src = ctx.createBufferSource();
      src.buffer = c.buffer;
      let node = src;
      if (c.gain !== 1) { const cg = ctx.createGain(); cg.gain.value = c.gain; src.connect(cg); node = cg; }
      node.connect(ws.input);
      src.start(when + (s - from), c.srcOff + (s - cs), e - s);
    }
  }
  return { gains, widths, fxs };
}

export class Engine {
  constructor(project) {
    this.project = project;
    this.ctx = null; this.analyser = null; this.liveBuf = null;
    this.play = null;  // {t0, from, to, sources..., gains}
  }

  ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.project.sr = this.ctx.sampleRate;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048; this.analyser.smoothingTimeConstant = 0.7;
      this.liveBuf = new Uint8Array(this.analyser.frequencyBinCount);
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  /** Resolve once the context is actually running (must be called from a user gesture). */
  async unlock() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* unsupported */ }
    const ctx = this.ensure();
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 800))]);
    }
    return ctx.state === 'running';
  }

  decode(arrayBuffer) { return this.ensure().decodeAudioData(arrayBuffer); }

  get playing() { return !!this.play; }

  start(from, to) {
    this.stop();
    const ctx = this.ensure();
    const when = ctx.currentTime + 0.03;
    const { gains, widths, fxs } = schedule(ctx, this.analyser, this.project, this.project.tracks, from, to, when, true);
    this.play = { when, from, to, gains, widths, fxs };
  }

  stop() {
    if (!this.play) return;
    // Disconnecting the per-track gains silences all scheduled sources at once.
    for (const g of this.play.gains.values()) g.disconnect();
    this.play = null;
  }

  /** Current position in seconds (clamped to the play window), or null when stopped. */
  pos() {
    if (!this.play) return null;
    const p = this.play;
    return Math.min(p.to, p.from + Math.max(0, this.ctx.currentTime - p.when));
  }

  /** Apply mute/solo/gain changes to the running mix. */
  applyGains() {
    if (!this.play) return;
    for (const t of this.project.tracks) {
      const g = this.play.gains.get(t.id);
      if (g) g.gain.setTargetAtTime(this.project.audible(t) ? t.gain : 0, this.ctx.currentTime, 0.01);
      const w = this.play.widths.get(t.id);
      if (w) w.set(t.width == null ? 1 : t.width, true);
      const f = this.play.fxs.get(t.id);
      if (f && t.fx) f.update(t.fx, true);
    }
  }

  /** Render [t0, t1] of the audible mix, or of the given track(s) regardless of mute/solo, to a stereo AudioBuffer. */
  async render(t0, t1, onlyTrack) {
    const sr = this.project.sr;
    const tracks = onlyTrack ? (Array.isArray(onlyTrack) ? onlyTrack : [onlyTrack]) : this.project.tracks.filter((t) => this.project.audible(t));
    const tail = Math.max(0, ...tracks.map((t) => fxTail(t.fx)));   // let the reverb ring out after the last sample
    const len = Math.max(1, Math.round((t1 - t0 + tail) * sr));
    const off = new OfflineAudioContext(2, len, sr);
    schedule(off, off.destination, this.project, tracks, t0, t1, 0, false);
    return off.startRendering();
  }
}
