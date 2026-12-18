/* codecs.js — encoders for the export formats. Everything runs in the browser.
 *   WAV 16/24-bit   written directly
 *   FLAC            own lossless encoder (fixed predictors + Rice coding)
 *   MP3             lamejs (LAME port, LGPL), loaded only when MP3 is chosen — see vendor/LAME-LICENSE.txt
 *   M4A (AAC)       the browser's WebCodecs AudioEncoder, wrapped in an MP4 container written here
 */

export const FORMATS = {
  wav16: { label: 'WAV (16-bit)', ext: 'wav', mime: 'audio/wav' },
  wav24: { label: 'WAV (24-bit)', ext: 'wav', mime: 'audio/wav' },
  flac: { label: 'FLAC (lossless)', ext: 'flac', mime: 'audio/flac' },
  mp3: { label: 'MP3', ext: 'mp3', mime: 'audio/mpeg', lossy: true },
  m4a: { label: 'M4A (AAC)', ext: 'm4a', mime: 'audio/mp4', lossy: true },
};

const tick = () => new Promise((r) => setTimeout(r, 0));   // let the page repaint between chunks of work
const chansOf = (buf) => { const c = []; for (let i = 0; i < buf.numberOfChannels; i++) c.push(buf.getChannelData(i)); return c; };

/** Encode an AudioBuffer. opts: { kbps } for the lossy formats. onProgress(0..1). Returns a Blob. */
export async function encodeAudio(buf, fmt, opts = {}, onProgress = () => {}) {
  if (fmt === 'wav16') return encodeWav(buf, 16, onProgress);
  if (fmt === 'wav24') return encodeWav(buf, 24, onProgress);
  if (fmt === 'flac') return encodeFlac(buf, 16, onProgress);
  if (fmt === 'mp3') return encodeMp3(buf, opts.kbps || 192, onProgress);
  if (fmt === 'm4a') return encodeM4a(buf, opts.kbps || 192, onProgress);
  throw new Error('Unknown format ' + fmt);
}

/** Can this browser write M4A (AAC)? */
export async function m4aSupported(sampleRate = 48000, channels = 2) {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return false;
  try { const r = await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate, numberOfChannels: channels, bitrate: 192000 }); return !!r.supported; }
  catch { return false; }
}

// ───────────────────────── WAV ─────────────────────────
async function encodeWav(buf, bits, onProgress) {
  const ch = buf.numberOfChannels, n = buf.length, bps = bits / 8, dataLen = n * ch * bps;
  const ab = new ArrayBuffer(44 + dataLen), v = new DataView(ab);
  const wr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wr(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); wr(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * ch * bps, true);
  v.setUint16(32, ch * bps, true); v.setUint16(34, bits, true); wr(36, 'data'); v.setUint32(40, dataLen, true);
  const chans = chansOf(buf), scale = bits === 16 ? 32768 : 8388608;
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const x = Math.max(-1, Math.min(1, chans[c][i])), q = Math.max(-scale, Math.min(scale - 1, Math.round(x * scale)));
      if (bits === 16) { v.setInt16(o, q, true); o += 2; } else { v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255); o += 3; }
    }
    if ((i & 0x3ffff) === 0) { onProgress(i / n); await tick(); }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

// ───────────────────────── FLAC ─────────────────────────
const CRC8 = new Uint8Array(256), CRC16 = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  let c = i; for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 255 : (c << 1) & 255; CRC8[i] = c;
  let d = i << 8; for (let k = 0; k < 8; k++) d = d & 0x8000 ? ((d << 1) ^ 0x8005) & 0xffff : (d << 1) & 0xffff; CRC16[i] = d;
}
const crc8 = (a, s, e) => { let c = 0; for (let i = s; i < e; i++) c = CRC8[c ^ a[i]]; return c; };
const crc16 = (a, s, e) => { let c = 0; for (let i = s; i < e; i++) c = ((c << 8) & 0xffff) ^ CRC16[(c >> 8) ^ a[i]]; return c; };

class BitWriter {
  constructor() { this.a = new Uint8Array(1 << 16); this.len = 0; this.cur = 0; this.nb = 0; }
  _push(b) { if (this.len === this.a.length) { const t = new Uint8Array(this.a.length * 2); t.set(this.a); this.a = t; } this.a[this.len++] = b; }
  put(v, n) {   // v: unsigned integer < 2^32 (or any size when n <= 8 chunks), n: number of bits
    while (n > 0) {
      const take = Math.min(8 - this.nb, n); n -= take;
      const bits = Math.floor(v / Math.pow(2, n)) % (1 << take);
      this.cur = (this.cur << take) | bits; this.nb += take;
      if (this.nb === 8) { this._push(this.cur); this.cur = 0; this.nb = 0; }
    }
  }
  signed(v, n) { this.put(v < 0 ? v + Math.pow(2, n) : v, n); }
  align() { if (this.nb) this.put(0, 8 - this.nb); }
}

