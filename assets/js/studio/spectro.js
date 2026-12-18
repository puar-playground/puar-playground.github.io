/* spectro.js — on-demand spectrogram: view-dependent STFT cache, 2D viewport mapping and rendering. */
import { stftRegion } from './dsp.js';
import { channelSamples } from './project.js';

export const KINDS = { mix: ['mix'], L: ['L'], R: ['R'], LR: ['L', 'R'], M: ['M'], S: ['S'], MS: ['M', 'S'] };
export const KIND_LABEL = { mix: 'Mix', L: 'L', R: 'R', M: 'Mid', S: 'Side' };

// ── Frequency scales ──
const hz2mel = (f) => 2595 * Math.log10(1 + f / 700);
const mel2hz = (m) => 700 * (Math.pow(10, m / 2595) - 1);
export function scaleOf(mode) {
  if (mode === 'linear') return { fwd: (f) => f, inv: (s) => s, lo: 0 };
  if (mode === 'log') return { fwd: (f) => Math.log(Math.max(f, 1)), inv: Math.exp, lo: 20 };
  return { fwd: hz2mel, inv: mel2hz, lo: 0 };
}

/** Map vertical position v∈[0,1] (0 = bottom) to Hz inside viewport [f0,f1]. */
export function vToHz(mode, fv, v) {
  const sc = scaleOf(mode), s0 = sc.fwd(fv.f0), s1 = sc.fwd(fv.f1);
  return sc.inv(s0 + v * (s1 - s0));
}
export function hzToV(mode, fv, f) {
  const sc = scaleOf(mode), s0 = sc.fwd(fv.f0), s1 = sc.fwd(fv.f1);
  return (sc.fwd(Math.max(f, sc.lo || 1e-3)) - s0) / (s1 - s0);
}
export function fullFreqView(mode, nyq) { return { f0: scaleOf(mode).lo, f1: nyq }; }

/** Zoom/pan helpers operating in scale space so mel/log feel uniform. */
export function zoomFreq(mode, fv, nyq, v, k) {
  const sc = scaleOf(mode), lo = sc.fwd(sc.lo), hi = sc.fwd(nyq);
  const s0 = sc.fwd(fv.f0), s1 = sc.fwd(fv.f1), sAt = s0 + v * (s1 - s0);
  let n = Math.min(hi - lo, Math.max((s1 - s0) * k, (hi - lo) * 0.004));
  let a = sAt - v * n;
  a = Math.max(lo, Math.min(hi - n, a));
  return { f0: sc.inv(a), f1: sc.inv(a + n) };
}
export function panFreq(mode, fv, nyq, dv) {
  const sc = scaleOf(mode), lo = sc.fwd(sc.lo), hi = sc.fwd(nyq);
  const s0 = sc.fwd(fv.f0), s1 = sc.fwd(fv.f1), n = s1 - s0;
  const a = Math.max(lo, Math.min(hi - n, s0 + dv * n));
  return { f0: sc.inv(a), f1: sc.inv(a + n) };
}

export const fmtHz = (f) => (f >= 1000 ? +(f / 1000).toFixed(f >= 10000 ? 1 : 2) + 'k' : String(Math.round(f)));

export function freqTicks(mode, fv, heightPx, minGapPx) {
  const out = [];
  if (mode === 'linear') {
    const raw = (fv.f1 - fv.f0) / Math.max(2, heightPx / minGapPx);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    for (let f = Math.ceil(fv.f0 / step) * step; f <= fv.f1; f += step) if (f > 0) out.push(f);
    return out;
  }
  const mults = [1, 1.5, 2, 3, 4, 5, 6, 8];
  const cand = [];
  for (let m = 1; m <= 10000; m *= 10) for (const x of mults) { const f = x * m; if (f >= fv.f0 && f <= fv.f1 && f >= 10) cand.push(f); }
  let lastY = Infinity;
  for (const f of cand) {
    const y = (1 - hzToV(mode, fv, f)) * heightPx;
    if (Math.abs(lastY - y) >= minGapPx || lastY === Infinity) {
      // prefer round labels (1,2,5) when thinning: accept all that fit
      out.push(f); lastY = y;
    }
  }
  return out;
}

// ── Cache of STFT regions ──
const MAX_CELLS = 12e6;

export class SpectroCache {
  constructor() { this.map = new Map(); this.jobs = new Map(); }

  key(track, kind, fft) { return track.id + '|' + kind + '|' + fft; }
  get(track, kind, fft) {
    const e = this.map.get(this.key(track, kind, fft));
    return e && e.rev === track.rev ? e : null;
  }
  clear() { this.map.clear(); }

