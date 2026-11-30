// A color guess for one crop, fully in the browser (slice 6d.1). Port of the parked front end's estimateColor and cropLab.
// It reads the ORIGINAL crop pixels: the crop is decoded at its own size and every sample is one real pixel of it (a stride
// grid, never a resize or blend), so nothing processed ever reaches the guess. Nothing leaves the device but the result.
// The result ranks every palette color by how close it is to the part's color, with a fit (0 to 1) for each. The server
// limits that ranking to the colors that exist for the part it names, so it is computed once, before the part is known.

/** The made-up catalog's colors, hexes as in tokens.css (a test keeps them equal). Colors not listed are never guessed, only picked by hand. */
export const PALETTE_HEX = {1: '#FFFFFF', 2: '#E4CD9E', 3: '#F2CD37', 5: '#C91A09', 6: '#237841', 7: '#0055BF', 9: '#9BA19D', 11: '#05131D',
  12: '#C4D4DE', 15: '#AEE9EF', 85: '#6C6E68', 86: '#A0A5A9', 153: '#078BC9', 156: '#36AEBF'};
const TRANS = new Set([12, 15]);

const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

/** sRGB to 8-bit Lab (L 0 to 255, a and b centred on 128), the scale the thresholds below were tuned in. */
export function lab8(r, g, b) {
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (0.412453 * R + 0.357580 * G + 0.180423 * B) / 0.950456, Y = 0.212671 * R + 0.715160 * G + 0.072169 * B, Z = (0.019334 * R + 0.119193 * G + 0.950227 * B) / 1.088754;
  const L = Y > 0.008856 ? 116 * Math.cbrt(Y) - 16 : 903.3 * Y;
  return [Math.round(L * 255 / 100), Math.round(500 * (f(X) - f(Y)) + 128), Math.round(200 * (f(Y) - f(Z)) + 128)];
}
const hexLab = hex => lab8(parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16));
export const PALETTE = Object.entries(PALETTE_HEX).map(([id, hex]) => ({id: Number(id), lab: hexLab(hex), trans: TRANS.has(Number(id))}));

const median = a => { const s = Float64Array.from(a).sort(); return s.length ? s[s.length >> 1] : 0; };
const pct = (a, p) => { const s = Float64Array.from(a).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(p / 100 * (s.length - 1)))] : 0; };

/** Samples per side of the analysis grid. */
export const GRID = 240;
/** How far (in Lab units) a color's look can be from the part's before the fit is 1/e. */
export const FIT_SCALE = 40;
/** Names this method for the server: the palette, the exp(-d/FIT_SCALE) fit and the printed rule are all part of it. Change any of them and this name changes. */
export const ALGO = 'gbl-lab-v1';
export const MAX_RANKED = 12;

/**
 * The part's own pixels as 8-bit Lab, from RGBA data of the untouched crop (w by h). Background = the median of the border ring;
 * part = the biggest blob, through the middle, of pixels far from it, after eroding twice (drops edges, shadows and blur).
 * Falls back to the middle of the crop when no blob is big enough.
 */
export function cropLab(rgba, w, h) {
  const step = Math.max(1, Math.ceil(Math.max(w, h) / GRID));
  const gw = Math.max(1, Math.ceil(w / step)), gh = Math.max(1, Math.ceil(h / step)), N = gw * gh, lab = new Array(N);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = 4 * (Math.min(h - 1, y * step) * w + Math.min(w - 1, x * step));
    lab[y * gw + x] = lab8(rgba[i], rgba[i + 1], rgba[i + 2]);
  }
  const bw = Math.max(1, Math.round(0.08 * Math.min(gw, gh))), ring = [];
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) if (x < bw || y < bw || x >= gw - bw || y >= gh - bw) ring.push(lab[y * gw + x]);
  const bg = [0, 1, 2].map(i => median(ring.map(v => v[i])));
  let fg = new Uint8Array(N);
  for (let y = bw; y < gh - bw; y++) for (let x = bw; x < gw - bw; x++) {
    const v = lab[y * gw + x], d0 = (v[0] - bg[0]) * 0.5, d1 = (v[1] - bg[1]) * 2, d2 = (v[2] - bg[2]) * 2;
    if (Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2) > 20) fg[y * gw + x] = 1;
  }
  for (let it = 0; it < 2; it++) {
    const e = new Uint8Array(N);
    for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) { const p = y * gw + x; e[p] = fg[p] && fg[p - 1] && fg[p + 1] && fg[p - gw] && fg[p + gw] ? 1 : 0; }
    fg = e;
  }
  const seen = new Int32Array(N), cx0 = gw * 0.25, cx1 = gw * 0.75, cy0 = gh * 0.25, cy1 = gh * 0.75; let best = null, blobs = 0;
  for (let s0 = 0; s0 < N; s0++) {
    if (!fg[s0] || seen[s0]) continue;
    blobs++; const stack = [s0], pts = []; let central = 0; seen[s0] = blobs;
    while (stack.length) {
      const p = stack.pop(), x = p % gw, y = (p / gw) | 0; pts.push(p);
      if (x >= cx0 && x <= cx1 && y >= cy0 && y <= cy1) central++;
      for (const q of [p - 1, p + 1, p - gw, p + gw]) if (q >= 0 && q < N && fg[q] && !seen[q] && Math.abs((q % gw) - x) <= 1) { seen[q] = blobs; stack.push(q); }
    }
    if (central && (!best || pts.length > best.length)) best = pts;
  }
  const sel = best ? best.map(p => lab[p]) : [];
  if (sel.length >= Math.max(30, 0.01 * N)) return sel;
  const out = [];
  for (let y = gh >> 2; y < gh - (gh >> 2); y++) for (let x = gw >> 2; x < gw - (gw >> 2); x++) out.push(lab[y * gw + x]);
  return out.length ? out : lab;
}

