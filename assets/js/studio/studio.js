/* studio.js — UI controller for the multitrack Studio page. */
import { Project, trackPeak } from './project.js';
import { Engine } from './engine.js';
import { FORMATS, encodeAudio } from './codecs.js';
import { askExport, writeOut } from './exportdlg.js';
import { PALETTES, buildLut, cssGradient, rgbAt } from './palettes.js';
import { drawStrips, drawGonio } from './stereo.js';
import { View3D } from './view3d.js';
import { Cymatics } from './cymatics.js';
import { buildFxPanel as buildEffectsPanel, addBand } from './fx.js';
import { drawSpectrum, spectrumColumns, smoothCols, findPeaks, eqYofG, eqGofY } from './spectrum2d.js';
import { SpectroCache, KINDS, KIND_LABEL, renderPanel, vToHz, hzToV, fullFreqView, zoomFreq, panFreq, freqTicks, fmtHz } from './spectro.js';

const $ = (id) => document.getElementById(id);
const el = {
  app: $('app'), stage: $('stage'), heads: $('heads'), specSide: $('specSide'),
  ruler: $('cvRuler'), tracks: $('cvTracks'), spec: $('cvSpec'), over: $('cvOver'), live: $('cvLive'),
  file: $('fileInput'), busy: $('busy'),
  btnOpen: $('btnOpen'), btnDemo: $('btnDemo'), btnPlay: $('btnPlay'), btnStop: $('btnStop'),
  btnCrop: $('btnCrop'), btnNorm: $('btnNorm'), btnUndo: $('btnUndo'), btnExport: $('btnExport'), btnExportTrack: $('btnExportTrack'), btnExportClip: $('btnExportClip'), btnMarker: $('btnMarker'), btnSplitMarkers: $('btnSplitMarkers'), btnExportSections: $('btnExportSections'), btnFx: $('btnFx'), panelEffects: $('panelEffects'),
  btnFit: $('btnZoomFit'), btnZoomSel: $('btnZoomSel'), btnResetSpec: $('btnResetSpec'),
  chkLoop: $('chkLoop'), chkRemove: $('chkRemove'), btnSplit: $('btnSplit'), btnSplitAll: $('btnSplitAll'), btnDelete: $('btnDelete'), btnMerge: $('btnMerge'), btnJoin: $('btnJoin'), selChan: $('selChan'), selScale: $('selScale'), selFft: $('selFft'),
  dock: $('dock'), dockRow: $('dockRow'), splitDock: $('splitDock'), paneBtns: $('paneBtns'), panelFx3: $('panelFx3'), panelFx2: $('panelFx2'), swatches: $('swatches'), chkInvert: $('chkInvert'), rngWidth: $('rngWidth'), outWidth: $('outWidth'),
  stereo: $('cvStereo'), spectrum: $('cvSpectrum'), cym: $('cvCym'), c3d: $('cv3d'), c3dLab: $('cv3dLab'), gonio: $('cvGonio'), 
  rngFloor: $('rngFloor'), outFloor: $('outFloor'),
  stHover: $('stHover'), stSel: $('stSel'), stInfo: $('stInfo'),
  tools: { select: $('toolSelect'), hand: $('toolHand'), zoom: $('toolZoom') },
};

const project = new Project();
const engine = new Engine(project);
const cache = new SpectroCache();

const S = {
  view: { start: 0, dur: 1 },
  fview: { f0: 0, f1: 24000 },
  sel: null, playhead: 0, selTrack: null, selClip: null, extra: new Set(), multi: new Set(), tool: 'select', viewMode: 'spec', eqBand: -1, dock: { open: [], w: {}, h: Math.round(Math.max(200, Math.min(340, window.innerHeight * 0.34))) }, tip3: null, tipSpec: null,
  fx: { az: -0.3, el: 0.5, dist: 3.5, tx: 0, ty: 0, tz: 0, hs: 0.5, bright: 1, opacity: 0.45, smooth: 0.4, axis: true, grid: true, wire: true },
  cmap: 'ice', invert: false,
  undo: [], hover: null, loop: null,
  dirty: { ruler: true, tracks: true, spec: true },
};

// ───────────────────────── Colormaps ─────────────────────────
let LUT = buildLut('ice', false);

// ───────────────────────── Helpers ─────────────────────────
const D = () => Math.max(project.duration(), 0.001);
const nyq = () => project.sr / 2;
const selTrack = () => project.byId(S.selTrack) || project.tracks[0] || null;
const dpr = () => Math.min(window.devicePixelRatio || 1, 2);
const panels = () => KINDS[el.selChan.value];
let fxUi = null;   // EQ / reverb panel controller, created once the page is wired
// Geometry of the main (bottom) area. Computed from the track lanes so it stays valid when the spectrogram canvas is hidden.
const mainTop = () => el.tracks.offsetTop + el.tracks.offsetHeight;
const mainHeight = () => Math.max(1, el.stage.clientHeight - mainTop());

function fit(cv) {
  const r = cv.getBoundingClientRect(), d = dpr();
  const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; return true; }
  return false;
}
function fmtTime(t, step) {
  const m = Math.floor(t / 60), s = t - m * 60, dec = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(dec);
}
const t2x = (t, W) => ((t - S.view.start) / S.view.dur) * W;
const x2t = (x, W) => S.view.start + (x / W) * S.view.dur;

function flash(msg, ms) {
  el.busy.hidden = false; el.busy.textContent = msg;
  if (ms) setTimeout(() => { el.busy.hidden = true; }, ms);
}

// ───────────────────────── Draw loop ─────────────────────────
let raf = 0;
function requestDraw() { if (!raf) raf = requestAnimationFrame(frame); }
function dirtyAll() { S.dirty.ruler = S.dirty.tracks = S.dirty.spec = true; }

function frame() {
  raf = 0;
  const sized = [el.ruler, el.tracks, el.spec, el.stereo, el.spectrum, el.cym, el.c3d, el.gonio, el.over].map(fit).some(Boolean);
  if (sized) { dirtyAll(); scheduleSpec(150); }
  if (engine.playing) tickPlayback();
  if (S.dirty.ruler) { drawRuler(); S.dirty.ruler = false; }
  if (S.dirty.tracks) { drawTracks(); S.dirty.tracks = false; }
  let did = false;
  if (S.dirty.spec) { drawMain(); S.dirty.spec = false; did = true; }
  if (!did) liveMain();
  S.dirty.cam = false;
  drawOverlay();
  drawLive();
  if (engine.playing || S.dock.open.includes('cymatics')) requestDraw();
}

// ───────────────────────── Ruler ─────────────────────────
function niceStep(min) {
  return [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s >= min) || 600;
}
function drawRuler() {
  const c = el.ruler, g = c.getContext('2d'), W = c.width, H = c.height, d = dpr();
  g.clearRect(0, 0, W, H);
  if (!project.tracks.length) return;
  const step = niceStep((S.view.dur / W) * 90 * d);
  g.fillStyle = '#8591a6'; g.strokeStyle = '#3a4357';
  g.font = (11 * d) + 'px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle';
  g.beginPath();
  for (let t = Math.ceil(S.view.start / step) * step; t < S.view.start + S.view.dur; t += step) {
    const x = Math.round(t2x(t, W)) + 0.5;
    g.moveTo(x, H - 8 * d); g.lineTo(x, H);
    g.fillText(fmtTime(t, step), x + 4 * d, H / 2 - d);
  }
  g.stroke();
  // Section markers: flag + name
  g.font = 'bold ' + (11 * d) + 'px ui-sans-serif, system-ui, sans-serif';
  for (const m of project.markers) {
    const x = Math.round(t2x(m.t, W)) + 0.5;
    if (x < -200 * d || x > W + 4 * d) continue;
    g.strokeStyle = '#ffd166'; g.lineWidth = 2 * d; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    const tw = g.measureText(m.name).width + 10 * d;
    g.fillStyle = '#ffd166'; g.fillRect(x, 1, tw, H * 0.5);
    g.fillStyle = '#1a1400'; g.textAlign = 'left'; g.fillText(m.name, x + 5 * d, H * 0.26);
  }
}

// ───────────────────────── Markers (sections) ─────────────────────────
const sortMarkers = () => project.markers.sort((a, b) => a.t - b.t);
function addMarker() {
  if (!project.tracks.length) return;
  pushUndo();
  const t = Math.max(0, Math.min(D(), currentPos()));
  if (project.markers.some((m) => Math.abs(m.t - t) < 0.05)) { S.undo.pop(); syncButtons(); flash('A marker is already here', 1500); return; }
  project.markers.push({ t, name: 'Section ' + (project.markers.length + 1) });
  sortMarkers(); S.dirty.ruler = true; syncButtons(); requestDraw();
}
function markerAt(p) {
  if (regionAt(p.y) !== 'ruler') return null;
  let best = null, bd = 7;
  for (const m of project.markers) { const d = Math.abs(t2x(m.t, p.w) - p.x); if (d <= bd) { bd = d; best = m; } }
  return best;
}
function renameMarker(m) {
  const name = window.prompt('Section name (leave empty to delete the marker):', m.name);
  if (name === null) return;
  pushUndo();
  if (name.trim() === '') project.markers = project.markers.filter((x) => x !== m); else m.name = name.trim();
  S.dirty.ruler = true; syncButtons(); requestDraw();
}
function splitAtMarkers() {
  if (!project.markers.length) { flash('Add markers first (M)', 1500); return; }
  pushUndo(); let n = 0;
  for (const t of project.tracks) for (const m of project.markers) if (project.splitAt(t, m.t)) n++;
  if (!n) { S.undo.pop(); syncButtons(); flash('Nothing to split', 1500); return; }
  stopPlay(false); afterEdit();
}
/** Download every marker-to-marker section of the mix as a separate WAV. */
async function exportSections() {
  if (!project.markers.length) { flash('Add markers first (M)', 1500); return; }
  const cuts = [0, ...project.markers.map((m) => m.t), D()].filter((t, i, a) => i === 0 || t - a[i - 1] > 0.01);
  const names = ['Start', ...project.markers.map((m) => m.name)];
  const opt = await askExport({ multiple: true, sr: project.sr, note: `${cuts.length - 1} sections.` });
  if (!opt) return;
  try {
    for (let i = 0; i + 1 < cuts.length; i++) {
      flash(`Rendering section ${i + 1} / ${cuts.length - 1}…`);
      const buf = await engine.render(cuts[i], cuts[i + 1]);
      await saveRendered(buf, opt, `${String(i + 1).padStart(2, '0')}_${names[i].replace(/[^\w\- ]+/g, '_')}`);
      if (!opt.dir) await new Promise((r) => setTimeout(r, 350));   // plain downloads: space them out
    }
    flash(`Saved ${cuts.length - 1} files`, 3500);
  } catch (e) { console.error(e); flash('Export failed: ' + (e.message || e), 5000); }
}

