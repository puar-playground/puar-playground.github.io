/* cymatics.js — Chladni-style particle simulation driven by the audio's strongest frequencies.
 *
 * A square plate vibrating in mode (m, n) has the standing wave  φ(x,y) = cos(mπx)cos(nπy) − cos(nπx)cos(mπy).
 * Sand on the plate is shaken off the moving parts and collects on the nodal lines (φ = 0).
 * Here each strong spectral peak is mapped to a mode (higher frequency → more complex mode); the modes are blended,
 * and thousands of particles random-walk with a step size proportional to |φ|, so they pile up on the nodal lines.
 * The nodal lines themselves are also drawn as a soft glow. This is a simulation for the eye, not a measurement.
 */
import { rgbAt } from './palettes.js';

const MAXMODE = 16, F_LO = 50, F_HI = 8000, TAB = 1024;

// cos(kπx) lookup tables, so the inner loop does no trigonometry
const COS = [];
for (let k = 0; k <= MAXMODE; k++) { const t = new Float32Array(TAB + 1); for (let i = 0; i <= TAB; i++) t[i] = Math.cos((k * Math.PI * i) / TAB); COS.push(t); }

const MODES = [];
for (let m = 0; m <= MAXMODE; m++) for (let n = m + 1; n <= MAXMODE; n++) MODES.push([m, n, m * m + n * n]);

/** Map a frequency to a plate mode: log-frequency sets how complex (how high m²+n²) the pattern is. */
export function modeFor(f) {
  const u = Math.max(0, Math.min(1, Math.log(Math.max(f, F_LO) / F_LO) / Math.log(F_HI / F_LO)));
  const r = 1.8 + 12.6 * u, r2 = r * r;
  let best = MODES[0], bd = 1e9;
  for (const m of MODES) { const d = Math.abs(m[2] - r2) + (m[0] === 0 ? 3 : 0); if (d < bd) { bd = d; best = m; } }
  return best;
}

export class Cymatics {
  constructor(n = 16000) {
    this.n = n; this.x = new Float32Array(n); this.y = new Float32Array(n); this.b = new Uint8Array(n);
    for (let i = 0; i < n; i++) { this.x[i] = Math.random(); this.y[i] = Math.random(); }
    this.modes = new Map();      // "m,n" → { m, n, w, target }
    this.energy = 0; this.pulse = 0; this.drive = [];
    this.fc = document.createElement('canvas'); this.fc.width = this.fc.height = 110; this.fimg = this.fc.getContext('2d').createImageData(110, 110);
  }

  /** peaks: [{ f, amp }] with amp in 0..1. Called every frame. */
  setPeaks(peaks) {
    for (const md of this.modes.values()) md.target = 0;
    this.drive = [];
    const use = peaks.slice().sort((a, b) => b.amp - a.amp).slice(0, 3);      // the three strongest give a clear, symmetric pattern
    let tot = 0; for (const p of use) tot += p.amp * p.amp;
    for (const p of use) {
      const [m, n] = modeFor(p.f), key = m + ',' + n;
      let md = this.modes.get(key); if (!md) { md = { m, n, w: 0, target: 0 }; this.modes.set(key, md); }
      md.target += tot ? (p.amp * p.amp) / tot : 0;
      this.drive.push({ f: p.f, m, n, share: tot ? (p.amp * p.amp) / tot : 0 });
    }
    const e = use.length ? Math.max(...use.map((p) => p.amp)) : 0;
    this.pulse = Math.max(0, e - this.energy) * 3 + this.pulse * 0.85;     // brightens on sudden rises (beats)
    this.energy += (e - this.energy) * 0.15;
  }

  _field(ms, inv, px, py) {
    const ix = (px * TAB) | 0, iy = (py * TAB) | 0;
    let a = 0;
    for (let q = 0; q < ms.length; q++) { const md = ms[q], cm = COS[md.m], cn = COS[md.n]; a += md.w * (cm[ix] * cn[iy] - cn[ix] * cm[iy]); }
    return Math.abs(a) * inv;
  }

  step() {
    let sum = 0;
    for (const [k, md] of this.modes) { md.w += (md.target - md.w) * 0.1; if (md.w < 0.004 && md.target === 0) this.modes.delete(k); else sum += md.w; }
    this.ms = [...this.modes.values()]; this.inv = sum > 1e-6 ? 1 / sum : 0;
    const ms = this.ms, inv = this.inv, n = this.n, x = this.x, y = this.y, b = this.b;
    const gain = 0.05 * (0.3 + 0.9 * this.energy + 0.5 * Math.min(1, this.pulse)), rest = 0.0005;
    for (let i = 0; i < n; i++) {
      const a = this._field(ms, inv, x[i], y[i]), s = gain * a + rest;
      let px = x[i] + (Math.random() - 0.5) * 2 * s, py = y[i] + (Math.random() - 0.5) * 2 * s;
      px = px < 0 ? -px : px > 1 ? 2 - px : px; py = py < 0 ? -py : py > 1 ? 2 - py : py;
      x[i] = px; y[i] = py; b[i] = Math.min(5, (a * 9) | 0);   // colour bucket: 0 = on a nodal line
    }
  }