function utf8Number(w, x) {   // FLAC's UTF-8-style coding of the frame number
  if (x < 0x80) { w.put(x, 8); return; }
  let n = x < 0x800 ? 2 : x < 0x10000 ? 3 : x < 0x200000 ? 4 : x < 0x4000000 ? 5 : 6;
  w.put(((0xff00 >> n) & 0xff) | Math.floor(x / Math.pow(2, 6 * (n - 1))), 8);
  for (let i = n - 2; i >= 0; i--) w.put(0x80 | (Math.floor(x / Math.pow(2, 6 * i)) & 0x3f), 8);
}

function encodeSubframe(w, x, n, bps) {
  let constant = true; for (let i = 1; i < n; i++) if (x[i] !== x[0]) { constant = false; break; }
  if (constant) { w.put(0, 8); w.signed(x[0], bps); return; }          // type 000000 (CONSTANT)
  let best = 0, bestSum = Infinity;                                   // pick the fixed predictor (order 0-4) with the smallest residual
  for (let ord = 0; ord <= 4 && ord < n; ord++) {
    let s = 0;
    for (let i = ord; i < n; i++) s += Math.abs(resid(x, i, ord));
    if (s < bestSum) { bestSum = s; best = ord; }
  }
  const ord = best, m = n - ord, res = new Int32Array(m);
  for (let i = 0; i < m; i++) res[i] = resid(x, i + ord, ord);
  w.put(0, 1); w.put(8 + ord, 6); w.put(0, 1);                       // subframe header: FIXED order, no wasted bits
  for (let i = 0; i < ord; i++) w.signed(x[i], bps);                  // warm-up samples
  // choose the Rice partition order
  const zz = new Uint32Array(m); for (let i = 0; i < m; i++) zz[i] = ((res[i] << 1) ^ (res[i] >> 31)) >>> 0;
  let bestPo = 0, bestBits = Infinity, bestKs = null;
  for (let po = 0; po <= 5; po++) {
    const parts = 1 << po; if (n % parts || (n >> po) <= ord) break;
    let bits = 0; const ks = [];
    for (let p = 0; p < parts; p++) {
      const s = p === 0 ? 0 : (p * (n >> po)) - ord, e = (p + 1) * (n >> po) - ord, cnt = e - s;
      let sum = 0; for (let i = s; i < e; i++) sum += zz[i];
      const k0 = Math.max(0, Math.min(14, Math.floor(Math.log2(Math.max(1, sum / cnt)))));
      let bk = k0, bb = Infinity;
      for (let k = Math.max(0, k0 - 1); k <= Math.min(14, k0 + 1); k++) { let t = cnt * (k + 1); for (let i = s; i < e; i++) t += zz[i] >>> k; if (t < bb) { bb = t; bk = k; } }
      ks.push(bk); bits += 4 + bb;
    }
    if (bits < bestBits) { bestBits = bits; bestPo = po; bestKs = ks; }
  }
  w.put(0, 2); w.put(bestPo, 4);
  const parts = 1 << bestPo;
  for (let p = 0; p < parts; p++) {
    const s = p === 0 ? 0 : (p * (n >> bestPo)) - ord, e = (p + 1) * (n >> bestPo) - ord, k = bestKs[p];
    w.put(k, 4);
    for (let i = s; i < e; i++) { const u = zz[i]; w.put(0, u >>> k); w.put(1, 1); if (k) w.put(u & ((1 << k) - 1), k); }
  }
}
function resid(x, i, ord) {
  switch (ord) {
    case 0: return x[i];
    case 1: return x[i] - x[i - 1];
    case 2: return x[i] - 2 * x[i - 1] + x[i - 2];
    case 3: return x[i] - 3 * x[i - 1] + 3 * x[i - 2] - x[i - 3];
    default: return x[i] - 4 * x[i - 1] + 6 * x[i - 2] - 4 * x[i - 3] + x[i - 4];
  }
}