// ───────────────────────── Track lanes ─────────────────────────
function drawTracks() {
  const c = el.tracks, g = c.getContext('2d'), W = c.width, H = c.height;
  g.clearRect(0, 0, W, H);
  const n = project.tracks.length; if (!n) return;
  const laneH = H / n, sel = selTrack();
  project.tracks.forEach((t, i) => {
    const y0 = i * laneH, mid = y0 + laneH / 2, amp = laneH * 0.46;
    if (S.multi.has(t.id)) { g.fillStyle = 'rgba(255,255,255,.04)'; g.fillRect(0, y0, W, laneH); }
    g.strokeStyle = '#1b2230'; g.beginPath(); g.moveTo(0, Math.round(y0 + laneH) - 0.5); g.lineTo(W, Math.round(y0 + laneH) - 0.5); g.stroke();
    const alpha = project.audible(t) ? 1 : 0.3;
    for (const clip of t.clips) {
      const xs = Math.max(0, t2x(clip.start, W)), xe = Math.min(W, t2x(clip.start + clip.dur, W));
      if (xe <= xs) continue;
      const isSel = clip === S.selClip || S.extra.has(clip);
      g.globalAlpha = (isSel ? 0.28 : 0.12) * alpha; g.fillStyle = t.color; g.fillRect(xs, y0 + 1, xe - xs, laneH - 2);
      g.globalAlpha = (isSel ? 1 : 0.55) * alpha; g.strokeStyle = isSel ? '#fff' : t.color; g.lineWidth = isSel ? 2 : 1;
      g.strokeRect(xs + 0.5, y0 + 1.5, xe - xs - 1, laneH - 3);
      g.globalAlpha = alpha; g.fillStyle = t.color;
      const buf = clip.buffer, bsr = buf.sampleRate, chs = [];
      for (let ch = 0; ch < buf.numberOfChannels; ch++) chs.push(buf.getChannelData(ch));
      for (let x = Math.floor(xs); x < xe; x++) {
        const ta = x2t(x, W) - clip.start, tb = x2t(x + 1, W) - clip.start;
        const s0 = Math.max(0, Math.floor((clip.srcOff + Math.max(0, ta)) * bsr));
        const s1 = Math.min(buf.length, Math.ceil((clip.srcOff + Math.min(clip.dur, tb)) * bsr));
        if (s1 <= s0) continue;
        const stride = Math.max(1, Math.floor((s1 - s0) / 128));
        let mn = 1, mx = -1;
        for (const d of chs) for (let i = s0; i < s1; i += stride) { const v = d[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
        mn *= clip.gain; mx *= clip.gain;
        g.fillRect(x, mid - mx * amp, 1, Math.max(1, (mx - mn) * amp));
      }
      g.globalAlpha = 1;
    }
  });
}

// ───────────────────────── Spectrogram ─────────────────────────
let specTimer = 0, specGen = 0;
function scheduleSpec(delay = 80) {
  clearTimeout(specTimer);
  specTimer = setTimeout(runSpec, delay);
  S.dirty.spec = true; requestDraw();
}
async function runSpec() {
  const tr = selTrack(); if (!tr) return;
  const gen = ++specGen, fft = +el.selFft.value, W = el.spec.width || 1000;
  for (const kind of panels()) {
    if (cache.isValid(tr, kind, fft, S.view, W, project.sr)) continue;
    flash('Analyzing…');
    await cache.ensure(project, tr, kind, fft, S.view, W, D(), (p) => { el.busy.textContent = 'Analyzing… ' + Math.round(p * 100) + '%'; });
    S.dirty.spec = true; requestDraw();
    if (gen !== specGen) return;
  }
  if (gen === specGen) el.busy.hidden = true;
}

function panelRects(H) {
  const n = panels().length, ph = Math.floor(H / n);
  return panels().map((kind, i) => ({ kind, y0: i * ph, h: i === n - 1 ? H - i * ph : ph }));
}

function drawSpec() {
  const c = el.spec, g = c.getContext('2d'), W = c.width, H = c.height, d = dpr();
  g.clearRect(0, 0, W, H);
  const tr = selTrack(); if (!tr) return;
  const fft = +el.selFft.value, mode = el.selScale.value, img = g.createImageData(W, H);
  const rects = panelRects(H);
  for (const r of rects) {
    renderPanel(img, W, r.y0, r.h, cache.get(tr, r.kind, fft), {
      sr: project.sr, view: S.view, fview: S.fview, mode, floor: +el.rngFloor.value, lut: LUT,
    });
  }
  g.putImageData(img, 0, 0);
  g.font = (11 * d) + 'px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle';
  for (const r of rects) {
    for (const f of freqTicks(mode, S.fview, r.h, 34 * d)) {
      const y = Math.round(r.y0 + (1 - hzToV(mode, S.fview, f)) * r.h) + 0.5;
      if (y < r.y0 + 9 * d || y > r.y0 + r.h - 9 * d) continue;   // keep labels off the panel edges
      g.strokeStyle = 'rgba(255,255,255,.12)'; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
      const label = fmtHz(f) + 'Hz', w = g.measureText(label).width;
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(2 * d, y - 8 * d, w + 8 * d, 16 * d);
      g.fillStyle = '#e8edf7'; g.fillText(label, 6 * d, y);
    }
    const tag = KIND_LABEL[r.kind], tw = g.measureText(tag).width;
    g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(W - tw - 18 * d, r.y0 + 4 * d, tw + 12 * d, 18 * d);
    g.fillStyle = '#ffd5e4'; g.fillText(tag, W - tw - 12 * d, r.y0 + 13 * d);
    if (r.y0 > 0) { g.strokeStyle = '#ff6b9d'; g.beginPath(); g.moveTo(0, r.y0 + 0.5); g.lineTo(W, r.y0 + 0.5); g.stroke(); }
  }
  const zoomed = S.fview.f0 > 1 || S.fview.f1 < nyq() - 1;
  el.specSide.innerHTML = `<strong style="color:var(--text)">${tr.name}</strong><br>${fmtHz(S.fview.f0)}Hz – ${fmtHz(S.fview.f1)}Hz${zoomed ? ' <span style="color:var(--accent)">(zoomed)</span>' : ''}`;
}

// ───────────────────────── Overlay ─────────────────────────
function drawOverlay() {
  const c = el.over, g = c.getContext('2d'), W = c.width, H = c.height, d = dpr();
  g.clearRect(0, 0, W, H);
  if (!project.tracks.length) return;
  const clip3d = S.viewMode === '3d' || S.viewMode === 'spectrum' || S.viewMode === 'cymatics';   // time is not the horizontal axis there, so keep time marks out of the view
  if (clip3d) { g.save(); g.beginPath(); g.rect(0, 0, W, mainTop() * d); g.clip(); }
  if (drag && drag.kind === 'clip' && drag.mode === 'move' && drag.moved) {
    const n = project.tracks.length, lh = (el.tracks.clientHeight / n) * d;
    g.fillStyle = 'rgba(255,255,255,.10)'; g.fillRect(0, el.tracks.offsetTop * d + drag.targetLane * lh, W, lh);
  }
  g.strokeStyle = 'rgba(255,209,102,.6)'; g.lineWidth = d; g.setLineDash([6 * d, 5 * d]); g.beginPath();
  for (const m of project.markers) { const x = Math.round(t2x(m.t, W)) + 0.5; g.moveTo(x, 0); g.lineTo(x, H); }
  g.stroke(); g.setLineDash([]);
  if (S.sel) {
    const xa = t2x(S.sel.a, W), xb = t2x(S.sel.b, W);
    g.fillStyle = 'rgba(124,196,255,.18)'; g.fillRect(xa, 0, xb - xa, H);
    g.strokeStyle = 'rgba(124,196,255,.9)'; g.lineWidth = d;
    g.beginPath(); g.moveTo(Math.round(xa) + .5, 0); g.lineTo(Math.round(xa) + .5, H);
    g.moveTo(Math.round(xb) + .5, 0); g.lineTo(Math.round(xb) + .5, H); g.stroke();
  }
  if (drag && drag.box) {
    const b = drag.box;
    g.fillStyle = 'rgba(255,255,255,.12)'; g.strokeStyle = '#fff'; g.lineWidth = d; g.setLineDash([5 * d, 4 * d]);
    g.fillRect(b.x0 * d, b.y0 * d, (b.x1 - b.x0) * d, (b.y1 - b.y0) * d);
    g.strokeRect(b.x0 * d, b.y0 * d, (b.x1 - b.x0) * d, (b.y1 - b.y0) * d); g.setLineDash([]);
  } else if (S.hover && !(drag && drag.moved)) {
    g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = d; g.setLineDash([4 * d, 4 * d]);
    g.beginPath(); g.moveTo(S.hover.x * d, 0); g.lineTo(S.hover.x * d, H);
    if (regionAt(S.hover.y) === 'spec' && S.viewMode === 'spec') { g.moveTo(0, S.hover.y * d); g.lineTo(W, S.hover.y * d); }
    g.stroke(); g.setLineDash([]);
  }
  const ph = currentPos(), xp = t2x(ph, W);
  if (xp >= -2 && xp <= W + 2) {
    g.strokeStyle = '#ff6b9d'; g.lineWidth = 2 * d;
    g.beginPath(); g.moveTo(xp, 0); g.lineTo(xp, H); g.stroke();
  }
  if (clip3d) g.restore();
  if (S.tip && S.hover && !(drag && drag.moved)) drawTip(g, d, W, H, S.tip);
  if (engine.playing && !drag && (xp > W * 0.96 || xp < 0)) {
    S.view.start = Math.min(Math.max(0, ph - S.view.dur * 0.05), Math.max(0, D() - S.view.dur));
    dirtyAll(); scheduleSpec(120);
  }
}

function drawLive() {
  const c = el.live, g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  if (!engine.playing) return;
  const an = engine.analyser, buf = engine.liveBuf;
  an.getByteFrequencyData(buf);
  const W = c.width, H = c.height, n = buf.length, ny = nyq(), bars = 60;
  for (let i = 0; i < bars; i++) {
    const f0 = 30 * Math.pow(ny / 30, i / bars), f1 = 30 * Math.pow(ny / 30, (i + 1) / bars);
    const b0 = Math.floor(f0 / ny * n), b1 = Math.max(b0 + 1, Math.ceil(f1 / ny * n));
    let m = 0; for (let b = b0; b < b1 && b < n; b++) m = Math.max(m, buf[b]);
    const h = (m / 255) * H;
    g.fillStyle = `hsl(${340 - (i / bars) * 130},85%,62%)`;
    g.fillRect(i * (W / bars), H - h, W / bars - 1, h);
  }
}

// ───────────────────────── Playback ─────────────────────────
function currentPos() { const p = engine.pos(); return p === null ? S.playhead : p; }
async function startPlay() {
  if (!project.tracks.length) return;
  if (!(await engine.unlock())) { flash('Audio is blocked by the browser. Click the page once and try again.', 4000); return; }
  const dur = D();
  let from = S.playhead, to = dur;
  if (S.sel) { to = S.sel.b; if (from < S.sel.a || from >= S.sel.b) from = S.sel.a; }
  if (from >= dur - 0.01) from = 0;
  S.loop = { ls: S.sel ? S.sel.a : 0, le: to };
  engine.start(from, to);
  syncButtons(); requestDraw();
}
function stopPlay(reset) {
  const pos = engine.pos();
  engine.stop();
  S.playhead = reset ? (S.sel ? S.sel.a : 0) : (pos === null ? S.playhead : pos);
  syncButtons(); requestDraw();
}
function tickPlayback() {
  const p = engine.play, pos = engine.pos();
  if (pos >= p.to - 0.005) {
    if (el.chkLoop.checked && S.loop && S.loop.le - S.loop.ls > 0.05) { S.playhead = S.loop.ls; engine.start(S.loop.ls, S.loop.le); }
    else stopPlay(true);
  }
}
const togglePlay = () => (engine.playing ? stopPlay(false) : startPlay());
// Unlock audio on the first user gesture so playback is never blocked later.
for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) window.addEventListener(ev, () => { if (engine.ctx) engine.unlock(); }, { once: false, passive: true });
function seek(t) {
  S.playhead = Math.max(0, Math.min(D(), t));
  if (engine.playing) startPlay(); else requestDraw();
}

// ───────────────────────── View control ─────────────────────────
function clampView() {
  S.view.dur = Math.min(D(), Math.max(0.02, S.view.dur));
  S.view.start = Math.max(0, Math.min(D() - S.view.dur, S.view.start));
}
function setView(start, dur, delay) {
  S.view.start = start; S.view.dur = dur; clampView();
  dirtyAll(); scheduleSpec(delay); syncButtons();
}
function resetFreq() { S.fview = fullFreqView(el.selScale.value, nyq()); S.dirty.spec = true; syncButtons(); requestDraw(); }
function fitAll() { setView(0, D(), 10); resetFreq(); }

// ───────────────────────── Loading & tracks ─────────────────────────
async function addBuffer(buf, name) {
  const t = project.addTrack(buf, name);
  S.selTrack = t.id; S.multi = new Set([t.id]);
  return t;
}
async function loadFiles(files) {
  const first = project.tracks.length === 0;
  try {
    for (const f of files) {
      flash('Decoding ' + f.name + '…');
      await addBuffer(await engine.decode(await f.arrayBuffer()), f.name.replace(/\.[^.]+$/, ''));
    }
    afterTracksChanged(first);
  } catch (e) { console.error(e); flash('Could not decode this file.', 3000); }
}
async function loadDemo() {
  const first = project.tracks.length === 0;
  try {
    flash('Loading demo…');
    for (const [url, name] of [[el.app.dataset.demoA, 'Vocals'], [el.app.dataset.demoB, 'Instrumental']]) {
      const ab = await (await fetch(url)).arrayBuffer();
      await addBuffer(await engine.decode(ab), name);
    }
    afterTracksChanged(first);
  } catch (e) { console.error(e); flash('Failed to load demo.', 3000); }
}
function afterTracksChanged(fitView) {
  el.stage.classList.toggle('loaded', project.tracks.length > 0);
  renderHeads();
  if (fitView) { S.view = { start: 0, dur: D() }; S.fview = fullFreqView(el.selScale.value, nyq()); }
  clampView();
  el.busy.hidden = true;
  updateInfo(); syncButtons(); dirtyAll(); scheduleSpec(10);
}
function updateInfo() {
  el.stInfo.title = 'Studio build ' + (window.STUDIO_BUILD || '?');
  el.stInfo.textContent = project.tracks.length
    ? `${(project.sr / 1000).toFixed(1)} kHz · ${project.tracks.length} track${project.tracks.length > 1 ? 's' : ''} · ${fmtTime(D(), 1)} · build ${String(window.STUDIO_BUILD || '?').slice(-6)}` : '';
}

function renderHeads() {
  el.heads.innerHTML = '';
  const n = project.tracks.length;
  const rows = Math.min(300, Math.max(96, n * 64));
  el.stage.style.gridTemplateRows = `24px ${rows}px minmax(0, 1fr)`;
  project.tracks.forEach((t) => {
    const h = document.createElement('div');
    h.className = 'head' + (S.multi.has(t.id) ? ' sel' : '') + (n > 3 ? ' tiny' : '');
    h.style.setProperty('--tc', t.color);
    h.innerHTML = `<div class="row"><span class="nm" title="${t.name.replace(/"/g, '&quot;')}">${t.name.replace(/</g, '&lt;')}</span>
      <button class="bm" title="Mute">M</button><button class="bs" title="Solo">S</button><button class="bx" title="Remove track">&times;</button></div>
      <input class="vol" type="range" min="0" max="1.5" step="0.01" title="Volume">`;
    const bm = h.querySelector('.bm'), bs = h.querySelector('.bs'), vol = h.querySelector('.vol');
    bm.classList.toggle('on-m', t.mute); bs.classList.toggle('on-s', t.solo); vol.value = t.gain;
    h.addEventListener('click', (e) => selectTrack(t.id, e.shiftKey || e.metaKey || e.ctrlKey));
    bm.onclick = (e) => { e.stopPropagation(); t.mute = !t.mute; refreshMix(); };
    bs.onclick = (e) => { e.stopPropagation(); t.solo = !t.solo; refreshMix(); };
    vol.onclick = (e) => e.stopPropagation();
    vol.oninput = () => { t.gain = +vol.value; engine.applyGains(); };
    h.querySelector('.bx').onclick = (e) => { e.stopPropagation(); pushUndo(); removeTrack(t.id); };
    el.heads.appendChild(h);
  });
}
function refreshMix() { renderHeads(); engine.applyGains(); S.dirty.tracks = true; requestDraw(); }
function selectTrack(id, additive) {
  if (additive) {
    if (S.multi.has(id) && S.multi.size > 1) {
      S.multi.delete(id);
      if (S.selTrack === id) S.selTrack = [...S.multi][0];
    } else { S.multi.add(id); S.selTrack = id; }
  } else {
    if (S.selTrack === id && S.multi.size === 1) return;
    S.multi = new Set([id]); S.selTrack = id;
  }
  renderHeads(); syncButtons(); dirtyAll(); scheduleSpec(10);
}
function selectedTracks() {
  const ids = S.multi.size ? S.multi : new Set([S.selTrack]);
  return project.tracks.filter((t) => ids.has(t.id));
}
function removeTrack(id) {
  stopPlay(true);
  project.removeTrack(id);
  if (S.selTrack === id) S.selTrack = project.tracks[0] ? project.tracks[0].id : null;
  S.multi.delete(id); if (S.selTrack && !S.multi.size) S.multi.add(S.selTrack); clearClipSel();
  cache.clear();
  if (!project.tracks.length) { el.stage.classList.remove('loaded'); S.sel = null; S.playhead = 0; }
  afterTracksChanged(false);
}

// ───────────────────────── Editing ─────────────────────────
function pushUndo() { S.undo.push({ snap: project.snapshot(), sel: S.selTrack }); if (S.undo.length > 20) S.undo.shift(); syncButtons(); }
function undo() {
  const u = S.undo.pop(); if (!u) return;
  stopPlay(true); project.restore(u.snap); S.selTrack = u.sel; S.multi = new Set(u.sel ? [u.sel] : []); clearClipSel(); cache.clear();
  el.stage.classList.toggle('loaded', project.tracks.length > 0);
  S.sel = null; afterTracksChanged(true);
}
function cropToSelection() {
  if (!S.sel) return;
  pushUndo(); stopPlay(true);
  project.cropTo(S.sel.a, S.sel.b); clearClipSel();
  S.sel = null; S.playhead = 0; cache.clear();
  afterTracksChanged(true);
}
function normalizeTrack() {
  const t = selTrack(); if (!t) return;
  const peak = trackPeak(t); if (peak < 1e-6) return;
  pushUndo();
  const g = Math.pow(10, -1 / 20) / peak;
  for (const c of t.clips) c.gain *= g;
  t.rev++; cache.clear(); engine.stop(); S.playhead = 0;
  syncButtons(); dirtyAll(); scheduleSpec(10);
}
/** Encode a rendered buffer in the chosen format and save it where the user asked. */
async function saveRendered(buf, opt, baseName) {
  const label = FORMATS[opt.fmt].label;
  flash('Encoding ' + label + '…');
  const blob = await encodeAudio(buf, opt.fmt, { kbps: opt.kbps }, (p) => flash(`Encoding ${label}… ${Math.round(p * 100)}%`));
  return writeOut(blob, opt, baseName);
}
async function exportAudio(onlyTrack) {
  if (!project.tracks.length) return;
  const a = S.sel ? S.sel.a : 0, b = S.sel ? S.sel.b : D();
  const trk = onlyTrack ? selTrack() : null;
  const opt = await askExport({ name: (trk ? trk.name : 'mix') + (S.sel ? '_cut' : ''), sr: project.sr });
  if (!opt) return;
  flash('Rendering…');
  try {
    const buf = await engine.render(a, b, trk);
    const saved = await saveRendered(buf, opt, opt.name);
    flash('Saved ' + saved, 3500);
  } catch (e) { console.error(e); flash('Export failed: ' + (e.message || e), 5000); }
}

/** Export just the selected clip (with its clip gain, and its track's volume and width) as a WAV. */
async function exportClip() {
  const clip = S.selClip;
  const owner = clip && project.tracks.find((t) => t.clips.includes(clip));
  if (!owner) return;
  const opt = await askExport({ name: owner.name + '_clip_' + clip.start.toFixed(2) + 's', sr: project.sr });
  if (!opt) return;
  flash('Rendering clip…');
  try {
    const solo = { id: owner.id, gain: owner.gain, width: owner.width, fx: owner.fx, clips: [clip] };
    const buf = await engine.render(clip.start, clip.start + clip.dur, [solo]);
    const saved = await saveRendered(buf, opt, opt.name);
    flash('Saved ' + saved, 3500);
  } catch (e) { console.error(e); flash('Export failed: ' + (e.message || e), 5000); }
}

// ───────────────────────── Pointer interaction ─────────────────────────
let drag = null;
function local(e) { const r = el.over.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width }; }
function regionAt(y) {
  if (y >= mainTop()) return 'spec';
  if (y >= el.tracks.offsetTop) return 'tracks';
  return 'ruler';
}
function specPanelAt(y) {
  const top = mainTop(), h = mainHeight(), n = panels().length;
  const i = Math.max(0, Math.min(n - 1, Math.floor(((y - top) / h) * n)));
  const ph = h / n;
  return { i, kind: panels()[i], top: top + i * ph, h: ph };
}

