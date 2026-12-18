/* stereo.js — stereo image analysis: time-aligned correlation / width / balance strips + goniometer. */

const SQ = Math.SQRT1_2;

/** Accumulate L/R energy of a track over [t0,t1] after applying the track's width (M/S) setting. */
function accumulate(track, t0, t1, stride, w, acc) {
  for (const c of track.clips) {
    const s = Math.max(t0, c.start), e = Math.min(t1, c.start + c.dur);
    if (e <= s) continue;
    const buf = c.buffer, bsr = buf.sampleRate, L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
    const i0 = Math.max(0, Math.floor((c.srcOff + (s - c.start)) * bsr)), i1 = Math.min(buf.length, Math.ceil((c.srcOff + (e - c.start)) * bsr));
    const g = c.gain;
    for (let i = i0; i < i1; i += stride) {
      const l = L[i] * g, r = R[i] * g, m = (l + r) * 0.5, sd = (l - r) * 0.5 * w, l2 = m + sd, r2 = m - sd;
      acc.ll += l2 * l2; acc.rr += r2 * r2; acc.lr += l2 * r2; acc.mm += m * m; acc.ss += sd * sd; acc.n++;
    }
  }
}
const newAcc = () => ({ ll: 0, rr: 0, lr: 0, mm: 0, ss: 0, n: 0 });
function metrics(a) {
  const e = a.ll + a.rr;
  if (a.n === 0 || e < 1e-12) return null;
  return {
    corr: a.lr / Math.sqrt(Math.max(a.ll * a.rr, 1e-18)),
    side: a.ss / Math.max(a.mm + a.ss, 1e-18),
    bal: Math.max(-12, Math.min(12, 10 * Math.log10((a.rr + 1e-12) / (a.ll + 1e-12)))),
  };
}

/** Time-aligned strips for the whole visible range. */
export function drawStrips(canvas, track, view, d) {
  const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  g.fillStyle = '#07090d'; g.fillRect(0, 0, W, H);
  if (!track) return;
  const w = track.width == null ? 1 : track.width, sr = track.clips[0] ? track.clips[0].buffer.sampleRate : 48000;
  const strips = [
    { name: 'Correlation  (+1 mono · 0 wide · −1 out of phase)', h: 0.40 },
    { name: 'Width  (side energy share)', h: 0.30 },
    { name: 'Balance  (L ← → R, ±12 dB)', h: 0.30 },
  ];
  let y = 0;
  const geo = strips.map((s) => { const o = { ...s, y0: Math.round(y * H), y1: Math.round((y + s.h) * H) }; y += s.h; return o; });
  const spanSamples = (view.dur / W) * sr, stride = Math.max(1, Math.floor(spanSamples / 48));
  const ds = Math.max(1, Math.round(W / 1000));          // draw columns of ds px for speed on wide screens
  for (let x = 0; x < W; x += ds) {
    const t0 = view.start + (x / W) * view.dur, t1 = t0 + (view.dur / W) * ds;
    const acc = newAcc(); accumulate(track, t0, t1, stride, w, acc);
    const m = metrics(acc); if (!m) continue;
    // correlation: bar from the centre line
    const a = geo[0], mid = (a.y0 + a.y1) / 2, half = (a.y1 - a.y0) / 2 - 4 * d;
    g.fillStyle = `hsl(${Math.round(60 * (m.corr + 1))},80%,55%)`;
    const cy = mid - m.corr * half; g.fillRect(x, Math.min(mid, cy), ds, Math.max(1, Math.abs(mid - cy)));
    // width: bar from the bottom
    const b = geo[1], bh = (b.y1 - b.y0 - 6 * d) * Math.min(1, m.side * 2);
    g.fillStyle = '#7cc4ff'; g.fillRect(x, b.y1 - 3 * d - bh, ds, Math.max(1, bh));
    // balance: bar from the centre
    const c = geo[2], cm = (c.y0 + c.y1) / 2, ch = (c.y1 - c.y0) / 2 - 4 * d, by = cm - (m.bal / 12) * ch;
    g.fillStyle = m.bal >= 0 ? '#ff6b9d' : '#ffd166'; g.fillRect(x, Math.min(cm, by), ds, Math.max(1, Math.abs(cm - by)));
  }
  g.font = (11 * d) + 'px ui-monospace, Menlo, monospace'; g.textBaseline = 'top';
  geo.forEach((s, i) => {
    g.strokeStyle = '#2a3140'; g.beginPath(); g.moveTo(0, s.y1 - 0.5); g.lineTo(W, s.y1 - 0.5); g.stroke();
    if (i !== 1) { g.strokeStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.moveTo(0, (s.y0 + s.y1) / 2 + 0.5); g.lineTo(W, (s.y0 + s.y1) / 2 + 0.5); g.stroke(); }
    g.fillStyle = 'rgba(0,0,0,.55)'; const tw = g.measureText(s.name).width;
    g.fillRect(4 * d, s.y0 + 4 * d, tw + 10 * d, 16 * d);
    g.fillStyle = '#c9d2e3'; g.fillText(s.name, 9 * d, s.y0 + 7 * d);
  });
  if (track.clips.every((c) => c.buffer.numberOfChannels < 2)) {
    g.fillStyle = '#ffd166'; g.fillText('mono source — no stereo information', 9 * d, geo[0].y0 + 24 * d);
  }
}