  draw(canvas, lut, d) {
    const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const bg = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.7);
    bg.addColorStop(0, '#0b1020'); bg.addColorStop(1, '#03050a'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const side = Math.max(60, Math.min(W - 40 * d, H - 74 * d)), ox = (W - side) / 2, oy = 14 * d;
    const lift = 0.35 + 0.65 * Math.min(1, this.energy + this.pulse * 0.4);

    // soft glowing nodal lines (field evaluated on a coarse grid and scaled up)
    const R = 110, ms = this.ms || [], inv = this.inv || 0, img = this.fimg.data;
    if (ms.length) {
      for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
        const a = this._field(ms, inv, (i + 0.5) / R, (j + 0.5) / R), v = Math.exp(-(a * a) / (2 * 0.075 * 0.075));
        const li = Math.round((0.3 + 0.7 * v) * 255) * 3, o = (j * R + i) * 4;
        img[o] = lut[li]; img[o + 1] = lut[li + 1]; img[o + 2] = lut[li + 2]; img[o + 3] = 255 * v * 0.7 * lift;
      }
      this.fc.getContext('2d').putImageData(this.fimg, 0, 0);
      g.save(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.globalCompositeOperation = 'lighter';
      g.drawImage(this.fc, ox, oy, side, side); g.restore();
    }
    g.strokeStyle = 'rgba(160,190,255,.16)'; g.lineWidth = d; g.strokeRect(ox - 0.5, oy - 0.5, side + 1, side + 1);

    // particles: bright halo pass, then crisp core, both additive
    const n = this.n, x = this.x, y = this.y, b = this.b, ps = Math.max(1.3 * d, side / 520);
    g.save(); g.globalCompositeOperation = 'lighter';
    for (let pass = 0; pass < 2; pass++) {
      const sz = pass ? ps : ps * 3.2;
      for (let bk = 0; bk < 6; bk++) {
        const u = 1 - bk / 6;
        g.fillStyle = rgbAt(lut, 0.35 + 0.65 * u); g.globalAlpha = pass ? (0.25 + 0.75 * u) * Math.min(1, lift + 0.2) : 0.05 + 0.07 * u;
        g.beginPath();
        for (let i = 0; i < n; i++) if (b[i] === bk) g.rect(ox + x[i] * side - sz / 2, oy + y[i] * side - sz / 2, sz, sz);
        g.fill();
      }
    }
    g.restore();

    // info card (left) and note (under the plate)
    g.textBaseline = 'top'; g.textAlign = 'left';
    const rows = this.drive.length ? this.drive.map((p) => `${p.f >= 1000 ? (p.f / 1000).toFixed(2) + ' kHz' : Math.round(p.f) + ' Hz'}  →  mode (${p.m}, ${p.n})   ${Math.round(p.share * 100)}%`) : ['no signal at the playhead'];
    g.font = `${12 * d}px ui-monospace, Menlo, monospace`;
    const cw = Math.max(...rows.map((s) => g.measureText(s).width), 220 * d) + 24 * d, ch = (44 + rows.length * 17) * d;
    const roomy = (W - side) / 2 > cw + 16 * d;      // in a narrow panel the card would sit on top of the plate, so show only the title
    g.fillStyle = 'rgba(8,10,16,.72)'; g.strokeStyle = 'rgba(255,255,255,.14)'; g.lineWidth = d;
    g.beginPath(); g.roundRect(12 * d, 12 * d, roomy ? cw : 190 * d, roomy ? ch : 30 * d, 8 * d); g.fill(); g.stroke();
    g.fillStyle = '#e8edf7'; g.font = `bold ${13 * d}px ui-sans-serif, system-ui, sans-serif`; g.fillText('CYMATICS · Chladni plate', 24 * d, 22 * d);
    g.fillStyle = '#9fb0cc'; g.font = `${12 * d}px ui-monospace, Menlo, monospace`;
    if (roomy) rows.forEach((s, i) => g.fillText(s, 24 * d, (46 + i * 17) * d));
    g.textAlign = 'center'; g.textBaseline = 'bottom'; g.fillStyle = '#6f7d96'; g.font = `${11 * d}px ui-sans-serif, system-ui, sans-serif`;
    const note = 'Simulation: sand collects on the nodal lines of a plate driven by the strongest frequencies at the playhead. Not a physical measurement.';
    g.fillText(g.measureText(note).width < W - 20 * d ? note : 'Simulation, not a physical measurement.', W / 2, H - 10 * d);
  }
}