el.over.addEventListener('pointerdown', (e) => {
  if (!project.tracks.length) return;
  el.over.setPointerCapture(e.pointerId);
  const p = local(e), region = regionAt(p.y);
  const mk = markerAt(p);
  if (mk) { drag = { kind: 'marker', m: mk, x0: p.x, moved: false }; return; }
  const hit = region === 'tracks' && S.tool === 'select' && !e.shiftKey ? hitClip(p) : null;
  if (hit) { startClipDrag(hit, p, e); return; }
  drag = {
    region, x0: p.x, y0: p.y, w: p.w, moved: false, tool: S.tool,
    t0: x2t(p.x, p.w), view0: { ...S.view }, fview0: { ...S.fview },
    panel: region === 'spec' ? specPanelAt(p.y) : null,
  };
});
el.over.addEventListener('pointermove', (e) => {
  const p = local(e);
  S.hover = { x: p.x, y: p.y };
  if (drag && drag.kind === 'clip') { moveClipDrag(p); updateHover(p); requestDraw(); return; }
  if (drag && drag.kind === 'marker') {
    if (!drag.moved && Math.abs(p.x - drag.x0) > 3) { drag.moved = true; pushUndo(); }
    if (drag.moved) { drag.m.t = Math.max(0, Math.min(D(), x2t(p.x, p.w))); S.dirty.ruler = true; requestDraw(); }
    return;
  }
  if (!drag) { updateCursor(p); if (markerAt(p)) el.over.style.cursor = 'ew-resize'; }
  if (drag) {
    if (Math.abs(p.x - drag.x0) > 4 || Math.abs(p.y - drag.y0) > 4) drag.moved = true;
    if (drag.moved) {
      if (drag.tool === 'hand') {
        const dt = -((p.x - drag.x0) / drag.w) * drag.view0.dur;
        S.view.start = drag.view0.start + dt; clampView();
        if (drag.panel) S.fview = panFreq(el.selScale.value, drag.fview0, nyq(), (p.y - drag.y0) / drag.panel.h);
        dirtyAll(); scheduleSpec(120);
      } else if (drag.tool === 'zoom' && drag.region === 'spec') {
        drag.box = { x0: Math.min(drag.x0, p.x), x1: Math.max(drag.x0, p.x), y0: Math.min(drag.y0, p.y), y1: Math.max(drag.y0, p.y) };
      } else {
        const t1 = Math.max(0, Math.min(D(), x2t(p.x, p.w)));
        S.sel = { a: Math.min(drag.t0, t1), b: Math.max(drag.t0, t1) };
        syncButtons();
      }
    }
  }
  updateHover(p); requestDraw();
});
el.over.addEventListener('pointerup', (e) => {
  if (!drag) return;
  if (drag.kind === 'clip') { finishClipDrag(local(e)); return; }
  if (drag.kind === 'marker') {
    const d = drag; drag = null;
    if (d.moved) sortMarkers(); else seek(d.m.t);
    S.dirty.ruler = true; syncButtons(); requestDraw(); return;
  }
  const p = local(e), d = drag; drag = null;
  if (d.tool === 'zoom' && d.region === 'spec') {
    const pn = d.panel, mode = el.selScale.value;
    if (d.box && d.box.x1 - d.box.x0 > 6 && d.box.y1 - d.box.y0 > 6) {
      const ta = x2t(d.box.x0, d.w), tb = x2t(d.box.x1, d.w);
      const vTop = 1 - (d.box.y0 - pn.top) / pn.h, vBot = 1 - (d.box.y1 - pn.top) / pn.h;
      const fa = vToHz(mode, S.fview, Math.max(0, vBot)), fb = vToHz(mode, S.fview, Math.min(1, vTop));
      S.fview = { f0: Math.max(fullFreqView(mode, nyq()).f0, fa), f1: Math.min(nyq(), fb) };
      setView(ta, tb - ta, 10);
    } else {
      zoomSpec(p, e.shiftKey ? 2 : 0.5);   // click = zoom in, shift-click = out
    }
  } else if (d.tool === 'select' && !d.moved) {
    S.sel = null;
    if (d.region === 'tracks' && project.tracks.length) {
      const lane = Math.floor(((p.y - el.tracks.offsetTop) / el.tracks.clientHeight) * project.tracks.length);
      const t = project.tracks[Math.max(0, Math.min(project.tracks.length - 1, lane))];
      selectTrack(t.id);
    }
    seek(x2t(p.x, p.w));
  } else if (d.tool === 'select' && S.sel && S.sel.b - S.sel.a < 0.005) S.sel = null;
  syncButtons(); requestDraw();
});
el.over.addEventListener('contextmenu', (e) => e.preventDefault());   // right-drag pans in 3D; Ctrl-click selects clips   // right-drag pans in 3D
el.over.addEventListener('pointerleave', () => { S.hover = null; S.tip = null; el.stHover.innerHTML = '&nbsp;'; requestDraw(); });
el.over.addEventListener('dblclick', (e) => {
  const mk = markerAt(local(e));
  if (mk) { renameMarker(mk); return; }
  if (regionAt(local(e).y) !== 'spec') return;
  fitAll();
});

