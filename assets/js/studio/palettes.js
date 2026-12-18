/* palettes.js — shared colour maps (2D spectrogram, 3D surface, spectrum curve) and swatch previews. */

export const PALETTES = {
  ice:     { label: 'Ice',     stops: [[0,5,25],[10,40,100],[30,110,190],[80,190,230],[190,240,255],[255,255,255]] },
  classic: { label: 'Classic', stops: [[5,5,30],[40,20,120],[110,40,190],[200,60,200],[255,120,200],[255,230,245]] },
  fire:    { label: 'Fire',    stops: [[10,0,0],[90,5,5],[200,40,10],[250,120,20],[255,210,60],[255,250,200]] },
  toxic:   { label: 'Toxic',   stops: [[0,8,0],[10,60,20],[30,140,30],[120,220,40],[220,255,80],[250,255,200]] },
  neon:    { label: 'Neon',    stops: [[5,0,25],[60,0,140],[200,0,255],[0,200,255],[0,255,160],[255,255,255]] },
  pulse:   { label: 'Pulse',   stops: [[0,10,25],[0,70,110],[0,170,160],[120,230,120],[255,230,90],[255,120,120]] },
  magma:   { label: 'Magma',   stops: [[0,0,4],[28,16,68],[79,18,123],[129,37,129],[181,54,122],[229,80,100],[251,135,97],[254,194,135],[252,253,191]] },
  inferno: { label: 'Inferno', stops: [[0,0,4],[31,12,72],[85,15,109],[136,34,106],[186,54,85],[227,89,51],[249,140,10],[249,201,50],[252,255,164]] },
  viridis: { label: 'Viridis', stops: [[68,1,84],[72,40,120],[62,74,137],[49,104,142],[38,130,142],[31,158,137],[53,183,121],[109,205,89],[180,222,44],[253,231,37]] },
  gray:    { label: 'Gray',    stops: [[0,0,0],[255,255,255]] },
};

/** 256-entry RGB lookup table. */
export function buildLut(name, invert) {
  const stops = PALETTES[name].stops, lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const u = invert ? 255 - i : i;
    const p = (u / 255) * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(p)), f = p - k;
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = stops[k][c] + (stops[k + 1][c] - stops[k][c]) * f;
  }
  return lut;
}

export function cssGradient(name, invert) {
  const st = PALETTES[name].stops, n = st.length;
  const parts = st.map((c, i) => `rgb(${c[0]},${c[1]},${c[2]}) ${Math.round((i / (n - 1)) * 100)}%`);
  return `linear-gradient(${invert ? '270deg' : '90deg'}, ${parts.join(', ')})`;
}

export const rgbAt = (lut, u) => { const i = Math.max(0, Math.min(255, Math.round(u * 255))) * 3; return `rgb(${lut[i]},${lut[i + 1]},${lut[i + 2]})`; };
