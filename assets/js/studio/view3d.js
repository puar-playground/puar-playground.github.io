/* view3d.js — WebGL2 spectrogram surface. Frequency runs left→right, time runs front→back. No external libraries. */
import { vToHz } from './spectro.js';

const VS = `#version 300 es
in vec2 aPos; in float aH;
uniform mat4 uMVP; uniform float uScale; uniform float uXs; uniform float uZs;
out float vH; out vec3 vW;
void main() {
  vec3 p = vec3((aPos.x - 0.5) * 2.0 * uXs, aH * uScale, (0.5 - aPos.y) * uZs);   // x = time (left→right), z = frequency (low frequency at the front)
  vH = aH; vW = p; gl_Position = uMVP * vec4(p, 1.0);
}`;
const FS = `#version 300 es
precision highp float;
in float vH; in vec3 vW;
uniform sampler2D uLut; uniform float uAlpha, uBright, uLit;
out vec4 o;
void main() {
  vec3 c = texture(uLut, vec2(clamp(vH, 0.0, 1.0), 0.5)).rgb * uBright;
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  if (n.y < 0.0) n = -n;
  float l = mix(1.0, 0.45 + 0.55 * max(dot(n, normalize(vec3(0.4, 1.0, 0.3))), 0.0), uLit);
  float fade = mix(0.18, 1.0, smoothstep(0.0, 0.22, vH));
  o = vec4(c * l, uAlpha * fade);
}`;
const VS2 = `#version 300 es
in vec3 aP; uniform mat4 uMVP; void main() { gl_Position = uMVP * vec4(aP, 1.0); }`;
const FS2 = `#version 300 es
precision mediump float; uniform vec4 uC; out vec4 o; void main() { o = uC; }`;

const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
const persp = (fov, asp, n, f) => { const t = 1 / Math.tan(fov / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; };
function lookAt(e, c, u) {
  let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], zl = Math.hypot(zx, zy, zz); zx /= zl; zy /= zl; zz /= zl;
  let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx, xl = Math.hypot(xx, xy, xz); xx /= xl; xy /= xl; xz /= xl;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx, o = new Float32Array(16);
  o[0] = xx; o[1] = yx; o[2] = zx; o[4] = xy; o[5] = yy; o[6] = zy; o[8] = xz; o[9] = yz; o[10] = zz;
  o[12] = -(xx * e[0] + xy * e[1] + xz * e[2]); o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]); o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]); o[15] = 1;
  return o;
}