function zoomSpec(p, k) {
  const pn = specPanelAt(p.y), v = 1 - (p.y - pn.top) / pn.h;
  const tAt = x2t(p.x, p.w), nd = Math.min(D(), Math.max(0.02, S.view.dur * k));
  S.fview = zoomFreq(el.selScale.value, S.fview, nyq(), Math.max(0, Math.min(1, v)), k);
  setView(tAt - (p.x / p.w) * nd, nd, 90);
}
el.over.addEventListener('wheel', (e) => {
  if (!project.tracks.length) return;
  e.preventDefault();
  const p = local(e), region = regionAt(p.y);
  if (e.altKey && region === 'spec' && S.viewMode === 'spec') {
    const pn = specPanelAt(p.y);
    S.fview = panFreq(el.selScale.value, S.fview, nyq(), -e.deltaY / pn.h * 0.5);
    S.dirty.spec = true; requestDraw(); syncButtons(); return;
  }
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    const dx = (e.shiftKey ? e.deltaY : e.deltaX) || 0;
    setView(S.view.start + (dx / p.w) * S.view.dur, S.view.dur, 120); return;
  }
  const k = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
  if (region === 'spec') zoomSpec(p, k);
  else {
    const nd = Math.min(D(), Math.max(0.02, S.view.dur * k));
    setView(x2t(p.x, p.w) - (p.x / p.w) * nd, nd, 90);
  }
}, { passive: false });

/** Readout lines for one point of the spectrogram: time, frequency, FFT bin id and its Hz range, frame, level. */
function pointInfo(t, f, e) {
  const sr = project.sr, fft = e ? e.res.fft : +el.selFft.value, binHz = sr / fft;
  const k = Math.max(0, Math.min(fft / 2, Math.round(f / binHz)));
  const lines = [`Time   ${fmtTime(Math.max(0, t), 0.001)}`, `Freq   ${f.toFixed(f < 100 ? 1 : 0)} Hz`,
    `Bin    #${k}   (${Math.max(0, (k - 0.5) * binHz).toFixed(1)} – ${((k + 0.5) * binHz).toFixed(1)} Hz)`];
  if (e) {
    const r = e.res, fi = Math.round((t * sr - r.base) / r.hop);
    if (fi >= 0 && fi < r.frames) {
      const c = (r.base + fi * r.hop) / sr, hw = r.fft / 2 / sr;
      lines.push(`Frame  #${fi}   (${(c - hw).toFixed(3)} – ${(c + hw).toFixed(3)} s)`);
      lines.push(`Level  ${r.data[fi * r.bins + k].toFixed(1)} dB`);
    }
  }
  return lines;
}
function updateHover(p) {
  S.tip = null;
  if (!project.tracks.length) return;
  const t = x2t(p.x, p.w), region = regionAt(p.y), mode = el.selScale.value;
  let txt = fmtTime(Math.max(0, t), 0.01);
  if (region === 'spec') {
    const pn = specPanelAt(p.y), v = Math.max(0, Math.min(1, 1 - (p.y - pn.top) / pn.h));
    const f = vToHz(mode, S.fview, v), tr = selTrack(), e = tr && cache.get(tr, pn.kind, +el.selFft.value);
    const lines = pointInfo(t, f, e);
    txt += '   ' + fmtHz(f) + '   ' + lines.slice(2).map((s) => s.replace(/\s{2,}/g, ' ')).join('   ');
    S.tip = { lines, x: p.x, y: p.y };
  }
  el.stHover.textContent = txt;
}
function drawTip(g, d, W, H, tip) {
  g.save(); g.font = `${12 * d}px ui-monospace, Menlo, monospace`; g.textBaseline = 'middle'; g.textAlign = 'left';
  const w = Math.max(...tip.lines.map((s) => g.measureText(s).width)) + 18 * d, h = tip.lines.length * 17 * d + 12 * d;
  let x = tip.x * d + 16 * d, y = tip.y * d + 16 * d;
  if (x + w > W - 4 * d) x = tip.x * d - w - 16 * d;
  if (y + h > H - 4 * d) y = tip.y * d - h - 16 * d;
  g.fillStyle = 'rgba(8,10,16,.92)'; g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = d;
  g.beginPath(); g.roundRect(x, y, w, h, 7 * d); g.fill(); g.stroke();
  g.fillStyle = '#e8edf7'; tip.lines.forEach((s, i) => g.fillText(s, x + 9 * d, y + 6 * d + (i + 0.5) * 17 * d));
  g.restore();
}

// ───────────────────────── Clip editing: split / move / trim / delete / merge ─────────────────────────
function clearClipSel() { S.selClip = null; S.extra.clear(); }
function selClips() {   // all selected clips, primary first, only those still in the project
  const all = new Set(project.tracks.flatMap((t) => t.clips)), out = [];
  if (S.selClip && all.has(S.selClip)) out.push(S.selClip);
  for (const c of S.extra) if (all.has(c) && c !== S.selClip) out.push(c);
  return out;
}
function afterEdit() {
  const owner = S.selClip && project.tracks.some((t) => t.clips.includes(S.selClip));
  if (!owner) S.selClip = null;
  for (const c of [...S.extra]) if (!project.tracks.some((t) => t.clips.includes(c))) S.extra.delete(c);
  if (!S.selClip) { S.selClip = [...S.extra][0] || null; S.extra.delete(S.selClip); }
  clampView(); updateInfo(); syncButtons(); dirtyAll(); scheduleSpec(10);
}
function splitAction(all) {
  if (!project.tracks.length) return;
  const pts = S.sel ? [S.sel.a, S.sel.b] : [S.playhead];
  pushUndo();
  let n = 0;
  for (const t of all ? project.tracks : selectedTracks()) for (const pt of pts) if (project.splitAt(t, pt)) n++;
  if (!n) { S.undo.pop(); syncButtons(); flash('Nothing to split at this position', 1500); return; }
  stopPlay(false); afterEdit();
}
function deleteAction() {
  const sc = selClips();
  if (sc.length) {
    pushUndo(); stopPlay(false);
    for (const t of project.tracks) if (t.clips.some((c) => sc.includes(c))) { t.clips = t.clips.filter((c) => !sc.includes(c)); t.rev++; }
    clearClipSel();
    afterEdit();
  } else if (S.sel) {
    pushUndo(); stopPlay(false);
    for (const t of selectedTracks()) project.deleteRange(t, S.sel.a, S.sel.b);
    afterEdit();
  }
}
async function mergeAction() {
  const trs = selectedTracks();
  if (trs.length < 2) return;
  const a = S.sel ? S.sel.a : 0, b = S.sel ? S.sel.b : D();
  stopPlay(false); flash('Merging…'); pushUndo();
  try {
    const buf = await engine.render(a, b, trs);
    if (el.chkRemove.checked) {
      for (const t of trs) { if (S.sel) project.deleteRange(t, a, b); else project.removeTrack(t.id); }
    }
    const nt = project.addTrack(buf, 'Merged');
    nt.clips[0].start = a;
    S.selTrack = nt.id; S.multi = new Set([nt.id]); clearClipSel();
    cache.clear(); renderHeads(); el.busy.hidden = true;
    el.stage.classList.add('loaded'); afterEdit();
  } catch (err) { console.error(err); S.undo.pop(); flash('Merge failed.', 3000); syncButtons(); }
}

