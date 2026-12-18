/* fx.js — per-track EQ + reverb: data model, Web Audio chain, and the editor panel. */

export const defaultFx = () => ({
  eqOn: true,
  bands: [
    { type: 'lowshelf', f: 100, g: 0, q: 0.7 },
    { type: 'peaking', f: 400, g: 0, q: 1 },
    { type: 'peaking', f: 2500, g: 0, q: 1 },
    { type: 'highshelf', f: 8000, g: 0, q: 0.7 },
  ],
  revOn: false, mix: 0.25, decay: 2, pre: 0.02, damp: 0.5,
});
export const MAX_BANDS = 8, EQ_GMAX = 15;
export const BAND_COLORS = ['#ffb86b', '#7cc4ff', '#9be58b', '#ff8fb8', '#c9a2ff', '#ffe066', '#63e6be', '#ff9f80'];
export const bandColor = (i) => BAND_COLORS[i % BAND_COLORS.length];
/** Add a peaking control point; returns its index, or -1 when the EQ is full. */
export function addBand(fx, f, g) {
  if (fx.bands.length >= MAX_BANDS) return -1;
  fx.bands.push({ type: 'peaking', f: Math.max(30, Math.min(16000, f)), g: Math.max(-EQ_GMAX, Math.min(EQ_GMAX, Math.round(g * 2) / 2)), q: 1 });
  return fx.bands.length - 1;
}
let respNode = null;
/** Combined EQ response in dB at the given frequencies (all-zero when the EQ is off). */
export function eqCurveDb(fx, freqs) {
  if (!respNode) respNode = new OfflineAudioContext(1, 1, 44100).createBiquadFilter();
  const n = freqs.length, f = Float32Array.from(freqs), m = new Float32Array(n), p = new Float32Array(n), out = new Float32Array(n);
  if (!fx.eqOn) return out;
  const tot = new Float32Array(n).fill(1);
  for (const b of fx.bands) {
    respNode.type = b.type; respNode.frequency.value = b.f; respNode.gain.value = b.g; respNode.Q.value = b.q;
    respNode.getFrequencyResponse(f, m, p);
    for (let i = 0; i < n; i++) tot[i] *= m[i];
  }
  for (let i = 0; i < n; i++) out[i] = 20 * Math.log10(Math.max(tot[i], 1e-4));
  return out;
}
export const cloneFx = (fx) => JSON.parse(JSON.stringify(fx || defaultFx()));
/** Seconds of reverb tail that an offline render should add after the last sample. */
export const fxTail = (fx) => (fx && fx.revOn ? fx.decay + fx.pre : 0);

// ── Reverb impulse response: decaying noise with progressive high-frequency damping (seeded, so live == export). ──
const irCache = new Map();
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function makeIR(ctx, decay, damp) {
  const sr = ctx.sampleRate, key = `${sr}|${decay.toFixed(2)}|${damp.toFixed(2)}`;
  if (irCache.has(key)) return irCache.get(key);
  const len = Math.max(64, Math.round(decay * sr)), buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch), r = rng(1234 + ch * 777);
    let y = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr, env = Math.exp((-6.9 * t) / decay);
      const a = 1 - damp * 0.96 * Math.min(1, (t / decay) * 1.5);        // one-pole low-pass that closes over time
      const x = (r() * 2 - 1) * env * Math.min(1, i / (0.004 * sr));      // 4 ms fade-in avoids a click at the start
      y += a * (x - y); d[i] = y;
    }
  }
  if (irCache.size > 12) irCache.clear();
  irCache.set(key, buf);
  return buf;
}

/** Build the EQ → reverb chain for one track. `update(fx, ramp)` re-applies all parameters. */
export function makeFx(ctx, fx0) {
  const input = ctx.createGain(), out = ctx.createGain();
  const eqEnd = ctx.createGain();
  let filters = [];
  const rebuild = (bands) => {          // the number of EQ points can change, so the filter chain is rebuilt when it does
    input.disconnect(); filters.forEach((f) => f.disconnect());
    filters = bands.map((b) => { const f = ctx.createBiquadFilter(); f.type = b.type; return f; });
    let prev = input; for (const f of filters) { prev.connect(f); prev = f; }
    prev.connect(eqEnd);
  };
  rebuild(fx0.bands);
  const dry = ctx.createGain(), wet = ctx.createGain(), pre = ctx.createDelay(1), conv = ctx.createConvolver();
  eqEnd.connect(dry); dry.connect(out);
  eqEnd.connect(pre); pre.connect(conv); conv.connect(wet); wet.connect(out);
  let irKey = '';
  const update = (fx, ramp) => {
    const t = ctx.currentTime, set = (p, v) => { if (ramp) p.setTargetAtTime(v, t, 0.015); else p.value = v; };
    if (fx.bands.length !== filters.length) rebuild(fx.bands);
    fx.bands.forEach((b, i) => { filters[i].type = b.type; set(filters[i].frequency, b.f); set(filters[i].gain, fx.eqOn ? b.g : 0); set(filters[i].Q, b.q); });
    set(wet.gain, fx.revOn ? fx.mix : 0); set(pre.delayTime, fx.pre);
    if (fx.revOn) {
      const k = `${fx.decay.toFixed(2)}|${fx.damp.toFixed(2)}`;
      if (k !== irKey) { irKey = k; conv.buffer = makeIR(ctx, fx.decay, fx.damp); }
    }
  };
  update(fx0, false);
  return { input, output: out, update };
}

