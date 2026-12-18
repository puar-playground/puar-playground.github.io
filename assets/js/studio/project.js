/* project.js — multitrack data model. Clips reference immutable AudioBuffers, so edits are non-destructive. */

import { defaultFx, cloneFx } from './fx.js';

const PALETTE =['#ff6b9d', '#7cc4ff', '#ffd166', '#8ce99a', '#b197fc', '#ffa94d', '#63e6be', '#f783ac'];
let uid = 1;

export class Project {
  constructor() { this.tracks = []; this.sr = 48000; this.markers = []; }   // markers: [{t, name}] section boundaries

  duration() {
    let d = 0;
    for (const t of this.tracks) for (const c of t.clips) d = Math.max(d, c.start + c.dur);
    return d;
  }

  addTrack(buffer, name) {
    const t = {
      id: uid++, name, rev: 0, gain: 1, width: 1, mute: false, solo: false, fx: defaultFx(),
      color: PALETTE[this.tracks.length % PALETTE.length],
      clips: [{ buffer, srcOff: 0, start: 0, dur: buffer.duration, gain: 1 }],
    };
    this.tracks.push(t);
    return t;
  }

  byId(id) { return this.tracks.find((t) => t.id === id) || null; }
  removeTrack(id) { this.tracks = this.tracks.filter((t) => t.id !== id); }
  audible(t) { return this.tracks.some((x) => x.solo) ? t.solo : !t.mute; }

  snapshot() {
    const s = this.tracks.map((t) => ({ ...t, fx: cloneFx(t.fx), clips: t.clips.map((c) => ({ ...c })) }));
    s.markers = this.markers.map((m) => ({ ...m }));
    return s;
  }
  restore(snap) {
    this.markers = (snap.markers || []).map((m) => ({ ...m }));
    this.tracks = snap.map((t) => ({ ...t, fx: cloneFx(t.fx), rev: t.rev + 1, clips: t.clips.map((c) => ({ ...c })) }));
  }

  /** Split the clip under time t into two clips. Returns true if a split happened. */
  splitAt(track, t) {
    const i = track.clips.findIndex((c) => t > c.start + 0.002 && t < c.start + c.dur - 0.002);
    if (i < 0) return false;
    const c = track.clips[i], d = t - c.start;
    const right = { ...c, srcOff: c.srcOff + d, start: t, dur: c.dur - d };
    c.dur = d;
    track.clips.splice(i + 1, 0, right);
    track.rev++;
    return true;
  }

  /** Remove the time range [a,b] from a track (leaves a gap; nothing after it moves). */
  deleteRange(track, a, b) {
    this.splitAt(track, a); this.splitAt(track, b);
    const before = track.clips.length;
    track.clips = track.clips.filter((c) => !(c.start >= a - 0.002 && c.start + c.dur <= b + 0.002));
    track.rev++;
    return before - track.clips.length;
  }

  /** Keep only [a,b] (seconds) on every track; the kept region moves to time 0. */
  cropTo(a, b) {
    for (const t of this.tracks) {
      const out = [];
      for (const c of t.clips) {
        const s = Math.max(a, c.start), e = Math.min(b, c.start + c.dur);
        if (e - s > 1e-4) out.push({ ...c, srcOff: c.srcOff + (s - c.start), start: s - a, dur: e - s });
      }
      t.clips = out; t.rev++;
    }
  }
}

/**
 * Samples [s0, s1) of a track as one signal.
 * kind: 'mix' | 'L' | 'R' | 'M' | 'S'. Mono sources: L=R=M=mix, S=0.
 */
export function channelSamples(track, kind, sr, s0, s1) {
  const out = new Float32Array(Math.max(0, s1 - s0));
  for (const c of track.clips) {
    const cs = Math.round(c.start * sr), ce = cs + Math.round(c.dur * sr);
    const o0 = Math.max(s0, cs), o1 = Math.min(s1, ce);
    if (o1 <= o0) continue;
    const buf = c.buffer, nch = buf.numberOfChannels;
    const L = buf.getChannelData(0), R = nch > 1 ? buf.getChannelData(1) : L;
    const base = Math.round(c.srcOff * sr) - cs, g = c.gain;
    for (let o = o0; o < o1; o++) {
      const i = o + base;
      let v;
      switch (kind) {
        case 'L': v = L[i]; break;
        case 'R': v = R[i]; break;
        case 'M': v = (L[i] + R[i]) * 0.5; break;
        case 'S': v = nch > 1 ? (L[i] - R[i]) * 0.5 : 0; break;
        default: v = nch > 1 ? (L[i] + R[i]) * 0.5 : L[i];
      }
      out[o - s0] += v * g;
    }
  }
  return out;
}

/** Peak (abs) over a track's clips, including clip gain. */
export function trackPeak(track) {
  let peak = 0;
  for (const c of track.clips) {
    const buf = c.buffer, sr = buf.sampleRate;
    const s0 = Math.floor(c.srcOff * sr), s1 = Math.min(buf.length, Math.ceil((c.srcOff + c.dur) * sr));
    let p = 0;
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = s0; i < s1; i++) { const v = Math.abs(d[i]); if (v > p) p = v; }
    }
    peak = Math.max(peak, p * c.gain);
  }
  return peak;
}