/** Join the selected clips of a track (e.g. pieces made by Split) back into one clip. */
function joinAction() {
  const byTrack = new Map();
  for (const c of selClips()) { const t = project.tracks.find((x) => x.clips.includes(c)); if (t) (byTrack.get(t) || byTrack.set(t, []).get(t)).push(c); }
  const groups = [...byTrack].filter(([, cs]) => cs.length >= 2);
  if (!groups.length) { flash('Select 2 or more clips on the same track first (Ctrl-click).', 2500); return; }
  stopPlay(false); pushUndo();
  let last = null;
  for (const [t, cs] of groups) {
    cs.sort((a, b) => a.start - b.start);
    const first = cs[0], end = Math.max(...cs.map((c) => c.start + c.dur));
    const seamless = cs.every((c, i) => c.buffer === first.buffer && c.gain === first.gain &&
      (i === 0 || (Math.abs(c.start - (cs[i - 1].start + cs[i - 1].dur)) < 0.004 && Math.abs(c.srcOff - (cs[i - 1].srcOff + cs[i - 1].dur)) < 0.004)));
    let joined;
    if (seamless) {
      joined = { ...first, dur: end - first.start };            // lossless: just extend the first piece
    } else {
      // pieces were moved, trimmed or come from different sources: bake them into one buffer (gaps become silence)
      const sr = first.buffer.sampleRate, nch = Math.max(...cs.map((c) => c.buffer.numberOfChannels));
      const nb = new AudioBuffer({ numberOfChannels: nch, length: Math.max(1, Math.ceil((end - first.start) * sr)), sampleRate: sr });
      for (const c of cs) {
        const bsr = c.buffer.sampleRate, o = Math.round((c.start - first.start) * sr), n = Math.round(c.dur * sr);
        for (let ch = 0; ch < nch; ch++) {
          const src = c.buffer.getChannelData(Math.min(ch, c.buffer.numberOfChannels - 1)), dst = nb.getChannelData(ch);
          for (let k = 0; k < n && o + k < dst.length; k++) dst[o + k] += (src[Math.floor(c.srcOff * bsr + (k / sr) * bsr)] || 0) * (c.gain == null ? 1 : c.gain);
        }
      }
      joined = { buffer: nb, srcOff: 0, start: first.start, dur: end - first.start, gain: 1 };
    }
    t.clips = t.clips.filter((c) => !cs.includes(c)); t.clips.push(joined); t.clips.sort((a, b) => a.start - b.start); t.rev++;
    last = joined;
  }
  cache.clear(); S.selClip = last; S.extra.clear();
  afterEdit();
}
function hitClip(p) {
  const n = project.tracks.length, top = el.tracks.offsetTop, h = el.tracks.clientHeight;
  if (!n || p.y < top || p.y > top + h) return null;
  const lane = Math.max(0, Math.min(n - 1, Math.floor(((p.y - top) / h) * n)));
  const t = project.tracks[lane], tt = x2t(p.x, p.w), pxPerSec = p.w / S.view.dur;
  for (let i = t.clips.length - 1; i >= 0; i--) {
    const c = t.clips[i];
    if (tt >= c.start && tt <= c.start + c.dur) {
      const edge = (tt - c.start) * pxPerSec < 7 ? 'L' : (c.start + c.dur - tt) * pxPerSec < 7 ? 'R' : null;
      return { track: t, clip: c, lane, edge };
    }
  }
  return null;
}
function updateCursor(p) {
  if (S.tool !== 'select' || regionAt(p.y) !== 'tracks') { el.over.style.cursor = ''; return; }
  const hit = hitClip(p);
  el.over.style.cursor = !hit ? '' : hit.edge ? 'ew-resize' : 'grab';
}
function startClipDrag(hit, p, e) {
  const c = hit.clip;
  if (e.ctrlKey && !hit.edge) {          // Ctrl-click: add / remove this clip from the selection
    if (c === S.selClip || S.extra.has(c)) {
      if (c === S.selClip) { S.selClip = [...S.extra][0] || null; S.extra.delete(S.selClip); } else S.extra.delete(c);
    } else { if (S.selClip) S.extra.add(S.selClip); S.selClip = c; }
    S.selTrack = hit.track.id; syncButtons(); requestDraw(); return;
  }
  const inGroup = !hit.edge && selClips().length > 1 && selClips().includes(c);   // dragging a selected clip moves them all
  const group = inGroup ? selClips().map((k) => ({ clip: k, start0: k.start })) : null;
  drag = {
    group,
    kind: 'clip', mode: hit.edge === 'L' ? 'trimL' : hit.edge === 'R' ? 'trimR' : 'move',
    track: hit.track, clip: c, lane: hit.lane, targetLane: hit.lane,
    orig: { start: c.start, srcOff: c.srcOff, dur: c.dur },
    x0: p.x, y0: p.y, w: p.w, moved: false, tool: 'select', region: 'tracks',
  };
  if (!inGroup) { S.selClip = c; S.extra.clear(); }
  selectTrack(hit.track.id, e.metaKey);
  syncButtons(); requestDraw();
}
function snapTime(ns, clip, dur, threshold) {
  const cands = [0, S.playhead];
  for (const t of project.tracks) for (const c of t.clips) if (c !== clip && !(drag && drag.group && drag.group.some((g) => g.clip === c))) cands.push(c.start, c.start + c.dur);
  let best = ns, bd = threshold;
  for (const x of cands) {
    if (Math.abs(ns - x) < bd) { bd = Math.abs(ns - x); best = x; }
    if (Math.abs(ns + dur - x) < bd) { bd = Math.abs(ns + dur - x); best = x - dur; }
  }
  return Math.max(0, best);
}
function moveClipDrag(p) {
  const d = drag, dx = p.x - d.x0, dy = p.y - d.y0;
  if (!d.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
  if (!d.moved) { d.moved = true; pushUndo(); if (engine.playing) stopPlay(false); }
  const dt = (dx / d.w) * S.view.dur, c = d.clip, o = d.orig, thr = (8 / d.w) * S.view.dur;
  if (d.mode === 'move') {
    c.start = snapTime(Math.max(0, o.start + dt), c, o.dur, thr);
    if (d.group) {
      const delta = Math.max(c.start - o.start, -Math.min(...d.group.map((g) => g.start0)));
      c.start = o.start + delta;
      for (const g of d.group) if (g.clip !== c) g.clip.start = g.start0 + delta;
      for (const t of project.tracks) t.rev++;
      S.dirty.tracks = true; return;
    }
    const n = project.tracks.length, top = el.tracks.offsetTop, h = el.tracks.clientHeight;
    d.targetLane = Math.max(0, Math.min(n - 1, Math.floor(((p.y - top) / h) * n)));
  } else if (d.mode === 'trimL') {
    const ns = Math.max(o.start - o.srcOff, Math.min(o.start + o.dur - 0.02, o.start + dt));
    c.start = ns; c.srcOff = o.srcOff + (ns - o.start); c.dur = o.dur - (ns - o.start);
  } else {
    c.dur = Math.max(0.02, Math.min(c.buffer.duration - o.srcOff, o.dur + dt));
  }
  S.dirty.tracks = true;
}
function finishClipDrag(p) {
  const d = drag; drag = null;
  if (!d.moved) { if (d.group) { S.selClip = d.clip; S.extra.clear(); } seek(x2t(p.x, d.w)); syncButtons(); requestDraw(); return; }
  if (d.mode === 'move' && !d.group && d.targetLane !== d.lane) {
    const to = project.tracks[d.targetLane];
    d.track.clips = d.track.clips.filter((c) => c !== d.clip);
    to.clips.push(d.clip); to.rev++;
    selectTrack(to.id, false);
  }
  d.track.rev++;
  afterEdit();
}

// ───────────────────────── Views: 3D surface, 2D spectrum, stereo image ─────────────────────────
let v3 = null;
function ensure3d() {
  if (v3) return true;
  try { v3 = new View3D(el.c3d, el.c3dLab); } catch (e) { console.error(e); v3 = null; return false; }
  if (!v3.ok) { v3 = null; return false; }
  v3.setLut(LUT); v3.overlayFn = (g, d, W, H) => { if (S.tip3 && !d3) drawTip(g, d, W, H, S.tip3); };   // hover tooltip, drawn on top of the labels
  applyFx(); return true;
}
function applyFx() {
  if (v3) Object.assign(v3.opt, { az: S.fx.az, el: S.fx.el, dist: S.fx.dist, tx: S.fx.tx, ty: S.fx.ty, tz: S.fx.tz, hs: S.fx.hs, bright: S.fx.bright, opacity: S.fx.opacity, wire: S.fx.wire, grid: S.fx.grid, axis: S.fx.axis, smooth: S.fx.smooth });
  S.dirty.cam = true; requestDraw();
}
// ───────────────────────── Dock: independent view panels (3D, 2D spectrum + EQ, stereo, Cymatics) ─────────────────────────
const PANE_EL = { '3d': 'pane3d', spectrum: 'paneSpectrum', stereo: 'paneStereo', cymatics: 'paneCym' };
const paneEl = (k) => document.getElementById(PANE_EL[k]);
const isOpen = (k) => S.dock.open.includes(k);
function setPane(kind, on) {
  const open = S.dock.open, i = open.indexOf(kind);
  if (on && i < 0) {
    if (phone()) { open.length = 0; S.dock.max = true; }               // phones: one panel at a time, full screen
    open.push(kind); S.dock.w[kind] = 400;
    layoutDock();                                                      // un-hide first: WebGL needs a visible canvas
    if (kind === '3d' && !ensure3d()) { open.splice(open.indexOf(kind), 1); layoutDock(); flash('3D view needs WebGL2, which this browser does not provide.', 4000); return; }
  } else if (!on && i >= 0) open.splice(i, 1);
  layoutDock();
}
function maxDockH() {   // always leave room for the ruler, the track lanes and a usable spectrogram above
  const top = el.stage.getBoundingClientRect().top;
  return Math.max(110, window.innerHeight - top - 36 - 230);
}
function layoutDock() {
  const open = S.dock.open, has = open.length > 0;
  if (!has) S.dock.max = false;
  const mx = has && !!S.dock.max;   // mx: panels take the whole screen under the toolbar
  el.dock.hidden = !has; el.splitDock.hidden = !has || mx; el.stage.hidden = mx;
  el.dock.classList.toggle('full', mx); el.app.classList.toggle('pfull', mx);
  if (!mx) { S.dock.h = Math.max(110, Math.min(S.dock.h, maxDockH())); el.dock.style.height = S.dock.h + 'px'; } else el.dock.style.height = '';
  for (const b of el.dockRow.querySelectorAll('.pmax')) { b.textContent = mx ? 'Back' : 'Full'; b.title = mx ? 'Back to the tracks and spectrogram' : 'Make this panel fill the screen'; }
  for (const sp of [...el.dockRow.querySelectorAll('.vsplit')]) sp.remove();
  for (const k of Object.keys(PANE_EL)) paneEl(k).hidden = !isOpen(k);
  open.forEach((k, i) => {
    const pn = paneEl(k); pn.style.flex = `${S.dock.w[k] || 400} 1 0`; el.dockRow.appendChild(pn);
    if (i < open.length - 1) { const sp = document.createElement('div'); sp.className = 'vsplit'; sp.title = 'Drag to resize'; attachVSplit(sp, k, open[i + 1]); el.dockRow.appendChild(sp); }
  });
  for (const b of el.paneBtns.querySelectorAll('button')) b.classList.toggle('on', isOpen(b.dataset.pane));
  dirtyAll(); S.dirty.spec = true; scheduleSpec(60); requestDraw();
}
function attachVSplit(sp, a, b) {   // drag a divider between two panels
  sp.addEventListener('pointerdown', (e) => {
    sp.setPointerCapture(e.pointerId); sp.classList.add('drag');
    for (const k of S.dock.open) { S.dock.w[k] = paneEl(k).offsetWidth; paneEl(k).style.flex = `${S.dock.w[k]} 1 0`; }
    const wa = S.dock.w[a], wb = S.dock.w[b], x0 = e.clientX;
    const move = (ev) => {
      const dx = Math.max(130 - wa, Math.min(wb - 130, ev.clientX - x0));
      S.dock.w[a] = wa + dx; S.dock.w[b] = wb - dx;
      paneEl(a).style.flex = `${wa + dx} 1 0`; paneEl(b).style.flex = `${wb - dx} 1 0`; requestDraw();
    };
    const up = () => { sp.classList.remove('drag'); sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', up); };
    sp.addEventListener('pointermove', move); sp.addEventListener('pointerup', up);
  });
}
el.splitDock.addEventListener('pointerdown', (e) => {   // drag the divider between the spectrogram and the panels
  el.splitDock.setPointerCapture(e.pointerId); el.splitDock.classList.add('drag');
  const y0 = e.clientY, h0 = S.dock.h;
  const move = (ev) => {
    S.dock.h = Math.max(110, Math.min(maxDockH(), h0 - (ev.clientY - y0)));
    el.dock.style.height = S.dock.h + 'px'; dirtyAll(); S.dirty.spec = true; scheduleSpec(120); requestDraw();
  };
  const up = () => { el.splitDock.classList.remove('drag'); el.splitDock.removeEventListener('pointermove', move); el.splitDock.removeEventListener('pointerup', up); };
  el.splitDock.addEventListener('pointermove', move); el.splitDock.addEventListener('pointerup', up);
});
el.paneBtns.addEventListener('click', (e) => { const b = e.target.closest('button[data-pane]'); if (b) setPane(b.dataset.pane, !isOpen(b.dataset.pane)); });
for (const k of Object.keys(PANE_EL)) {
  const pn = paneEl(k);
  pn.querySelector('.pclose').onclick = () => setPane(k, false);
  const mxb = document.createElement('button'); mxb.className = 'pmax'; pn.querySelector('.pclose').before(mxb);
  mxb.onclick = () => { S.dock.max = !S.dock.max; layoutDock(); };
  const set = pn.querySelector('.pset'), fxp = pn.querySelector('.pfx');
  if (set && fxp) set.onclick = () => { fxp.hidden = !fxp.hidden; };
}
const plocal = (e, cv) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height }; };