/** Goniometer (Lissajous, M vertical / S horizontal) with numeric readout for a short window. */
export function drawGonio(canvas, track, win, d) {
  const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height, R = Math.min(W, H) * 0.42, cx = W / 2, cy = H * 0.47;
  g.fillStyle = 'rgba(7,9,13,.92)'; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#2a3140'; g.lineWidth = d; g.strokeRect(0.5, 0.5, W - 1, H - 1);
  g.strokeStyle = 'rgba(255,255,255,.18)';
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R);
  g.moveTo(cx - R * SQ, cy + R * SQ); g.lineTo(cx + R * SQ, cy - R * SQ); g.moveTo(cx - R * SQ, cy - R * SQ); g.lineTo(cx + R * SQ, cy + R * SQ); g.stroke();
  g.font = (10 * d) + 'px ui-monospace, Menlo, monospace'; g.fillStyle = '#8591a6'; g.textBaseline = 'middle'; g.textAlign = 'center';
  g.fillText('M', cx, cy - R - 7 * d); g.fillText('S', cx + R + 8 * d, cy); g.fillText('L', cx - R * SQ - 7 * d, cy - R * SQ - 5 * d); g.fillText('R', cx + R * SQ + 7 * d, cy - R * SQ - 5 * d);
  if (!track || !win) return;
  const w = track.width == null ? 1 : track.width;
  const t0 = Math.max(0, win.t0), t1 = win.t1;
  // gather points
  const pts = [];
  let total = 0; for (const c of track.clips) total += Math.max(0, Math.min(t1, c.start + c.dur) - Math.max(t0, c.start)) * c.buffer.sampleRate;
  const stride = Math.max(1, Math.floor(total / 3000));
  for (const c of track.clips) {
    const s = Math.max(t0, c.start), e = Math.min(t1, c.start + c.dur); if (e <= s) continue;
    const buf = c.buffer, bsr = buf.sampleRate, L = buf.getChannelData(0), Rr = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
    const i0 = Math.max(0, Math.floor((c.srcOff + (s - c.start)) * bsr)), i1 = Math.min(buf.length, Math.ceil((c.srcOff + (e - c.start)) * bsr));
    for (let i = i0; i < i1; i += stride) {
      const l = L[i] * c.gain, r = Rr[i] * c.gain, m = (l + r) * 0.5, sd = (l - r) * 0.5 * w, l2 = m + sd, r2 = m - sd;
      pts.push((l2 - r2) * SQ, (l2 + r2) * SQ);
    }
  }
  let peak = 0.05; for (let i = 0; i < pts.length; i++) peak = Math.max(peak, Math.abs(pts[i]));
  const k = (0.95 / peak) * R;
  g.globalCompositeOperation = 'lighter'; g.fillStyle = 'rgba(255,107,157,.45)';
  for (let i = 0; i < pts.length; i += 2) g.fillRect(cx + pts[i] * k - d, cy - pts[i + 1] * k - d, 2 * d, 2 * d);
  g.globalCompositeOperation = 'source-over';
  const acc = newAcc(); accumulate(track, t0, t1, Math.max(1, Math.floor(total / 20000)), w, acc);
  const m = metrics(acc);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = '#c9d2e3'; g.font = (11 * d) + 'px ui-monospace, Menlo, monospace';
  g.fillText(m ? `Corr ${m.corr >= 0 ? '+' : ''}${m.corr.toFixed(2)}   Side ${(m.side * 100).toFixed(0)}%   Bal ${m.bal >= 0 ? 'R' : 'L'}${Math.abs(m.bal).toFixed(1)}dB` : 'silent', 8 * d, H - 8 * d);
}