// ── Editor panel ──
const FMIN = 20, FMAX = 20000, GMAX = 15;
const xOfF = (f, w) => (Math.log(f / FMIN) / Math.log(FMAX / FMIN)) * w;
const fOfX = (x, w) => FMIN * Math.pow(FMAX / FMIN, Math.max(0, Math.min(1, x / w)));
const yOfG = (g, h) => h / 2 - (g / GMAX) * (h / 2 - 8);
const gOfY = (y, h) => Math.max(-GMAX, Math.min(GMAX, ((h / 2 - y) / (h / 2 - 8)) * GMAX));

/**
 * Build the panel inside `root`.
 * ctl: { targets(): tracks being edited, onBegin(): push undo, onChange(): apply to the live mix }
 */
export function buildFxPanel(root, ctl) {
  root.innerHTML = `
    <div class="fxhead"><b>Effects</b><span class="muted small" id="fxWho"></span><button class="fxclose" id="fxClose" title="Close">×</button></div>
    <label class="fxon"><input type="checkbox" id="eqOn" checked> EQ <span class="muted small">drag dots · wheel = Q · double-click empty = add point · double-click a dot = remove</span> <button id="eqReset" class="fxreset">Reset EQ</button></label>
    <canvas id="cvEq" width="440" height="170"></canvas>
    <label class="fxon"><input type="checkbox" id="revOn"> Reverb</label>
    <div class="fxrow"><span>Mix</span><input type="range" id="rvMix" min="0" max="100"><output id="oMix"></output></div>
    <div class="fxrow"><span>Decay</span><input type="range" id="rvDecay" min="30" max="800"><output id="oDecay"></output></div>
    <div class="fxrow"><span>Pre-delay</span><input type="range" id="rvPre" min="0" max="150"><output id="oPre"></output></div>
    <div class="fxrow"><span>Damping</span><input type="range" id="rvDamp" min="0" max="100"><output id="oDamp"></output></div>
    <div class="muted small">Spectrogram shows the source before effects. Export includes EQ and reverb (with the reverb tail).</div>`;
  const $ = (id) => root.querySelector('#' + id);
  const cv = $('cvEq'), g = cv.getContext('2d');
  const resp = new OfflineAudioContext(1, 1, 44100).createBiquadFilter();   // only used to read the filter response curve
  const target = () => ctl.targets()[0] || null;
  let dragI = -1, began = false;

  let beginning = false;   // pushing undo re-runs the page's button sync; ignore it so it can't overwrite the edit in progress
  const begin = () => { if (!began) { began = true; beginning = true; try { ctl.onBegin(); } finally { beginning = false; } } };
  const apply = (fn) => { begin(); for (const t of ctl.targets()) fn(t.fx); ctl.onChange(); draw(); };

  function curve(fx, w, n) {
    const f = new Float32Array(n), m = new Float32Array(n), p = new Float32Array(n), tot = new Float32Array(n).fill(1);
    for (let i = 0; i < n; i++) f[i] = fOfX((i / (n - 1)) * w, w);
    for (const b of fx.bands) {
      resp.type = b.type; resp.frequency.value = b.f; resp.gain.value = fx.eqOn ? b.g : 0; resp.Q.value = b.q;
      resp.getFrequencyResponse(f, m, p);
      for (let i = 0; i < n; i++) tot[i] *= m[i];
    }
    return Array.from(tot, (v) => 20 * Math.log10(Math.max(v, 1e-4)));
  }

  function draw() {
    const t = target(), W = cv.width, H = cv.height;
    g.clearRect(0, 0, W, H); g.fillStyle = '#080a10'; g.fillRect(0, 0, W, H);
    g.font = '11px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle';
    g.strokeStyle = 'rgba(255,255,255,.08)'; g.fillStyle = '#6f7b92'; g.lineWidth = 1;
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const x = xOfF(f, W); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); g.textAlign = 'center'; g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x, H - 8); }
    for (const db of [-12, -6, 0, 6, 12]) { const y = yOfG(db, H); g.strokeStyle = db === 0 ? 'rgba(255,255,255,.28)' : 'rgba(255,255,255,.08)'; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); g.textAlign = 'left'; g.fillText((db > 0 ? '+' : '') + db, 4, y - 7); }
    if (!t) return;
    const fx = t.fx, c = curve(fx, W, 220);
    g.beginPath(); c.forEach((db, i) => { const x = (i / 219) * W, y = yOfG(db, H); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.strokeStyle = fx.eqOn ? '#ff6b9d' : '#556'; g.lineWidth = 2.5; g.stroke();
    g.lineTo(W, yOfG(0, H)); g.lineTo(0, yOfG(0, H)); g.closePath(); g.fillStyle = fx.eqOn ? 'rgba(255,107,157,.14)' : 'rgba(120,120,140,.08)'; g.fill();
    fx.bands.forEach((b, i) => {
      const x = xOfF(b.f, W), y = yOfG(fx.eqOn ? b.g : 0, H);
      g.beginPath(); g.arc(x, y, i === dragI ? 8 : 6, 0, 7); g.fillStyle = bandColor(i); g.fill(); g.strokeStyle = '#0b0d12'; g.lineWidth = 2; g.stroke();
      if (i === dragI) { g.fillStyle = '#e8edf7'; g.textAlign = 'center'; g.fillText(`${Math.round(b.f)} Hz  ${b.g > 0 ? '+' : ''}${b.g.toFixed(1)} dB  Q ${b.q.toFixed(2)}`, Math.min(W - 90, Math.max(90, x)), Math.max(10, y - 16)); }
    });
  }

  const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * cv.width, y: ((e.clientY - r.top) / r.height) * cv.height }; };
  const pick = (p) => { const t = target(); if (!t) return -1; let best = -1, bd = 18; t.fx.bands.forEach((b, i) => { const d = Math.hypot(xOfF(b.f, cv.width) - p.x, yOfG(t.fx.eqOn ? b.g : 0, cv.height) - p.y); if (d < bd) { bd = d; best = i; } }); return best; };
  cv.addEventListener('pointerdown', (e) => { const i = pick(pos(e)); if (i < 0) return; dragI = i; began = false; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => {
    const p = pos(e);
    if (dragI < 0) { const h = pick(p); cv.style.cursor = h < 0 ? 'default' : 'grab'; return; }
    apply((fx) => { const b = fx.bands[dragI]; if (!b) return; const shelf = b.type !== 'peaking'; b.f = Math.max(shelf ? 30 : 40, Math.min(shelf ? 18000 : 16000, fOfX(p.x, cv.width))); b.g = Math.round(gOfY(p.y, cv.height) * 2) / 2; });
  });
  const up = () => { dragI = -1; began = false; draw(); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', (e) => {
    const i = pick(pos(e)); if (i < 0) return; e.preventDefault(); began = false;
    apply((fx) => { const b = fx.bands[i]; b.q = Math.max(0.2, Math.min(12, b.q * (e.deltaY < 0 ? 1.12 : 1 / 1.12))); }); began = false;
  }, { passive: false });
  cv.addEventListener('dblclick', (e) => {
    const p = pos(e), i = pick(p); began = false;
    if (i >= 0) apply((fx) => { fx.bands.splice(i, 1); });                                  // double-click a dot: remove it
    else if (target()) apply((fx) => { addBand(fx, fOfX(p.x, cv.width), gOfY(p.y, cv.height)); });   // double-click empty: add a point
    began = false;
  });
  $('eqReset').onclick = () => { began = false; apply((fx) => { fx.bands = defaultFx().bands; fx.eqOn = true; }); began = false; sync(); };

  $('eqOn').onchange = (e) => { began = false; apply((fx) => { fx.eqOn = e.target.checked; }); began = false; };
  $('revOn').onchange = (e) => { began = false; apply((fx) => { fx.revOn = e.target.checked; }); began = false; };
  const sliders = [['rvMix', 'oMix', 'mix', (v) => v / 100, (v) => Math.round(v * 100) + '%'], ['rvDecay', 'oDecay', 'decay', (v) => v / 100, (v) => v.toFixed(1) + ' s'],
    ['rvPre', 'oPre', 'pre', (v) => v / 1000, (v) => Math.round(v * 1000) + ' ms'], ['rvDamp', 'oDamp', 'damp', (v) => v / 100, (v) => Math.round(v * 100) + '%']];
  for (const [id, oid, key, fromUi, show] of sliders) {
    const s = $(id);
    s.addEventListener('pointerdown', () => { began = false; });
    s.oninput = () => { const v = fromUi(+s.value); $(oid).textContent = show(v); apply((fx) => { fx[key] = v; }); };
  }
  $('fxClose').onclick = () => { root.hidden = true; ctl.onClose && ctl.onClose(); };

  /** Re-read the selected track into the controls. */
  function sync() {
    if (beginning) return;
    const t = target(); const n = ctl.targets().length;
    $('fxWho').textContent = t ? ' — ' + (n > 1 ? `${n} tracks` : t.name) : ' — select a track';
    if (t) {
      const fx = t.fx;
      $('eqOn').checked = fx.eqOn; $('revOn').checked = fx.revOn;
      for (const [id, oid, key, , show] of sliders) { const s = $(id), v = fx[key]; s.value = key === 'decay' ? v * 100 : key === 'pre' ? v * 1000 : v * 100; $(oid).textContent = show(v); }
    }
    draw();
  }
  return { sync, draw };
}