// ── 3D panel: drag = rotate · right-drag = move · Shift-drag = up/down · wheel = zoom · click = mark a point · double-click = reset ──
let d3 = null;
el.c3d.addEventListener('pointerdown', (e) => {
  if (!project.tracks.length || !v3) return;
  el.c3d.setPointerCapture(e.pointerId);
  const p = plocal(e, el.c3d); v3.hoverPt = null; S.tip3 = null;
  const lift = e.shiftKey, pan = lift || e.button === 2 || e.button === 1 || e.ctrlKey;
  d3 = { kind: pan ? 'pan' : 'orbit', lift, x0: p.x, y0: p.y, lx: p.x, ly: p.y, az0: S.fx.az, el0: S.fx.el, moved: false };
});
el.c3d.addEventListener('pointermove', (e) => {
  if (!v3) return;
  const p = plocal(e, el.c3d);
  if (d3) {
    d3.moved = true;
    if (d3.kind === 'orbit') {
      S.fx.az = d3.az0 - (p.x - d3.x0) * 0.008; S.fx.el = Math.max(0.04, Math.min(1.5, d3.el0 + (p.y - d3.y0) * 0.008));
      applyFx(); syncFxUi(); return;
    }
    if (d3.lift) { S.fx.ty = Math.max(-3, Math.min(3, S.fx.ty + (p.y - d3.ly) * S.fx.dist * 0.0019)); d3.ly = p.y; syncFxUi(); applyFx(); return; }
    v3.opt.az = S.fx.az; v3.opt.dist = S.fx.dist; v3.opt.tx = S.fx.tx; v3.opt.tz = S.fx.tz;
    v3.pan(p.x - d3.lx, p.y - d3.ly); d3.lx = p.x; d3.ly = p.y;
    S.fx.tx = v3.opt.tx; S.fx.tz = v3.opt.tz; S.dirty.cam = true; requestDraw(); return;
  }
  hover3d(p);
});
el.c3d.addEventListener('pointerup', (e) => {
  if (!d3) return;
  const dd = d3, q = plocal(e, el.c3d); d3 = null;
  if (dd.kind === 'orbit' && Math.abs(q.x - dd.x0) + Math.abs(q.y - dd.y0) < 4 && v3 && v3.h && v3.meta) {
    const hit = v3.pick(q.x * dpr(), q.y * dpr(), 24 * dpr());
    if (hit) { const M = v3.meta; S.sel3 = { t: M.view.start + (hit.i / (v3.nx - 1)) * M.view.dur, f: vToHz(M.mode, M.fview, hit.j / (v3.nz - 1)) }; }
    else S.sel3 = null;
    syncSel3();
  }
  S.dirty.cam = true; requestDraw();
});
el.c3d.addEventListener('pointerleave', () => { if (v3) v3.hoverPt = null; S.tip3 = null; S.dirty.cam = true; requestDraw(); });
el.c3d.addEventListener('contextmenu', (e) => e.preventDefault());
el.c3d.addEventListener('wheel', (e) => {
  e.preventDefault();
  S.fx.dist = Math.max(0.5, Math.min(16, S.fx.dist * Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)))); applyFx(); syncFxUi();
}, { passive: false });
el.c3d.addEventListener('dblclick', () => { Object.assign(S.fx, { az: -0.3, el: 0.5, dist: 3.5, tx: 0, ty: 0, tz: 0 }); applyFx(); syncFxUi(); });
function hover3d(p) {
  S.tip3 = null; v3.hoverPt = null;
  if (project.tracks.length && v3.h && v3.meta) {
    const d = dpr(), hit = v3.pick(p.x * d, p.y * d, 18 * d);
    if (hit) {
      const M = v3.meta, nx = v3.nx, nz = v3.nz, binHz = project.sr / (M.fft || +el.selFft.value);
      const tt = M.view.start + (hit.i / (nx - 1)) * M.view.dur, vv = hit.j / (nz - 1), half = 0.5 / (nz - 1);
      const f = vToHz(M.mode, M.fview, vv), fLo = vToHz(M.mode, M.fview, Math.max(0, vv - half)), fHi = vToHz(M.mode, M.fview, Math.min(1, vv + half));
      const level = M.floor + v3.h[hit.j * nx + hit.i] * -M.floor;
      S.tip3 = { x: p.x, y: p.y, lines: [`Time   ${fmtTime(tt, 0.001)}`, `Freq   ${f.toFixed(f < 100 ? 1 : 0)} Hz   (${fLo.toFixed(0)} – ${fHi.toFixed(0)} Hz)`,
        `Bin    #${Math.round(fLo / binHz)} – #${Math.round(fHi / binHz)}`, `Level  ${level.toFixed(1)} dB`] };
      v3.hoverPt = hit; el.stHover.textContent = `${fmtTime(tt, 0.01)}   ${fmtHz(f)}   ${level.toFixed(1)} dB`;
    }
  }
  S.dirty.cam = true; requestDraw();
}

