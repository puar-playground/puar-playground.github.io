/* dsp.js — FFT + region-based STFT. Pure functions, no DOM. */

export function makeFft(n) {
  const levels = Math.log2(n) | 0;
  const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2), rev = new Uint32Array(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  for (let i = 0; i < n; i++) {
    let r = 0, x = i;
    for (let j = 0; j < levels; j++) { r = (r << 1) | (x & 1); x >>= 1; }
    rev[i] = r;
  }
  return function fft(re, im) {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = i, k = 0; j < i + half; j++, k += step) {
          const l = j + half;
          const tr = re[l] * cos[k] + im[l] * sin[k];
          const ti = -re[l] * sin[k] + im[l] * cos[k];
          re[l] = re[j] - tr; im[l] = im[j] - ti;
          re[j] += tr; im[j] += ti;
        }
      }
    }
  };
}

const fftCache = new Map();
const getFft = (n) => { if (!fftCache.has(n)) fftCache.set(n, makeFft(n)); return fftCache.get(n); };

/**
 * Compute `frames` STFT frames (dB, 0 dB = full-scale sine) with centers at base + f*hop.
 * getSignal(s0, s1) must return Float32Array(s1 - s0) (zero-padded outside the audio).
 * isStale() lets the caller cancel; returns null if cancelled.
 */
export async function stftRegion({ getSignal, base, hop, frames, fft, isStale, onProgress }) {
  const bins = fft / 2 + 1;
  const data = new Float32Array(frames * bins);
  const win = new Float32Array(fft);
  let wsum = 0;
  for (let i = 0; i < fft; i++) { win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / fft); wsum += win[i]; }
  const norm = 2 / wsum, doFft = getFft(fft);
  const re = new Float32Array(fft), im = new Float32Array(fft);
  const CHUNK = 120;
  for (let f0 = 0; f0 < frames; f0 += CHUNK) {
    const f1 = Math.min(frames, f0 + CHUNK);
    const s0 = base + f0 * hop - fft / 2;
    const sig = getSignal(s0, base + (f1 - 1) * hop + fft / 2);
    for (let f = f0; f < f1; f++) {
      const o0 = (f - f0) * hop;
      for (let i = 0; i < fft; i++) { re[i] = sig[o0 + i] * win[i]; im[i] = 0; }
      doFft(re, im);
      const o = f * bins;
      for (let b = 0; b < bins; b++) {
        const mag = Math.sqrt(re[b] * re[b] + im[b] * im[b]) * norm;
        data[o + b] = 20 * Math.log10(mag + 1e-9);
      }
    }
    if (onProgress) onProgress(f1 / frames);
    await new Promise((r) => setTimeout(r, 0));
    if (isStale && isStale()) return null;
  }
  return { data, bins, frames, hop, fft, base };
}

/* WAV encoder (16-bit PCM) for an AudioBuffer */
export function encodeWav(buf) {
  const ch = buf.numberOfChannels, n = buf.length, bytes = 44 + n * ch * 2;
  const ab = new ArrayBuffer(bytes), v = new DataView(ab);
  const wr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wr(0, 'RIFF'); v.setUint32(4, bytes - 8, true); wr(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * ch * 2, true);
  v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); wr(36, 'data'); v.setUint32(40, n * ch * 2, true);
  const chans = []; for (let c = 0; c < ch; c++) chans.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const x = Math.max(-1, Math.min(1, chans[c][i]));
    v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); o += 2;
  }
  return new Blob([ab], { type: 'audio/wav' });
}
