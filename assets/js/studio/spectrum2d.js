/* spectrum2d.js — instantaneous spectrum curve (frequency vs dB) with peak labels. Also shared by the 3D view for peaks. */
import { vToHz, hzToV, freqTicks, fmtHz } from './spectro.js';
import { rgbAt } from './palettes.js';
import { eqCurveDb, bandColor, EQ_GMAX } from './fx.js';

/** Vertical layout of the plot, shared with the page's hit-testing. EQ gain is drawn on its own ±15 dB scale centred in the plot. */
export const plotBox = (H, d) => { const padT = 24 * d, padB = 30 * d; return { padT, padB, plotH: H - padT - padB }; };
export const eqYofG = (g, H, d) => { const b = plotBox(H, d); return b.padT + b.plotH / 2 - (g / EQ_GMAX) * (b.plotH / 2 - 8 * d); };
export const eqGofY = (y, H, d) => { const b = plotBox(H, d); return Math.max(-EQ_GMAX, Math.min(EQ_GMAX, ((b.padT + b.plotH / 2 - y) / (b.plotH / 2 - 8 * d)) * EQ_GMAX)); };

/** The selected track's EQ curve and its draggable control points on top of the spectrum. */
function drawEq(g, W, H, d, o) {
  const fx = o.eq && o.eq.fx; if (!fx) return;
  const n = Math.max(40, Math.round(W / 3)), fr = new Float32Array(n);
  for (let i = 0; i < n; i++) fr[i] = vToHz(o.mode, o.fview, i / (n - 1));
  const db = eqCurveDb(fx, fr), y0 = eqYofG(0, H, d);
  g.save();
  g.setLineDash([5 * d, 4 * d]); g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = d; g.beginPath(); g.moveTo(0, y0); g.lineTo(W, y0); g.stroke(); g.setLineDash([]);
  g.font = (10 * d) + 'px ui-monospace, Menlo, monospace'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(255,184,214,.7)';
  for (const v of [-EQ_GMAX, -10, 0, 10, EQ_GMAX]) g.fillText('EQ ' + (v > 0 ? '+' : '') + v, 74 * d, eqYofG(v, H, d) - (v === 0 ? 7 * d : 0));
  g.beginPath(); for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * W, y = eqYofG(db[i], H, d); i ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.strokeStyle = fx.eqOn ? '#ff6b9d' : 'rgba(150,150,170,.6)'; g.lineWidth = 2.6 * d; g.shadowColor = 'rgba(255,107,157,.6)'; g.shadowBlur = fx.eqOn ? 8 * d : 0; g.stroke(); g.shadowBlur = 0;
  fx.bands.forEach((b, i) => {
    const v = hzToV(o.mode, o.fview, b.f); if (v < 0 || v > 1) return;
    const x = v * W, y = eqYofG(fx.eqOn ? b.g : 0, H, d), on = o.eq.active === i;
    g.beginPath(); g.arc(x, y, (on ? 9 : 7) * d, 0, 7); g.fillStyle = bandColor(i); g.fill(); g.lineWidth = 2 * d; g.strokeStyle = '#0b0d12'; g.stroke();
    if (on) { g.fillStyle = '#e8edf7'; g.textAlign = 'center'; g.fillText(`${Math.round(b.f)} Hz  ${b.g > 0 ? '+' : ''}${b.g.toFixed(1)} dB  Q ${b.q.toFixed(2)}`, Math.min(W - 90 * d, Math.max(90 * d, x)), Math.max(12 * d, y - 18 * d)); }
  });
  g.restore();
}

/**
 * dB values across `n` columns for the viewport [fview] at time t (or averaged over a selection).
 * Returns { cols: Float32Array(n) } or null when no data covers that time.
 */
export function spectrumColumns(entry, tCenter, sel, fview, mode, sr, n) {
  if (!entry) return null;
  const r = entry.res;
  let f0, f1;
  if (sel && sel.b - sel.a > 0.03) { f0 = (sel.a * sr - r.base) / r.hop; f1 = (sel.b * sr - r.base) / r.hop; }
  else { f0 = f1 = (tCenter * sr - r.base) / r.hop; }
  f0 = Math.max(0, Math.round(f0)); f1 = Math.min(r.frames - 1, Math.round(f1));
  if (f1 < f0 || (sel === null && (tCenter * sr - r.base) / r.hop < -0.5)) return null;
  const step = Math.max(1, Math.floor((f1 - f0 + 1) / 48)), bins = new Float32Array(r.bins);
  let cnt = 0;
  for (let f = f0; f <= f1; f += step) { const o = f * r.bins; for (let b = 0; b < r.bins; b++) bins[b] += Math.pow(10, r.data[o + b] / 10); cnt++; }
  for (let b = 0; b < r.bins; b++) bins[b] = 10 * Math.log10(bins[b] / cnt + 1e-12);
  const nyq = sr / 2, bs = (r.bins - 1) / nyq, out = new Float32Array(n), half = 0.5 / n;
  for (let i = 0; i < n; i++) {
    const v = (i + 0.5) / n, lo = vToHz(mode, fview, Math.max(0, v - half)) * bs, hi = vToHz(mode, fview, Math.min(1, v + half)) * bs;
    if (hi - lo <= 1) { const bc = Math.max(0, Math.min(r.bins - 1.001, (lo + hi) / 2)), b = bc | 0, fr = bc - b; out[i] = bins[b] * (1 - fr) + bins[b + 1] * fr; }
    else { let m = -200; for (let b = Math.max(0, Math.ceil(lo)); b <= Math.min(r.bins - 1, Math.floor(hi)); b++) if (bins[b] > m) m = bins[b]; out[i] = m; }
  }
  return { cols: out };
}