// ── Spectrum (2D) panel with the EQ curve: drag a dot = frequency/gain · wheel on a dot = Q · wheel elsewhere = zoom · double-click = add / remove ──
let dSpec = null;
function eqPickP(p) {
  const tr = selTrack(); if (!tr) return -1;
  const d = dpr(), W = el.spectrum.width, H = el.spectrum.height, mode = el.selScale.value, px = p.x * d, py = p.y * d;
  let best = -1, bd = 14 * d;
  tr.fx.bands.forEach((b, i) => {
    const dist = Math.hypot(hzToV(mode, S.fview, b.f) * W - px, eqYofG(tr.fx.eqOn ? b.g : 0, H, d) - py);
    if (dist < bd) { bd = dist; best = i; }
  });
  return best;
}
function eqEdit(fn) {   // apply an EQ change to every selected track, then refresh the audio and any open panel
  for (const t of selectedTracks()) fn(t.fx);
  engine.applyGains(); if (fxUi && !el.panelEffects.hidden) fxUi.sync(); requestDraw();
}
el.spectrum.addEventListener('pointerdown', (e) => {
  if (!project.tracks.length) return;
  const p = plocal(e, el.spectrum), i = eqPickP(p); if (i < 0) return;
  el.spectrum.setPointerCapture(e.pointerId); dSpec = { i, moved: false }; S.eqBand = i; S.tipSpec = null;
});
el.spectrum.addEventListener('pointermove', (e) => {
  const p = plocal(e, el.spectrum), d = dpr();
  if (dSpec) {
    if (!dSpec.moved) { dSpec.moved = true; pushUndo(); }
    const f = vToHz(el.selScale.value, S.fview, Math.max(0, Math.min(1, p.x / p.w))), g = Math.round(eqGofY(p.y * d, el.spectrum.height, d) * 2) / 2, i = dSpec.i;
    eqEdit((fx) => { const b = fx.bands[i]; if (!b) return; const shelf = b.type !== 'peaking'; b.f = Math.max(shelf ? 30 : 40, Math.min(shelf ? 18000 : 16000, f)); b.g = g; });
    return;
  }
  el.spectrum.style.cursor = eqPickP(p) >= 0 ? 'grab' : 'crosshair';
  if (project.tracks.length) {
    const f = vToHz(el.selScale.value, S.fview, Math.max(0, Math.min(1, p.x / p.w)));
    S.tipSpec = { lines: pointInfo(currentPos(), f, currentEntry()), x: p.x, y: p.y };
  }
  requestDraw();
});
el.spectrum.addEventListener('pointerup', () => { if (!dSpec) return; dSpec = null; S.eqBand = -1; syncButtons(); requestDraw(); });
el.spectrum.addEventListener('pointerleave', () => { S.tipSpec = null; requestDraw(); });
el.spectrum.addEventListener('dblclick', (e) => {
  if (!selTrack()) return;
  const p = plocal(e, el.spectrum), i = eqPickP(p), d = dpr();
  pushUndo();
  if (i >= 0) eqEdit((fx) => { fx.bands.splice(i, 1); });
  else {
    if (selectedTracks().some((t) => t.fx.bands.length >= 8)) { S.undo.pop(); flash('The EQ already has 8 points.', 1800); return; }
    const f = vToHz(el.selScale.value, S.fview, Math.max(0, Math.min(1, p.x / p.w))), g = eqGofY(p.y * d, el.spectrum.height, d);
    eqEdit((fx) => { addBand(fx, f, g); });
  }
  syncButtons();
});
el.spectrum.addEventListener('wheel', (e) => {
  e.preventDefault();
  const p = plocal(e, el.spectrum), qi = eqPickP(p);
  if (qi >= 0) {
    pushUndo(); eqEdit((fx) => { const b = fx.bands[qi]; if (b) b.q = Math.max(0.2, Math.min(12, b.q * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); });
    S.eqBand = qi; clearTimeout(S.eqT); S.eqT = setTimeout(() => { S.eqBand = -1; requestDraw(); }, 900); return;
  }
  S.fview = zoomFreq(el.selScale.value, S.fview, nyq(), p.x / p.w, Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
  S.dirty.spec = true; syncButtons(); requestDraw();
}, { passive: false });

// ── Stereo panel: click to move the playhead ──
el.stereo.addEventListener('pointerdown', (e) => { if (!project.tracks.length) return; const p = plocal(e, el.stereo); seek(S.view.start + (p.x / p.w) * S.view.dur); syncButtons(); requestDraw(); });

function drawPanes(rebuild) {   // every open panel, each frame
  if (isOpen('3d') && v3) render3d(rebuild);
  if (isOpen('spectrum')) drawSpectrumNow();
  if (isOpen('stereo')) drawStereoNow();
  if (isOpen('cymatics')) drawCymNow();
}
function drawStereoNow() {
  drawStrips(el.stereo, selTrack(), S.view, dpr());
  const g = el.stereo.getContext('2d'), W = el.stereo.width, H = el.stereo.height, x = ((currentPos() - S.view.start) / S.view.dur) * W;
  if (x >= 0 && x <= W) { g.strokeStyle = 'rgba(255,107,157,.95)'; g.lineWidth = Math.max(1, dpr()); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
  drawGonioNow();
}
function drawMain() { drawSpec(); drawPanes(true); }
function liveMain() { drawPanes(false); }
function currentEntry() {
  const tr = selTrack(); return tr ? cache.get(tr, panels()[0], +el.selFft.value) : null;
}
function syncSel3() {   // map the clicked (time, Hz) onto the current 3D grid
  if (!v3) return;
  const sp = S.sel3, M = v3.meta;
  if (!sp || !M) { v3.selPt = null; v3.selText = ''; return; }
  const u = (sp.t - M.view.start) / M.view.dur, vv = hzToV(M.mode, M.fview, sp.f);
  if (u < 0 || u > 1 || vv < 0 || vv > 1) { v3.selPt = null; return; }
  const i = Math.round(u * (v3.nx - 1)), j = Math.round(vv * (v3.nz - 1));
  v3.selPt = { i, j };
  const level = M.floor + v3.h[j * v3.nx + i] * -M.floor;
  v3.selText = `${fmtTime(sp.t, 0.01)} · ${fmtHz(sp.f)} · ${level.toFixed(1)} dB`;
}
function render3d(rebuild) {
  if (!v3 && !ensure3d()) return;
  const mode = el.selScale.value, d = dpr(), floor = +el.rngFloor.value, entry = currentEntry();
  if (rebuild) {
    applyFx();
    v3.setData(entry, {
      view: S.view, fview: S.fview, mode, sr: project.sr, floor,
      labels: {
        origin: `${fmtTime(S.view.start, 0.1)} · ${fmtHz(S.fview.f0)} · ${Math.round(floor)} dB`,
        tticks: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1].map((f) => ({ frac: f, text: fmtTime(S.view.start + f * S.view.dur, S.view.dur < 20 ? 0.5 : 1) })),
        dbticks: [0.5, 1].map((u) => ({ u, text: Math.round(floor + u * -floor) + ' dB' })),
        ticks: freqTicks(mode, S.fview, el.c3d.width, 56 * d).map((f) => ({ v: hzToV(mode, S.fview, f), text: fmtHz(f) })) },
    });
  }
  if (rebuild) syncSel3();
  v3.playFrac = (currentPos() - S.view.start) / S.view.dur;
  const sp = entry ? spectrumColumns(entry, currentPos(), S.sel, S.fview, mode, project.sr, 256) : null;
  v3.peaks = [];
  if (sp) {
    const cols = smoothCols(sp.cols, S.fx.smooth);
    for (const i of findPeaks(cols, floor, 24, 4)) {
      const v = i / 255, f = vToHz(mode, S.fview, v), u = Math.max(0, Math.min(1, (cols[i] - floor) / -floor));
      v3.peaks.push({ v, u, text: f >= 1000 ? (f / 1000).toFixed(2) + ' kHz' : Math.round(f) + ' Hz', color: rgbAt(LUT, 0.4 + 0.6 * u) });
    }
  }
  v3.render(d);
  if (v3.labelError) el.stHover.textContent = '3D labels error: ' + v3.labelError;   // visible instead of silently missing axes
}
let cym = null;
function drawCymNow() {
  if (!cym) cym = new Cymatics(16000);
  const entry = currentEntry(), floor = +el.rngFloor.value;
  const sp = entry ? spectrumColumns(entry, currentPos(), S.sel, { f0: 40, f1: Math.min(9000, project.sr / 2) }, 'log', project.sr, 400) : null;
  const peaks = [];
  if (sp) for (const i of findPeaks(sp.cols, floor, 22, 4)) {
    peaks.push({ f: vToHz('log', { f0: 40, f1: Math.min(9000, project.sr / 2) }, i / 399), amp: Math.max(0.05, Math.min(1, (sp.cols[i] - floor) / -floor)) });
  }
  cym.setPeaks(peaks); cym.step(); cym.step();
  cym.draw(el.cym, LUT, dpr());
}
function drawSpectrumNow() {
  const mode = el.selScale.value, entry = currentEntry();
  const data = entry ? spectrumColumns(entry, currentPos(), S.sel, S.fview, mode, project.sr, Math.max(64, Math.min(1400, el.spectrum.width))) : null;
  drawSpectrum(el.spectrum, { data, d: dpr(), mode, fview: S.fview, floor: +el.rngFloor.value, lut: LUT, smooth: S.fx.smooth, opacity: S.fx.opacity, eq: selTrack() ? { fx: selTrack().fx, active: S.eqBand } : null });
  if (S.tipSpec && !dSpec) drawTip(el.spectrum.getContext('2d'), dpr(), el.spectrum.width, el.spectrum.height, S.tipSpec);
}
function drawGonioNow() {
  const pos = currentPos();
  const win = engine.playing ? { t0: pos - 0.08, t1: pos } : (S.sel ? S.sel : { t0: Math.max(0, S.playhead - 0.05), t1: S.playhead + 0.05 });
  drawGonio(el.gonio, selTrack(), win, dpr());
}

// ───────────────────────── Colour maps + effects panel ─────────────────────────
function buildSwatches() {
  el.swatches.innerHTML = '';
  for (const [key, pal] of Object.entries(PALETTES)) {
    const b = document.createElement('button');
    b.className = 'swatch'; b.dataset.key = key; b.title = pal.label; b.style.background = cssGradient(key, false);
    b.innerHTML = `<span>${pal.label}</span>`;
    b.onclick = () => { S.cmap = key; applyCmap(); };
    el.swatches.appendChild(b);
  }
  applyCmap();
}
function applyCmap() {
  LUT = buildLut(S.cmap, S.invert);
  for (const b of el.swatches.children) { b.classList.toggle('on', b.dataset.key === S.cmap); b.style.background = cssGradient(b.dataset.key, S.invert); }
  if (v3) v3.setLut(LUT);
  S.dirty.spec = true; requestDraw();
}
const FX_SLIDERS = [
  { label: 'Zoom', min: 0, max: 100, only3d: true, get: () => (Math.log(16 / S.fx.dist) / Math.log(16 / 0.5)) * 100, set: (v) => { S.fx.dist = 16 * Math.pow(0.5 / 16, v / 100); }, fmt: (v) => Math.round(v) + '%' },
  { label: 'Lift (up/down)', min: -100, max: 100, only3d: true, get: () => (S.fx.ty / 3) * 100, set: (v) => { S.fx.ty = (v / 100) * 3; }, fmt: (v) => Math.round(v) },
  { label: 'Height', min: 5, max: 100, only3d: true, get: () => S.fx.hs * 100, set: (v) => { S.fx.hs = v / 100; }, fmt: (v) => Math.round(v) + '%' },
  { label: 'Tilt', min: 3, max: 86, only3d: true, get: () => (S.fx.el * 180) / Math.PI, set: (v) => { S.fx.el = (v * Math.PI) / 180; }, fmt: (v) => Math.round(v) + '°' },
  { label: 'Rotation', min: -180, max: 180, only3d: true, get: () => (S.fx.az * 180) / Math.PI, set: (v) => { S.fx.az = (v * Math.PI) / 180; }, fmt: (v) => Math.round(v) + '°' },
  { label: 'Smoothing', min: 0, max: 100, get: () => S.fx.smooth * 100, set: (v) => { S.fx.smooth = v / 100; }, fmt: (v) => Math.round(v) + '%' },
  { label: 'Brightness', min: 30, max: 200, only3d: true, get: () => S.fx.bright * 100, set: (v) => { S.fx.bright = v / 100; }, fmt: (v) => Math.round(v) + '%' },
  { label: 'Color opacity', min: 0, max: 100, get: () => S.fx.opacity * 100, set: (v) => { S.fx.opacity = v / 100; }, fmt: (v) => Math.round(v) + '%' },
];
const FX_CHECKS = [
  { key: 'axis', label: 'Axes', only3d: true }, { key: 'grid', label: 'Floor grid', only3d: true },
  { key: 'wire', label: 'Wireframe', only3d: true },
];
const FX_UI = [];   // every built settings panel registers its sliders here so they stay in sync
function buildFxPanel(root, is2d) {
  root.innerHTML = '';
  FX_SLIDERS.forEach((cfg) => {
    const row = document.createElement('div'); row.className = 'fxrow' + (cfg.only3d ? ' only3d' : '');
    row.innerHTML = `<span>${cfg.label}</span><input type="range" min="${cfg.min}" max="${cfg.max}" step="1"><output></output>`;
    const inp = row.querySelector('input'), out = row.querySelector('output');
    FX_UI.push({ cfg, inp, out });
    inp.oninput = () => { cfg.set(+inp.value); S.dirty.spec = true; applyFx(); syncFxUi(); };
    root.appendChild(row);
  });
  root.appendChild(document.createElement('hr'));
  FX_CHECKS.forEach((cfg) => {
    const l = document.createElement('label'); l.className = 'fxchk' + (cfg.only3d ? ' only3d' : '');
    l.innerHTML = `<input type="checkbox"> ${cfg.label}`;
    const c = l.querySelector('input'); c.checked = S.fx[cfg.key];
    c.onchange = () => { S.fx[cfg.key] = c.checked; S.dirty.spec = true; applyFx(); };
    root.appendChild(l);
  });
  if (!is2d) {
    const hint = document.createElement('div'); hint.className = 'muted small only3d';
    hint.textContent = 'Drag: rotate · Right-drag: move · Shift + drag: up/down · wheel: zoom · click: mark a point · double-click: reset';
    root.appendChild(hint);
  }
  syncFxUi();
}
function syncFxUi() {
  for (const { cfg, inp, out } of FX_UI) { const v = cfg.get(); inp.value = v; out.textContent = cfg.fmt(v); }
}

// ───────────────────────── UI sync ─────────────────────────
function setTool(name) {
  S.tool = name;
  for (const [k, b] of Object.entries(el.tools)) b.classList.toggle('on', k === name);
  el.stage.classList.remove('tool-select', 'tool-hand', 'tool-zoom'); el.stage.classList.add('tool-' + name);
}
function joinable() {
  const cnt = new Map();
  for (const c of selClips()) { const t = project.tracks.find((x) => x.clips.includes(c)); if (t) cnt.set(t, (cnt.get(t) || 0) + 1); }
  return [...cnt.values()].some((n) => n >= 2);
}
function syncButtons() {
  const has = project.tracks.length > 0;
  el.btnPlay.disabled = el.btnStop.disabled = !has;
  el.btnPlay.innerHTML = engine.playing ? '&#10074;&#10074; Pause' : '&#9654; Play';
  el.btnCrop.disabled = el.btnZoomSel.disabled = !(has && S.sel);
  el.btnNorm.disabled = el.btnExport.disabled = el.btnExportTrack.disabled = el.btnFit.disabled = !has;
  el.btnResetSpec.disabled = !has;
  const st = selTrack(); el.rngWidth.disabled = !has;
  if (st && document.activeElement !== el.rngWidth) { el.rngWidth.value = Math.round((st.width == null ? 1 : st.width) * 100); el.outWidth.textContent = el.rngWidth.value + '%'; }
  el.btnSplit.disabled = el.btnSplitAll.disabled = !has;
  el.btnDelete.disabled = !(has && (S.selClip || S.sel));
  el.btnJoin.disabled = !(has && joinable());
  el.btnExportClip.disabled = !(has && S.selClip);
  el.btnMerge.disabled = !(has && selectedTracks().length >= 2);
  el.btnFx.disabled = el.btnMarker.disabled = !has;
  el.btnSplitMarkers.disabled = el.btnExportSections.disabled = !(has && project.markers.length);
  if (fxUi && !el.panelEffects.hidden) fxUi.sync();
  el.btnUndo.disabled = S.undo.length === 0;
  el.stSel.textContent = S.sel ? `Selection ${fmtTime(S.sel.a, 0.01)} – ${fmtTime(S.sel.b, 0.01)}  (${(S.sel.b - S.sel.a).toFixed(2)} s)` : '';
}

// ───────────────────────── Wire up ─────────────────────────
el.btnOpen.onclick = () => el.file.click();
el.file.onchange = () => { if (el.file.files.length) loadFiles([...el.file.files]); el.file.value = ''; };
el.btnDemo.onclick = loadDemo;
el.btnPlay.onclick = togglePlay;
el.btnStop.onclick = () => stopPlay(true);
el.btnCrop.onclick = cropToSelection;
el.btnNorm.onclick = normalizeTrack;
el.btnUndo.onclick = undo;
// ── Phones & touch: Tools drawer, two-finger pinch / pan ──
function phone() { return window.matchMedia('(max-width: 760px), (max-height: 520px) and (pointer: coarse)').matches; }
{
  const tools = document.querySelector('.tools'), more = $('btnMore');
  const setDrawer = (on) => { tools.classList.toggle('open', on); more.setAttribute('aria-expanded', String(on)); more.innerHTML = on ? 'Tools &#9652;' : 'Tools &#9662;'; };
  more.onclick = () => setDrawer(!tools.classList.contains('open'));
  tools.querySelector('.more').addEventListener('click', (e) => { if (e.target.closest('button')) setDrawer(false); });
  el.stage.addEventListener('pointerdown', () => setDrawer(false), true);
}
/** Two-finger gesture on a node: h.start(m) when the second finger lands, h.move(m) while both move. m = {x, y, d} (centre + finger distance, page px). */
function pinchable(node, h) {
  const pts = new Map(); let on = false;
  const mid = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
  node.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) { on = true; h.start(mid()); e.stopImmediatePropagation(); } else if (on) e.stopImmediatePropagation();
  }, true);
  node.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (on) { e.stopImmediatePropagation(); if (pts.size >= 2) h.move(mid()); }
  }, true);
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (on) { e.stopImmediatePropagation(); if (pts.size === 0) on = false; }
  };
  node.addEventListener('pointerup', up, true); node.addEventListener('pointercancel', up, true);
}
{
  let st = null;
  pinchable(el.over, {
    start: (m) => { drag = null; const r = el.over.getBoundingClientRect(); st = { d: m.d, dur: S.view.dur, tAt: x2t(m.x - r.left, r.width) }; },
    move: (m) => {
      if (!st || !project.tracks.length) return;
      const r = el.over.getBoundingClientRect(), nd = Math.min(D(), Math.max(0.02, st.dur * st.d / m.d));
      setView(st.tAt - ((m.x - r.left) / r.width) * nd, nd, 90);
    },
  });
  let s3 = null;
  pinchable(el.c3d, {
    start: (m) => { d3 = null; s3 = { d: m.d, dist: S.fx.dist, x: m.x, y: m.y }; },
    move: (m) => {
      if (!s3 || !v3) return;
      S.fx.dist = Math.max(0.5, Math.min(16, s3.dist * s3.d / m.d));
      v3.opt.az = S.fx.az; v3.opt.dist = S.fx.dist; v3.opt.tx = S.fx.tx; v3.opt.tz = S.fx.tz;
      v3.pan(m.x - s3.x, m.y - s3.y); s3.x = m.x; s3.y = m.y;
      S.fx.tx = v3.opt.tx; S.fx.tz = v3.opt.tz; applyFx(); syncFxUi();
    },
  });
}
/** Touch screens have no double-click on every browser: make a quick double tap fire one, once. */
function doubleTap(node) {
  let last = null, down = null, synth = 0;
  node.addEventListener('dblclick', (e) => { if (e.isTrusted && Date.now() - synth < 800) e.stopImmediatePropagation(); }, true);
  node.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') down = { x: e.clientX, y: e.clientY }; }, true);
  node.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'touch' || !down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10; down = null;
    if (moved) { last = null; return; }
    const now = Date.now();
    if (last && now - last.t < 350 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30) {
      last = null; synth = now;
      node.dispatchEvent(new MouseEvent('dblclick', { clientX: e.clientX, clientY: e.clientY, bubbles: true }));
    } else last = { t: now, x: e.clientX, y: e.clientY };
  }, true);
}
doubleTap(el.spectrum); doubleTap(el.c3d); doubleTap(el.over);
// iPhones without audioSession (older iOS) mute Web Audio when the silent switch is on: a looping silent <audio> moves it to the media channel.
if (!navigator.audioSession && /iP(hone|ad|od)|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) {
  const once = () => {
    window.removeEventListener('touchend', once, true); window.removeEventListener('click', once, true);
    const n = 4410, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 44100, true); v.setUint32(28, 88200, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    const a = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))); a.loop = true; a.play().catch(() => {});
  };
  window.addEventListener('touchend', once, true); window.addEventListener('click', once, true);
}
el.btnExport.onclick = () => exportAudio(false);
el.btnExportTrack.onclick = () => exportAudio(true);
el.btnExportClip.onclick = exportClip;
el.btnMarker.onclick = addMarker; el.btnSplitMarkers.onclick = splitAtMarkers; el.btnExportSections.onclick = exportSections;
fxUi = buildEffectsPanel(el.panelEffects, {
  targets: () => selectedTracks(),
  onBegin: pushUndo,
  onChange: () => engine.applyGains(),
  onClose: () => el.btnFx.classList.remove('on'),
});
el.btnFx.onclick = () => { el.panelEffects.hidden = !el.panelEffects.hidden; el.btnFx.classList.toggle('on', !el.panelEffects.hidden); fxUi.sync(); };
el.btnFit.onclick = fitAll;
el.btnZoomSel.onclick = () => S.sel && setView(S.sel.a, S.sel.b - S.sel.a, 10);
el.btnResetSpec.onclick = resetFreq;
el.btnSplit.onclick = () => splitAction(false);
el.btnSplitAll.onclick = () => splitAction(true);
el.btnDelete.onclick = deleteAction;
el.btnMerge.onclick = mergeAction; el.btnJoin.onclick = joinAction;
for (const [k, b] of Object.entries(el.tools)) b.onclick = () => setTool(k);
el.selChan.onchange = () => { dirtyAll(); scheduleSpec(10); };
el.selFft.onchange = () => { cache.clear(); scheduleSpec(10); };
el.selScale.onchange = () => { resetFreq(); };
el.chkInvert.onchange = () => { S.invert = el.chkInvert.checked; applyCmap(); };
el.rngWidth.addEventListener('pointerdown', pushUndo);
el.rngWidth.oninput = () => {
  const w = +el.rngWidth.value / 100; el.outWidth.textContent = el.rngWidth.value + '%';
  for (const t of selectedTracks()) t.width = w;
  engine.applyGains(); S.dirty.spec = true; requestDraw();
};
el.rngFloor.oninput = () => { el.outFloor.textContent = el.rngFloor.value + ' dB'; S.dirty.spec = true; requestDraw(); };