  /** Desired hop for the current view (samples per frame). */
  wantHop(view, W, sr, fft) {
    return Math.max(fft / 8, Math.min(fft / 2, Math.round((view.dur * sr) / Math.max(1, W))));
  }

  isValid(track, kind, fft, view, W, sr) {
    const e = this.get(track, kind, fft);
    if (!e) return false;
    const want = this.wantHop(view, W, sr, fft);
    return e.t0 <= view.start + 1e-6 && e.t1 >= view.start + view.dur - 1e-6 && e.res.hop <= want * 1.5;
  }

  async ensure(project, track, kind, fft, view, W, D, onProgress) {
    const sr = project.sr, k = this.key(track, kind, fft);
    if (this.isValid(track, kind, fft, view, W, sr)) return false;
    const token = Symbol();
    this.jobs.set(k, token);
    const bins = fft / 2 + 1, maxFrames = Math.floor(MAX_CELLS / bins);
    let hop = this.wantHop(view, W, sr, fft);
    let pad = view.dur * 0.5;
    let t0 = Math.max(0, view.start - pad), t1 = Math.min(D, view.start + view.dur + pad);
    while ((t1 - t0) * sr / hop > maxFrames && pad > view.dur * 0.02) {
      pad *= 0.6; t0 = Math.max(0, view.start - pad); t1 = Math.min(D, view.start + view.dur + pad);
    }
    if ((t1 - t0) * sr / hop > maxFrames) hop = Math.ceil(((t1 - t0) * sr) / maxFrames);
    const base = Math.round(t0 * sr);
    const frames = Math.max(1, Math.ceil(((t1 - t0) * sr) / hop));
    const res = await stftRegion({
      getSignal: (s0, s1) => channelSamples(track, kind, sr, s0, s1),
      base, hop, frames, fft,
      isStale: () => this.jobs.get(k) !== token,
      onProgress,
    });
    if (!res) return false;
    this.map.set(k, { rev: track.rev, t0, t1, res });
    return true;
  }
}

// ── Rendering ──
/**
 * Draw one panel into ImageData `img` at rows [y0, y0+h). Returns nothing.
 */
export function renderPanel(img, W, y0, h, entry, opts) {
  const { sr, view, fview, mode, floor, lut } = opts, px = img.data;
  if (!entry) return;
  const res = entry.res, span = -floor, nyq = sr / 2, binScale = (res.bins - 1) / nyq, maxBin = res.bins - 1;
  const lo = new Float32Array(h), hi = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    hi[y] = vToHz(mode, fview, 1 - y / h) * binScale;
    lo[y] = vToHz(mode, fview, 1 - (y + 1) / h) * binScale;
  }
  const rowVal = (off, y) => {
    const b0 = lo[y], b1 = hi[y];
    if (b1 - b0 <= 1) {
      const bc = Math.max(0, Math.min(maxBin - 1e-3, (b0 + b1) / 2)), i = bc | 0, fr = bc - i;
      return res.data[off + i] * (1 - fr) + res.data[off + i + 1] * fr;
    }
    let db = -200;
    const i0 = Math.max(0, Math.ceil(b0)), i1 = Math.min(maxBin, Math.floor(b1));
    for (let i = i0; i <= i1; i++) { const v = res.data[off + i]; if (v > db) db = v; }
    return db;
  };
  const spp = (view.dur * sr) / W;              // samples per pixel
  const smooth = res.hop / spp > 1.5;           // frames wider than pixels → interpolate in time
  for (let x = 0; x < W; x++) {
    const ff = (((view.start + ((x + 0.5) / W) * view.dur) * sr) - res.base) / res.hop;
    if (ff < -0.5 || ff > res.frames - 0.5) continue;
    const fa = Math.max(0, Math.min(res.frames - 1, Math.floor(ff)));
    const fb = Math.min(res.frames - 1, fa + 1), w = smooth ? Math.max(0, Math.min(1, ff - fa)) : 0;
    const offA = fa * res.bins, offB = fb * res.bins, fn = Math.round(ff);
    const offN = Math.max(0, Math.min(res.frames - 1, fn)) * res.bins;
    for (let y = 0; y < h; y++) {
      const db = smooth ? rowVal(offA, y) * (1 - w) + rowVal(offB, y) * w : rowVal(offN, y);
      let u = (db - floor) / span; u = u < 0 ? 0 : u > 1 ? 1 : u;
      const k = ((u * 255) | 0) * 3, p = ((y0 + y) * W + x) * 4;
      px[p] = lut[k]; px[p + 1] = lut[k + 1]; px[p + 2] = lut[k + 2]; px[p + 3] = 255;
    }
  }
}