async function encodeFlac(buf, bps, onProgress) {
  const ch = Math.min(8, buf.numberOfChannels), total = buf.length, sr = buf.sampleRate, BS = 4096;
  const src = chansOf(buf), scale = Math.pow(2, bps - 1), parts = [];
  let minFrame = Infinity, maxFrame = 0, frameNo = 0;
  for (let start = 0; start < total; start += BS) {
    const n = Math.min(BS, total - start), w = new BitWriter();
    w.put(0x3ffe, 14); w.put(0, 1); w.put(0, 1);                        // sync, reserved, fixed block size
    w.put(n === BS ? 12 : n - 1 < 256 ? 6 : 7, 4); w.put(0, 4);         // block size code, sample rate from STREAMINFO
    w.put(ch - 1, 4); w.put(bps === 16 ? 4 : 6, 3); w.put(0, 1);        // independent channels, sample size
    utf8Number(w, frameNo++);
    if (n !== BS) w.put(n - 1, n - 1 < 256 ? 8 : 16);
    w.put(crc8(w.a, 0, w.len), 8);
    for (let c = 0; c < ch; c++) {
      const x = new Int32Array(n);
      for (let i = 0; i < n; i++) x[i] = Math.max(-scale, Math.min(scale - 1, Math.round(Math.max(-1, Math.min(1, src[c][start + i])) * scale)));
      encodeSubframe(w, x, n, bps);
    }
    w.align(); w.put(crc16(w.a, 0, w.len), 16);
    const bytes = w.a.slice(0, w.len); parts.push(bytes);
    minFrame = Math.min(minFrame, bytes.length); maxFrame = Math.max(maxFrame, bytes.length);
    if (frameNo % 64 === 0) { onProgress(start / total); await tick(); }
  }
  const h = new BitWriter();
  const bs = Math.min(BS, total);
  h.put(bs, 16); h.put(bs, 16); h.put(minFrame === Infinity ? 0 : minFrame, 24); h.put(maxFrame, 24);
  h.put(sr, 20); h.put(ch - 1, 3); h.put(bps - 1, 5); h.put(Math.floor(total / 4294967296), 4); h.put(total % 4294967296, 32);
  for (let i = 0; i < 16; i++) h.put(0, 8);                              // MD5 left unset (allowed by the spec)
  const head = new Uint8Array(4 + 4 + 34);
  head.set([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, 34]); head.set(h.a.subarray(0, 34), 8);
  return new Blob([head, ...parts], { type: 'audio/flac' });
}

// ───────────────────────── MP3 (lamejs) ─────────────────────────
let lamePromise = null;
function loadLame() {
  if (globalThis.lamejs && globalThis.lamejs.Mp3Encoder) return Promise.resolve();
  if (!lamePromise) lamePromise = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('./vendor/lame.min.js', import.meta.url).href;
    s.onload = () => (globalThis.lamejs && globalThis.lamejs.Mp3Encoder ? res() : rej(new Error('MP3 encoder did not load')));
    s.onerror = () => { lamePromise = null; rej(new Error('Could not load the MP3 encoder')); };
    document.head.appendChild(s);
  });
  return lamePromise;
}
async function encodeMp3(buf, kbps, onProgress) {
  await loadLame();
  const sr = buf.sampleRate;
  if (![48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000].includes(sr)) throw new Error('MP3 supports up to 48 kHz; this project is ' + sr + ' Hz');
  const ch = buf.numberOfChannels >= 2 ? 2 : 1, src = chansOf(buf), n = buf.length;
  const enc = new globalThis.lamejs.Mp3Encoder(ch, sr, kbps), out = [], BLK = 1152 * 8;
  const toI16 = (f, s, e) => { const a = new Int16Array(e - s); for (let i = s; i < e; i++) { const x = Math.max(-1, Math.min(1, f[i])); a[i - s] = Math.round(x < 0 ? x * 32768 : x * 32767); } return a; };
  for (let s = 0; s < n; s += BLK) {
    const e = Math.min(n, s + BLK), l = toI16(src[0], s, e);
    const d = ch === 2 ? enc.encodeBuffer(l, toI16(src[1], s, e)) : enc.encodeBuffer(l);
    if (d.length) out.push(d);
    if (((s / BLK) | 0) % 16 === 0) { onProgress(s / n); await tick(); }
  }
  const tail = enc.flush(); if (tail.length) out.push(tail);
  return new Blob(out, { type: 'audio/mpeg' });
}