window.addEventListener('keydown', (e) => {
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'range') return;
  if (e.metaKey || e.ctrlKey) { if (e.code === 'KeyZ') { e.preventDefault(); undo(); } return; }
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.code === 'Escape') { stopPlay(true); S.sel = null; if (S.sel3) { S.sel3 = null; syncSel3(); S.dirty.cam = true; } syncButtons(); requestDraw(); }
  else if (e.code === 'KeyS') { e.preventDefault(); splitAction(e.shiftKey); }
  else if (e.code === 'KeyM') { e.preventDefault(); addMarker(); }
  else if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); deleteAction(); }
  else if (e.code === 'KeyV') setTool('select');
  else if (e.code === 'KeyH') setTool('hand');
  else if (e.code === 'KeyZ') setTool('zoom');
});
['dragenter', 'dragover'].forEach((ev) => el.stage.addEventListener(ev, (e) => { e.preventDefault(); el.stage.classList.add('drag'); }));
['dragleave', 'drop'].forEach((ev) => el.stage.addEventListener(ev, (e) => { e.preventDefault(); el.stage.classList.remove('drag'); }));
el.stage.addEventListener('drop', (e) => { const fs = [...e.dataTransfer.files].filter((f) => f.type.startsWith('audio') || /\.(wav|mp3|m4a|flac|ogg)$/i.test(f.name)); if (fs.length) loadFiles(fs); });
window.addEventListener('resize', () => { if (S.dock.open.length) layoutDock(); dirtyAll(); scheduleSpec(150); });

buildSwatches(); buildFxPanel(el.panelFx3, false); buildFxPanel(el.panelFx2, true); layoutDock(); setTool('select'); syncButtons(); requestDraw();

// Exposed for debugging in the console only.
window.__studio = { project, engine, S };