export class View3D {
  constructor(canvas, labelCanvas) {
    this.c = canvas; this.lab = labelCanvas;
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    this.gl = gl; this.ok = !!gl;
    this.nx = 480; this.nz = 256; this.playFrac = -1; this.labels = null; this.peaks = [];   // nx columns = time, nz rows = frequency
    this.xs = 2.1; this.zs = 1.6;   // half-length along time (X), full depth along frequency (Z): a long strip
    this.opt = { az: -0.3, el: 0.5, dist: 3.5, tx: 0, tz: 0, hs: 0.5, bright: 1.0, opacity: 0.45, wire: true, xray: false, grid: true, axis: true, peakLabels: false, smooth: 0.4 };
    if (!gl) return;
    this.prog = this._program(VS, FS); this.prog2 = this._program(VS2, FS2);
    const nx = this.nx, nz = this.nz;
    this.vaoSurf = gl.createVertexArray(); gl.bindVertexArray(this.vaoSurf);
    const grid = new Float32Array(nx * nz * 2);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { grid[(j * nx + i) * 2] = i / (nx - 1); grid[(j * nx + i) * 2 + 1] = j / (nz - 1); }
    this.bufGrid = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.bufGrid); gl.bufferData(gl.ARRAY_BUFFER, grid, gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(this.prog, 'aPos'); gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    this.bufH = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.bufH); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(nx * nz), gl.DYNAMIC_DRAW);
    const aH = gl.getAttribLocation(this.prog, 'aH'); gl.enableVertexAttribArray(aH); gl.vertexAttribPointer(aH, 1, gl.FLOAT, false, 0, 0);
    const tri = new Uint32Array((nx - 1) * (nz - 1) * 6); let k = 0;
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1; tri.set([a, c, b, b, c, d], k); k += 6; }
    this.nTri = tri.length;
    this.bufTri = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufTri); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tri, gl.STATIC_DRAW);
    const lines = []; // wireframe: lines along time for every 3rd frequency row, lines along frequency for every 5th time column
    for (let j = 0; j < nz; j += 4) for (let i = 0; i < nx - 1; i++) lines.push(j * nx + i, j * nx + i + 1);
    for (let i = 0; i < nx; i += 8) for (let j = 0; j < nz - 1; j++) lines.push(j * nx + i, (j + 1) * nx + i);
    const li = new Uint32Array(lines); this.nLines = li.length;
    this.bufLines = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufLines); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, li, gl.STATIC_DRAW);
    this.vaoPlay = gl.createVertexArray(); gl.bindVertexArray(this.vaoPlay);
    this.bufPlay = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPlay); gl.bufferData(gl.ARRAY_BUFFER, 12 * 4, gl.DYNAMIC_DRAW);
    const aP = gl.getAttribLocation(this.prog2, 'aP'); gl.enableVertexAttribArray(aP); gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.tex = gl.createTexture();
    this.u = (p, n) => gl.getUniformLocation(p, n);
  }

  _program(vs, fs) {
    const gl = this.gl, mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  setLut(lut) {
    const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 256, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(lut.buffer, lut.byteOffset, 768));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  resetCamera() { Object.assign(this.opt, { az: -0.3, el: 0.5, dist: 3.5, tx: 0, ty: 0, tz: 0 }); }
  orbit(dx, dy) { this.opt.az += dx * 0.008; this.opt.el = Math.max(0.04, Math.min(1.5, this.opt.el + dy * 0.008)); }
  zoom(k) { this.opt.dist = Math.max(0.5, Math.min(16, this.opt.dist * k)); }
  /** Slide the look-at point along the floor, in screen directions (dx right, dy down, in CSS px). */
  pan(dx, dy) {
    const o = this.opt, k = o.dist * 0.0019, c = Math.cos(o.az), s = Math.sin(o.az);
    o.tx = Math.max(-this.xs, Math.min(this.xs, (o.tx || 0) - dx * k * c + dy * k * -s));
    o.tz = Math.max(-this.zs / 2, Math.min(this.zs / 2, (o.tz || 0) + dx * k * s + dy * k * -c));
  }

  /** Rebuild the height field from a cached STFT region for the given time/frequency viewport. */
  setData(entry, o) {
    const gl = this.gl, nx = this.nx, nz = this.nz;
    let h = new Float32Array(nx * nz);
    this.labels = o.labels;
    if (entry) {
      const r = entry.res, nyq = o.sr / 2, bs = (r.bins - 1) / nyq, span = -o.floor, half = 0.5 / (nz - 1);
      const lo = new Float32Array(nz), hi = new Float32Array(nz);
      for (let j = 0; j < nz; j++) {
        const v = j / (nz - 1);
        lo[j] = vToHz(o.mode, o.fview, Math.max(0, v - half)) * bs; hi[j] = vToHz(o.mode, o.fview, Math.min(1, v + half)) * bs;
      }
      for (let i = 0; i < nx; i++) {
        const ff = ((o.view.start + (i / (nx - 1)) * o.view.dur) * o.sr - r.base) / r.hop;
        if (ff < 0 || ff > r.frames - 1) continue;
        const fa = Math.floor(ff), fb = Math.min(r.frames - 1, fa + 1), w = ff - fa;
        for (let j = 0; j < nz; j++) {
          const val = (off) => {
            if (hi[j] - lo[j] <= 1) { const bc = Math.max(0, Math.min(r.bins - 1.001, (lo[j] + hi[j]) / 2)), b = bc | 0, f = bc - b; return r.data[off + b] * (1 - f) + r.data[off + b + 1] * f; }
            let m = -200; const b0 = Math.max(0, Math.ceil(lo[j])), b1 = Math.min(r.bins - 1, Math.floor(hi[j]));
            for (let b = b0; b <= b1; b++) if (r.data[off + b] > m) m = r.data[off + b];
            return m;
          };
          const db = val(fa * r.bins) * (1 - w) + val(fb * r.bins) * w;
          const u = (db - o.floor) / span; h[j * nx + i] = u < 0 ? 0 : u > 1 ? 1 : u;
        }
      }
      const passes = Math.round(this.opt.smooth * 4);
      for (let p = 0; p < passes; p++) {           // separable 3-tap blur
        const t = new Float32Array(h.length);
        for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = h[j * nx + Math.max(0, i - 1)], b = h[j * nx + i], c = h[j * nx + Math.min(nx - 1, i + 1)]; t[j * nx + i] = (a + 2 * b + c) / 4; }
        for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = (t[Math.max(0, j - 1) * nx + i] + 2 * t[j * nx + i] + t[Math.min(nz - 1, j + 1) * nx + i]) / 4;
      }
    }
    this.meta = { view: o.view, fview: o.fview, mode: o.mode, sr: o.sr, floor: o.floor, fft: entry ? entry.res.fft : null };   // for translating a picked grid point into time / Hz / bin
    this.h = h;   // kept so the glowing "current frame" line can follow the surface
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufH); gl.bufferSubData(gl.ARRAY_BUFFER, 0, h);
  }

  /** Grid point (time column i, frequency row j) whose screen position is nearest to (mx, my) in canvas pixels; null if none within `radius`. */
  pick(mx, my, radius) {
    if (!this.h) return null;
    const m = this._mvp(), nx = this.nx, nz = this.nz, hs = this.opt.hs, xs2 = 2 * this.xs, W = this.c.width, H = this.c.height;
    let best = null, bs = 1e18;
    for (let j = 0; j < nz; j += 2) {
      const z = (0.5 - j / (nz - 1)) * this.zs;
      for (let i = 0; i < nx; i += 2) {
        const x = (i / (nx - 1) - 0.5) * xs2, y = this.h[j * nx + i] * hs;
        const cw = m[3] * x + m[7] * y + m[11] * z + m[15]; if (cw <= 0.01) continue;
        const sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / cw * 0.5 + 0.5) * W, sy = (1 - ((m[1] * x + m[5] * y + m[9] * z + m[13]) / cw * 0.5 + 0.5)) * H;
        const dist = Math.hypot(sx - mx, sy - my);
        if (dist > radius) continue;
        const score = dist + cw * 2;               // among points under the cursor prefer the one nearer the camera
        if (score < bs) { bs = score; best = { i, j }; }
      }
    }
    return best;
  }

  _mvp() {
    const o = this.opt, W = this.c.width, H = this.c.height, ty = o.hs * 0.3 + (o.ty || 0), tx = o.tx || 0, tz = o.tz || 0;   // (tx, tz): panned look-at point on the floor; ty: lifted up/down
    const eye = [tx + o.dist * Math.cos(o.el) * Math.sin(o.az), ty + o.dist * Math.sin(o.el), tz + o.dist * Math.cos(o.el) * Math.cos(o.az)];
    return mul(persp(0.8, W / H, 0.05, 80), lookAt(eye, [tx, ty, tz], [0, 1, 0]));
  }
  _proj(m, x, y, z) {
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [(cx / cw * 0.5 + 0.5) * this.c.width, (1 - (cy / cw * 0.5 + 0.5)) * this.c.height];
  }

  render(d) {
    if (!this.ok) return;
    const gl = this.gl, o = this.opt, W = this.c.width, H = this.c.height, m = this._mvp();
    gl.viewport(0, 0, W, H); gl.clearColor(0.015, 0.02, 0.035, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.prog); gl.bindVertexArray(this.vaoSurf);
    gl.uniformMatrix4fv(this.u(this.prog, 'uMVP'), false, m); gl.uniform1f(this.u(this.prog, 'uScale'), o.hs);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(this.u(this.prog, 'uLut'), 0);
    gl.uniform1f(this.u(this.prog, 'uBright'), o.bright); gl.uniform1f(this.u(this.prog, 'uXs'), this.xs); gl.uniform1f(this.u(this.prog, 'uZs'), this.zs);
    // 1) translucent (or solid) surface
    const solid = !o.wire, alpha = solid ? 1 : o.opacity;
    if (alpha > 0.02) {
      gl.enable(gl.DEPTH_TEST); gl.depthMask(solid);
      if (solid) gl.disable(gl.BLEND); else { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); }
      gl.uniform1f(this.u(this.prog, 'uAlpha'), alpha); gl.uniform1f(this.u(this.prog, 'uLit'), 1);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufTri); gl.drawElements(gl.TRIANGLES, this.nTri, gl.UNSIGNED_INT, 0);
    }
    // 2) glowing wireframe
    if (o.wire) {
      if (o.xray) gl.disable(gl.DEPTH_TEST); else gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.uniform1f(this.u(this.prog, 'uAlpha'), 0.95); gl.uniform1f(this.u(this.prog, 'uLit'), 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufLines); gl.drawElements(gl.LINES, this.nLines, gl.UNSIGNED_INT, 0);
    }
    // 3) playhead plane
    if (this.playFrac >= 0 && this.playFrac <= 1) {
      const x = (this.playFrac - 0.5) * 2 * this.xs, s = o.hs, h = this.zs / 2;   // a vertical plane across the frequency range at the playhead time
      gl.bindVertexArray(this.vaoPlay); gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPlay);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([x, 0, -h, x, s, -h, x, s, h, x, 0, h]));
      gl.useProgram(this.prog2); gl.uniformMatrix4fv(this.u(this.prog2, 'uMVP'), false, m); gl.uniform4f(this.u(this.prog2, 'uC'), 1, 0.42, 0.62, 0.09);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.disable(gl.DEPTH_TEST);
      gl.drawArrays(gl.TRIANGLE_FAN, 0, 4);
    }
    gl.depthMask(true); gl.disable(gl.BLEND); gl.bindVertexArray(null);
    try { this._labels(m, d || 1); this.labelError = null; }
    catch (e) { if (this.labelError !== String(e)) console.error('3D axis/labels failed:', e); this.labelError = String(e); }
    if (this.overlayFn && this.lab) { try { this.overlayFn(this.lab.getContext('2d'), d || 1, this.lab.width, this.lab.height); } catch (e) { console.error(e); } }   // e.g. the hover tooltip, drawn last
  }

  _labels(m, d) {
    const L = this.lab, o = this.opt; if (!L) return;
    if (L.width !== this.c.width || L.height !== this.c.height) { L.width = this.c.width; L.height = this.c.height; }
    const g = L.getContext('2d'); g.clearRect(0, 0, L.width, L.height);
    const xs = this.xs || 1, zs = this.zs, P = (x, y, z) => this._proj(m, x * xs, y, z * zs);   // x in [-1,1], z in [-0.5,0.5]; scaled to world size
    if (o.grid) {
      g.strokeStyle = 'rgba(110,130,255,.26)'; g.lineWidth = d; g.beginPath();
      for (let k = 0; k <= 20; k++) { const x = -1 + (2 * k) / 20; g.moveTo(...P(x, 0, 0.5)); g.lineTo(...P(x, 0, -0.5)); }
      for (let k = 0; k <= 10; k++) { const z = 0.5 - k / 10; g.moveTo(...P(-1, 0, z)); g.lineTo(...P(1, 0, z)); }
      g.stroke();
    }
    g.strokeStyle = 'rgba(160,175,255,.5)'; g.lineWidth = d; g.beginPath();
    g.moveTo(...P(-1, 0, 0.5)); g.lineTo(...P(1, 0, 0.5)); g.lineTo(...P(1, 0, -0.5)); g.lineTo(...P(-1, 0, -0.5)); g.closePath(); g.stroke();
    if (this.h && this.playFrac >= 0 && this.playFrac <= 1) {
      // Glowing line along the surface at the frame being played (the spectrum of that instant, drawn over the surface).
      const nx = this.nx, nz = this.nz, i = Math.max(0, Math.min(nx - 1, Math.round(this.playFrac * (nx - 1)))), x = (this.playFrac - 0.5) * 2;
      const path = () => { g.beginPath(); for (let j = 0; j < nz; j++) { const p = P(x, this.h[j * nx + i] * o.hs, 0.5 - j / (nz - 1)); j ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); } };
      g.save(); g.lineJoin = 'round';
      g.shadowColor = 'rgba(120,255,255,.95)'; g.shadowBlur = 18 * d; g.strokeStyle = 'rgba(120,255,255,.9)'; g.lineWidth = 4 * d; path(); g.stroke();
      g.shadowBlur = 6 * d; g.shadowColor = '#ffffff'; g.strokeStyle = '#ffffff'; g.lineWidth = 1.8 * d; path(); g.stroke();
      g.restore();
    }
    if (this.hoverPt && this.h) {
      // The point under the mouse: ring on the surface plus a drop line to the floor.
      const { i, j } = this.hoverPt, nx = this.nx, nz = this.nz;
      const x = (i / (nx - 1) - 0.5) * 2, z = 0.5 - j / (nz - 1), hv = this.h[j * nx + i] * o.hs;
      const top = P(x, hv, z), base = P(x, 0, z);
      g.save(); g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = d; g.setLineDash([4 * d, 3 * d]);
      g.beginPath(); g.moveTo(top[0], top[1]); g.lineTo(base[0], base[1]); g.stroke(); g.setLineDash([]);
      g.shadowColor = '#fff'; g.shadowBlur = 10 * d; g.lineWidth = 2.5 * d;
      g.beginPath(); g.arc(top[0], top[1], 7 * d, 0, 7); g.stroke();
      g.beginPath(); g.arc(base[0], base[1], 3 * d, 0, 7); g.fillStyle = '#fff'; g.fill(); g.restore();
    }
    if (this.selPt && this.h) {
      // The clicked point: bright glowing dot on the surface, beam down to the floor, small callout.
      const { i, j } = this.selPt, nx = this.nx, nz = this.nz;
      const x = (i / (nx - 1) - 0.5) * 2, z = 0.5 - j / (nz - 1), hv = this.h[j * nx + i] * o.hs;
      const top = P(x, hv, z), base = P(x, 0, z);
      g.save(); g.lineCap = 'round';
      g.strokeStyle = 'rgba(255,230,120,.9)'; g.lineWidth = 1.5 * d; g.shadowColor = '#ffd84d'; g.shadowBlur = 8 * d;
      g.beginPath(); g.moveTo(top[0], top[1]); g.lineTo(base[0], base[1]); g.stroke();
      g.beginPath(); g.arc(base[0], base[1], 4 * d, 0, 7); g.fillStyle = 'rgba(255,230,120,.8)'; g.fill();
      g.shadowBlur = 26 * d; g.fillStyle = 'rgba(255,220,90,.35)'; g.beginPath(); g.arc(top[0], top[1], 13 * d, 0, 7); g.fill();
      g.shadowBlur = 14 * d; g.fillStyle = '#fff6c2'; g.beginPath(); g.arc(top[0], top[1], 6 * d, 0, 7); g.fill();
      g.shadowBlur = 0; g.strokeStyle = '#ffd84d'; g.lineWidth = 2 * d; g.beginPath(); g.arc(top[0], top[1], 10 * d, 0, 7); g.stroke();
      if (this.selText) {
        g.font = `bold ${12 * d}px ui-monospace, Menlo, monospace`; g.textBaseline = 'middle'; g.textAlign = 'left';
        const w = g.measureText(this.selText).width + 14 * d, bx = top[0] + 16 * d, by = top[1] - 30 * d;
        g.fillStyle = 'rgba(8,10,16,.88)'; g.strokeStyle = '#ffd84d'; g.lineWidth = d;
        g.beginPath(); g.roundRect(bx, by, w, 22 * d, 6 * d); g.fill(); g.stroke();
        g.fillStyle = '#fff3b0'; g.fillText(this.selText, bx + 7 * d, by + 11.5 * d);
      }
      g.restore();
    }
    // On-canvas controls hint (always visible)
    g.save(); g.textBaseline = 'middle'; g.textAlign = 'left'; g.font = `${12 * d}px ui-sans-serif, system-ui, sans-serif`;
    const hint = 'Drag: rotate   ·   Right-drag: move   ·   Shift + drag: move up/down   ·   Click: mark a point   ·   Wheel: zoom   ·   Double-click: reset view';
    const hw = g.measureText(hint).width + 20 * d, hy = 10 * d, hx = 240 * d;   // top strip, right of the legend, clear of the axes
    g.fillStyle = 'rgba(8,10,16,.78)'; g.strokeStyle = 'rgba(255,255,255,.16)'; g.lineWidth = d;
    if (hx + hw < L.width - 8 * d) {   // skip the hint in a narrow panel instead of cutting it off
      g.beginPath(); g.roundRect(hx, hy, hw, 22 * d, 7 * d); g.fill(); g.stroke();
      g.fillStyle = '#cfd8ea'; g.fillText(hint, hx + 10 * d, hy + 11.5 * d);
    }
    g.restore();
    if (!this.labels) return;
    g.font = (11 * d) + 'px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle'; g.fillStyle = '#c9d2e3';
    if (o.axis) {
      const FC = '#ffb86b', TC = '#7cc4ff', LC = '#ff8fb8';          // frequency / time / level axis colours
      const mono = `${11 * d}px ui-monospace, Menlo, monospace`, title = `bold ${13 * d}px ui-sans-serif, system-ui, sans-serif`;
      const line = (a, b, c) => { g.strokeStyle = c; g.lineWidth = 2.5 * d; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); };
      // Three white axes with arrowheads, all starting at the origin and reaching slightly past the box.
      const A = { t: [P(-1, 0, 0.5), P(1.1, 0, 0.5)], f: [P(-1, 0, 0.5), P(-1, 0, -0.62)], y: [P(-1, 0, 0.5), P(-1, o.hs * 1.3, 0.5)] };
      g.save(); g.shadowColor = 'rgba(0,0,0,.9)'; g.shadowBlur = 4 * d;
      for (const k of ['t', 'f', 'y']) line(A[k][0], A[k][1], '#ffffff');
      g.restore();
      g.textBaseline = 'middle';
      // X axis: time (left → right, same direction as playback), along the front edge
      g.font = mono; g.fillStyle = TC; g.textAlign = 'center';
      let lt = null;   // skip a label if it would sit on top of the previous one
      for (const t of this.labels.tticks || []) {
        const p = P(-1 + 2 * t.frac, 0, 0.5);
        if (lt && Math.hypot(p[0] - lt[0], p[1] - lt[1]) < 44 * d) continue;
        lt = p; g.fillText(t.text, p[0], p[1] + 16 * d);
        g.fillRect(p[0] - d, p[1], 2 * d, 5 * d);   // tick mark on the axis
      }
      const tm = P(0, 0, 0.5); g.font = title; g.fillText('TIME (m:ss)  →  (playback direction)', tm[0], tm[1] + 42 * d);
      // Z axis: frequency, low at the front (near the viewer) → high at the back, along the left edge
      g.font = mono; g.fillStyle = FC; g.textAlign = 'right';
      let last = null;
      for (const t of this.labels.ticks || []) {
        const p = P(-1, 0, 0.5 - t.v);
        if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 18 * d) continue;
        last = p; g.fillText(t.text, p[0] - 10 * d, p[1]);
        g.fillRect(p[0] - 5 * d, p[1] - d, 5 * d, 2 * d);
      }
      const fb = P(-1, 0, -0.5); g.font = title; g.fillText('FREQUENCY (Hz)  ↑ higher', fb[0] - 8 * d, fb[1] - 18 * d);
      // Y axis: level (height)
      g.font = mono; g.fillStyle = LC; g.textAlign = 'right';
      for (const t of this.labels.dbticks || []) { const p = P(-1, t.u * o.hs, 0.5); g.fillText(t.text, p[0] - 10 * d, p[1]); g.fillStyle = '#fff'; g.fillRect(p[0] - 5 * d, p[1] - d, 5 * d, 2 * d); g.fillStyle = LC; }
      const top = A.y[1]; g.font = title; g.textAlign = 'center'; g.fillText('LEVEL (dB)', top[0], top[1] - 22 * d);
      // origin marker: where time = start, frequency = lowest, level = floor
      const og = P(-1, 0, 0.5);
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(og[0], og[1], 6 * d, 0, 7); g.fill();
      g.strokeStyle = '#0b0d12'; g.lineWidth = 2 * d; g.stroke();
      g.font = title; g.fillStyle = '#ffffff'; g.textAlign = 'right';
      g.fillText('ORIGIN', og[0] - 14 * d, og[1] + 18 * d);
      g.font = mono; g.fillStyle = '#c9d2e3'; g.fillText(this.labels.origin || '', og[0] - 14 * d, og[1] + 34 * d);
      // axis end arrows
      const arrow = (a, b, c) => { const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), s = 14 * d; g.fillStyle = c; g.beginPath(); g.moveTo(b[0], b[1]); g.lineTo(b[0] - s * Math.cos(ang - 0.45), b[1] - s * Math.sin(ang - 0.45)); g.lineTo(b[0] - s * Math.cos(ang + 0.45), b[1] - s * Math.sin(ang + 0.45)); g.closePath(); g.fill(); };
      for (const k of ['t', 'f', 'y']) arrow(A[k][0], A[k][1], '#ffffff');
      // legend (top-left)
      const rows = [['X', 'Time, left → right', TC], ['Z', 'Frequency, low (front) → high', FC], ['Y', 'Level (dB), height', LC]];
      g.fillStyle = 'rgba(8,10,16,.8)'; g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = d;
      g.beginPath(); g.roundRect(10 * d, 10 * d, 218 * d, 66 * d, 8 * d); g.fill(); g.stroke();
      g.textAlign = 'left'; g.font = `${12 * d}px ui-sans-serif, system-ui, sans-serif`;
      rows.forEach((r, i) => {
        const y = (26 + i * 19) * d;
        g.fillStyle = r[2]; g.fillRect(20 * d, y - 6 * d, 12 * d, 12 * d);
        g.fillStyle = '#e8edf7'; g.fillText(`${r[0]}  ${r[1]}`, 40 * d, y);
      });
    }
    if (o.peakLabels) {
      const px = this.playFrac >= 0 && this.playFrac <= 1 ? (this.playFrac - 0.5) * 2 : -1;   // peaks sit at the playhead time
      for (const pk of this.peaks) {
        const p = P(px, pk.u * o.hs, 0.5 - pk.v);
        g.font = (11 * d) + 'px ui-monospace, Menlo, monospace';
        const w = g.measureText(pk.text).width + 12 * d, x = p[0] - w / 2, y = p[1] - 26 * d;
        g.fillStyle = 'rgba(8,10,16,.82)'; g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = d;
        g.beginPath(); g.roundRect(x, y, w, 18 * d, 5 * d); g.fill(); g.stroke();
        g.fillStyle = pk.color; g.textAlign = 'center'; g.fillText(pk.text, p[0], y + 9.5 * d);
        g.strokeStyle = 'rgba(255,255,255,.5)'; g.beginPath(); g.moveTo(p[0], y + 18 * d); g.lineTo(p[0], p[1]); g.stroke();
      }
    }
  }
}