/**
 * Every palette color, best first, each with a fit (1 = same look, near 0 = far off). printed: a printed part (its number has pb, pr
 * or pat) shows ink on a base color, so it is judged by its lightest areas and never as a vivid color.
 */
export function rankColors(lab, {printed = false, pal = PALETTE} = {}) {
  const med = [0, 1, 2].map(i => median(lab.map(v => v[i]))), Ls = lab.map(v => v[0]);
  const chroma = printed ? 0 : Math.hypot(med[1] - 128, med[2] - 128);
  const L = pct(Ls, printed ? 90 : 70);
  const dl = c => Math.hypot(c.lab[0] - L, c.lab[1] - med[1], c.lab[2] - med[2]);
  const byId = id => pal.find(c => c.id === id);
  let ranked;
  if (chroma < 15) {
    let order = L < 60 ? [11, 85] : L < 120 ? [85, 11, 86] : L < 236 ? [86, 1, 85] : [1, 86];
    if (!printed && L > 150 && med[2] < 127.5) order = [12, ...order];
    ranked = order.map(byId).filter(Boolean);
    ranked = ranked.concat(pal.filter(c => !ranked.includes(c)).sort((a, b) => dl(a) - dl(b)));
  } else {
    const h0 = Math.atan2(med[2] - 128, med[1] - 128) * 180 / Math.PI;
    const dist = c => {
      const a = c.lab[1] - 128, b = c.lab[2] - 128, dh = Math.abs(((Math.atan2(b, a) * 180 / Math.PI - h0 + 180) % 360 + 360) % 360 - 180);
      return 1.2 * dh + 0.1 * Math.abs(c.lab[0] - med[0] * 1.1) + 0.15 * Math.abs(Math.hypot(a, b) - chroma);
    };
    ranked = pal.filter(c => !c.trans && Math.hypot(c.lab[1] - 128, c.lab[2] - 128) > 8).sort((a, b) => dist(a) - dist(b));
    ranked = ranked.concat(pal.filter(c => !ranked.includes(c)).sort((a, b) => dl(a) - dl(b)));
  }
  return ranked.map(c => ({color_id: c.id, fit: Math.round(Math.exp(-dl(c) / FIT_SCALE) * 100) / 100}));
}

/** The guess the server stores on the card: both rankings (the part is not known yet), best MAX_RANKED each. */
export function guessFrom(rgba, w, h) {
  const lab = cropLab(rgba, w, h);
  if (!lab.length) return null;
  return {algo: ALGO, ranked: rankColors(lab).slice(0, MAX_RANKED), printed: rankColors(lab, {printed: true}).slice(0, MAX_RANKED)};
}

/** A crop file (still in memory) to its guess, or null when this browser can't read the pixels. Never throws. */
export async function guessFromBlob(blob) {
  try {
    const bmp = await createImageBitmap(blob);
    const cv = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(bmp.width, bmp.height) : Object.assign(document.createElement('canvas'), {width: bmp.width, height: bmp.height});
    const g = cv.getContext('2d', {willReadFrequently: true});
    g.drawImage(bmp, 0, 0);
    const {data} = g.getImageData(0, 0, bmp.width, bmp.height);
    const w = bmp.width, h = bmp.height; bmp.close?.();
    return guessFrom(data, w, h);
  } catch { return null; }
}