export function smoothCols(cols, amount) {
  const rad = Math.round(amount * 8); if (rad < 1) return cols;
  const o = new Float32Array(cols.length);
  for (let i = 0; i < cols.length; i++) { let s = 0, c = 0; for (let k = -rad; k <= rad; k++) { const j = i + k; if (j >= 0 && j < cols.length) { s += cols[j]; c++; } } o[i] = s / c; }
  return o;
}

export function findPeaks(cols, floor, minSep, count) {
  const cand = [], w = Math.max(3, Math.round(minSep / 3));
  for (let i = w; i < cols.length - w; i++) {
    let isMax = true; for (let k = -w; k <= w; k++) if (cols[i + k] > cols[i]) { isMax = false; break; }
    if (isMax && cols[i] > floor + 14) cand.push(i);
  }
  cand.sort((a, b) => cols[b] - cols[a]);
  const out = [];
  for (const i of cand) { if (out.every((j) => Math.abs(j - i) >= minSep)) out.push(i); if (out.length >= count) break; }
  return out;
}

export function drawSpectrum(canvas, o) {
  const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height, d = o.d;
  g.fillStyle = '#05070b'; g.fillRect(0, 0, W, H);
  const padB = 30 * d, padT = 24 * d, plotH = H - padB - padT;
  const ticks = freqTicks(o.mode, o.fview, W, 56 * d);
  g.font = (11 * d) + 'px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle';
  for (const f of ticks) {
    const x = Math.round(hzToV(o.mode, o.fview, f) * W) + 0.5;
    g.strokeStyle = 'rgba(255,255,255,.07)'; g.beginPath(); g.moveTo(x, padT); g.lineTo(x, H - padB); g.stroke();
    g.fillStyle = '#8591a6'; g.textAlign = 'center'; g.fillText(fmtHz(f), x, H - padB / 2);
  }
  for (let db = 0; db >= o.floor; db -= 20) {
    const y = padT + (-db / -o.floor) * plotH;
    g.strokeStyle = 'rgba(255,255,255,.07)'; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    g.fillStyle = '#5f6b80'; g.textAlign = 'left'; g.fillText(db + ' dB', 6 * d, y - 7 * d);
  }
  const data = o.data;
  if (!data) { g.fillStyle = '#8591a6'; g.textAlign = 'center'; g.fillText('No analysis at this position — move the playhead into the visible time range.', W / 2, H / 2); drawEq(g, W, H, d, o); return; }
  const cols = smoothCols(data.cols, o.smooth), n = cols.length, yOf = (db) => padT + (1 - Math.max(0, Math.min(1, (db - o.floor) / -o.floor))) * plotH;
  const grad = g.createLinearGradient(0, 0, W, 0);
  for (let k = 0; k <= 10; k++) grad.addColorStop(k / 10, rgbAt(o.lut, k / 10));
  g.beginPath(); g.moveTo(0, H - padB);
  for (let i = 0; i < n; i++) g.lineTo((i / (n - 1)) * W, yOf(cols[i]));
  g.lineTo(W, H - padB); g.closePath();
  g.globalAlpha = o.opacity; g.fillStyle = grad; g.fill(); g.globalAlpha = 1;
  g.beginPath(); for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * W, y = yOf(cols[i]); i ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.strokeStyle = grad; g.lineWidth = 2.2 * d; g.shadowColor = 'rgba(255,255,255,.35)'; g.shadowBlur = 6 * d; g.stroke(); g.shadowBlur = 0;
  if (o.peaks) {
    for (const i of findPeaks(cols, o.floor, Math.round(n / 14), 4)) {
      const v = i / (n - 1), x = v * W, y = yOf(cols[i]), f = vToHz(o.mode, o.fview, v);
      const t1 = (f >= 1000 ? (f / 1000).toFixed(2) + ' kHz' : Math.round(f) + ' Hz'), t2 = cols[i].toFixed(1) + ' dB';
      const bw = Math.max(g.measureText(t1).width, g.measureText(t2).width) + 14 * d, bx = Math.max(4 * d, Math.min(W - bw - 4 * d, x - bw / 2)), by = Math.max(4 * d, y - 44 * d);
      g.fillStyle = 'rgba(8,10,16,.88)'; g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = d;
      g.beginPath(); g.roundRect(bx, by, bw, 32 * d, 6 * d); g.fill(); g.stroke();
      g.textAlign = 'center'; g.fillStyle = rgbAt(o.lut, 0.35 + 0.65 * Math.min(1, (cols[i] - o.floor) / -o.floor));
      g.fillText(t1, bx + bw / 2, by + 11 * d); g.fillStyle = '#9aa6bb'; g.fillText(t2, bx + bw / 2, by + 24 * d);
      g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, 3 * d, 0, 6.283); g.fill();
    }
  }
  drawEq(g, W, H, d, o);
}