// ───────────────────────── M4A (AAC in MP4) ─────────────────────────
async function encodeM4a(buf, kbps, onProgress) {
  const sr = buf.sampleRate, ch = Math.min(2, buf.numberOfChannels), n = buf.length;
  if (!(await m4aSupported(sr, ch))) throw new Error('This browser cannot encode AAC. Try Chrome, Edge or Safari, or choose another format.');
  const frames = [], state = { desc: null, err: null };
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d); frames.push(d);
      if (meta && meta.decoderConfig && meta.decoderConfig.description && !state.desc) state.desc = new Uint8Array(meta.decoderConfig.description.buffer ? meta.decoderConfig.description.buffer.slice(meta.decoderConfig.description.byteOffset || 0, (meta.decoderConfig.description.byteOffset || 0) + meta.decoderConfig.description.byteLength) : meta.decoderConfig.description);
    },
    error: (e) => { state.err = e; },
  });
  enc.configure({ codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: ch, bitrate: kbps * 1000 });
  const src = chansOf(buf), BLK = 1024 * 16;
  for (let s = 0; s < n; s += BLK) {
    const e = Math.min(n, s + BLK), len = e - s, planar = new Float32Array(len * ch);
    for (let c = 0; c < ch; c++) planar.set(src[c].subarray(s, e), c * len);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: len, numberOfChannels: ch, timestamp: Math.round((s / sr) * 1e6), data: planar });
    enc.encode(ad); ad.close();
    while (enc.encodeQueueSize > 8) await tick();
    if (state.err) throw state.err;
    if (((s / BLK) | 0) % 8 === 0) { onProgress(s / n); await tick(); }
  }
  await enc.flush(); enc.close();
  if (state.err) throw state.err;
  if (!state.desc) throw new Error('The AAC encoder did not return its configuration');
  return muxM4a(frames, state.desc, sr, ch, n, kbps);
}

function box(type, ...payload) {
  const parts = payload.flat().filter((p) => p != null), len = 8 + parts.reduce((a, p) => a + p.length, 0), out = new Uint8Array(len), dv = new DataView(out.buffer);
  dv.setUint32(0, len); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let o = 8; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const u32 = (...v) => { const a = new Uint8Array(v.length * 4), d = new DataView(a.buffer); v.forEach((x, i) => d.setUint32(i * 4, x >>> 0)); return a; };
const u16 = (...v) => { const a = new Uint8Array(v.length * 2), d = new DataView(a.buffer); v.forEach((x, i) => d.setUint16(i * 2, x)); return a; };
const zeros = (n) => new Uint8Array(n);

function muxM4a(frames, asc, sr, ch, totalSamples, kbps) {
  const N = frames.length, mdatSize = frames.reduce((a, f) => a + f.length, 0), bitrate = kbps * 1000;
  const esds = box('esds', u32(0), Uint8Array.of(
    0x03, 23 + asc.length, 0, 0, 0,                                        // ES_Descriptor
    0x04, 15 + asc.length, 0x40, 0x15, 0, 0, 0, ...u32(bitrate), ...u32(bitrate),   // DecoderConfigDescriptor: AAC, audio stream
    0x05, asc.length, ...asc,                                              // AudioSpecificConfig
    0x06, 1, 0x02));                                                       // SLConfigDescriptor
  const mp4a = box('mp4a', zeros(6), u16(1), zeros(8), u16(ch, 16), u16(0, 0), u32(sr * 65536), esds);
  const stsd = box('stsd', u32(0, 1), mp4a);
  const stts = box('stts', u32(0, 1, N, 1024));
  const stsc = box('stsc', u32(0, 1, 1, N, 1));
  const stsz = box('stsz', u32(0, 0, N), ...frames.map((f) => u32(f.length)));
  const buildMoov = (offset) => {
    const stco = box('stco', u32(0, 1, offset));
    const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
    const minf = box('minf', box('smhd', u32(0), u16(0, 0)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))), stbl);
    const mdia = box('mdia', box('mdhd', u32(0, 0, 0, sr, totalSamples), u16(0x55c4, 0)), box('hdlr', u32(0, 0), Uint8Array.of(0x73, 0x6f, 0x75, 0x6e), zeros(12), Uint8Array.of(0)), minf);
    const dur = totalSamples;   // movie timescale = sample rate, so the same number
    const tkhd = box('tkhd', u32(7, 0, 0, 1, 0, dur), zeros(8), u16(0, 0, 0x0100, 0), u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000), u32(0, 0));
    const mvhd = box('mvhd', u32(0, 0, 0, sr, dur, 0x10000), u16(0x0100, 0), zeros(8), u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000), zeros(24), u32(2));
    return box('moov', mvhd, box('trak', tkhd, mdia));
  };
  const ftyp = box('ftyp', Uint8Array.of(0x4d, 0x34, 0x41, 0x20), u32(0), Uint8Array.of(0x4d, 0x34, 0x41, 0x20, 0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d));
  const moovLen = buildMoov(0).length, offset = ftyp.length + moovLen + 8;
  const mdatHead = u32(8 + mdatSize); const mdat = new Uint8Array(8); mdat.set(mdatHead); mdat.set([0x6d, 0x64, 0x61, 0x74], 4);
  return new Blob([ftyp, buildMoov(offset), mdat, ...frames], { type: 'audio/mp4' });
}
