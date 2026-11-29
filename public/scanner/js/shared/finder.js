// Part finding and photo checks on plain pixel data ({data, width, height}), so the same code runs in the finder worker and
// in unit tests, never on the page's main thread. Boxes are in the pixels of the image they were found in.
// The box finder is Chris's lego-part-boxes.js (Nov 29), ported: tuned on his real mat photo, where it finds all 4 parts.
//   1. Background: a quadratic surface in x and y per color channel, fitted to every 4th pixel, then refitted 4 times
//      without the samples far from it (the parts), so what survives is the mat, even when the light is uneven.
//   2. Mask: a pixel is "part" when its RGB distance from the background there is over `sensitivity`.
//   3. Group: 4-connected flood fill; each blob's bounding rectangle is a box. Specks and blobs touching the photo edge
//      (a part cut off by the frame, or the table past the mat) are dropped. Clear parts are found by their edges and studs.
//   4. Flag: a blob far bigger than the median blob is `touching` (probably two parts pushed together).

export const FINDER = Object.freeze({longSide: 500, sensitivity: 30, minAreaFraction: 0.0004, minAreaPixels: 30, ignoreEdge: true, touchingFactor: 3.2});

const feats = (u, v) => [1, u, v, u * u, u * v, v * v];
const dot = (c, f) => { let s = 0; for (let k = 0; k < 6; k++) s += c[k] * f[k]; return s; };

/** Coefficients per channel of f(u, v) = a + b·u + c·v + d·u² + e·u·v + f·v², with u = x/w − 0.5 and v = y/h − 0.5. */
export function fitBackground(data, w, h) {
  const step = 4; const samples = [];
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) samples.push([x / w - 0.5, y / h - 0.5, (y * w + x) * 4]);
  let coef = [[], [], []]; let keep = samples;
  for (let pass = 0; pass < 4; pass++) {
    for (let ch = 0; ch < 3; ch++) {
      const A = Array.from({length: 6}, () => new Float64Array(7));
      for (const [u, v, j] of keep) {
        const f = feats(u, v); const val = data[j + ch];
        for (let r = 0; r < 6; r++) { for (let c = 0; c < 6; c++) A[r][c] += f[r] * f[c]; A[r][6] += f[r] * val; }
      }
      for (let c = 0; c < 6; c++) {
        let p = c; for (let r = c + 1; r < 6; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
        [A[c], A[p]] = [A[p], A[c]];
        const pv = A[c][c] || 1e-9;
        for (let r = 0; r < 6; r++) if (r !== c) { const k = A[r][c] / pv; for (let q = c; q < 7; q++) A[r][q] -= k * A[c][q]; }
      }
      coef[ch] = A.map((row, r) => row[6] / (row[r] || 1e-9));
    }
    // Keep samples within 3x the median residual (at least 12), judged again from all samples on every pass.
    const res = samples.map(([u, v, j]) => { const f = feats(u, v); return Math.hypot(data[j] - dot(coef[0], f), data[j + 1] - dot(coef[1], f), data[j + 2] - dot(coef[2], f)); });
    const sorted = res.slice().sort((a, b) => a - b);
    const cut = Math.max(12, sorted[Math.floor(sorted.length * 0.5)] * 3);
    keep = samples.filter((_, i) => res[i] <= cut);
  }
  return coef;
}

/** {parts: [{x, y, w, h, area, touching}] top to bottom, background: [r, g, b] at the centre, ignoredAtEdge, medianArea}. */
export function detectParts(img, options = {}) {
  const o = {...FINDER, ...options}; const {data, width: w, height: h} = img;
  const coef = fitBackground(data, w, h);
  const thr2 = o.sensitivity * o.sensitivity; const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = y / h - 0.5;
    for (let x = 0; x < w; x++) {
      const f = feats(x / w - 0.5, v); const i = y * w + x; const j = i * 4;
      const dr = data[j] - dot(coef[0], f), dg = data[j + 1] - dot(coef[1], f), db = data[j + 2] - dot(coef[2], f);
      mask[i] = dr * dr + dg * dg + db * db > thr2 ? 1 : 0;
    }
  }
  const labels = new Int32Array(w * h); const blobs = []; const stack = [];
  const minArea = Math.max(o.minAreaPixels, Math.round(w * h * o.minAreaFraction));
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || labels[s]) continue;
    const id = blobs.length + 1; let minx = w, miny = h, maxx = 0, maxy = 0, area = 0;
    stack.push(s); labels[s] = id;
    while (stack.length) {
      const p = stack.pop(); area++;
      const x = p % w, y = (p / w) | 0;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = id; stack.push(p - 1); }
      if (x < w - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = id; stack.push(p + 1); }
      if (y > 0 && mask[p - w] && !labels[p - w]) { labels[p - w] = id; stack.push(p - w); }
      if (y < h - 1 && mask[p + w] && !labels[p + w]) { labels[p + w] = id; stack.push(p + w); }
    }
    blobs.push({x: minx, y: miny, w: maxx - minx + 1, h: maxy - miny + 1, area});
  }
  const big = blobs.filter(b => b.area >= minArea);
  const touchesEdge = b => b.x === 0 || b.y === 0 || b.x + b.w >= w || b.y + b.h >= h;
  const kept = mergeOverlaps(o.ignoreEdge ? big.filter(b => !touchesEdge(b)) : big).sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const areas = kept.map(b => b.area).sort((a, b) => a - b); const median = areas[areas.length >> 1] || 1;
  const parts = kept.map(b => ({...b, touching: b.area > median * o.touchingFactor}));
  const centre = feats(0, 0);
  return {parts, background: coef.map(c => Math.round(dot(c, centre))), ignoredAtEdge: big.length - kept.length, medianArea: median};
}

/** The boxes for the photo check, in reading order: {x, y, w, h, area, touching}. */
export const findBoxes = (img, options) => readingOrder(detectParts(img, options).parts);

/** Rows top to bottom (a box joins a row it overlaps by at least half the shorter height), then left to right in each row. */
export function readingOrder(boxes) {
  const rows = [];
  for (const b of [...boxes].sort((a, c) => a.y - c.y)) {
    const row = rows.find(r => Math.min(r.bottom, b.y + b.h) - Math.max(r.top, b.y) >= 0.5 * Math.min(b.h, r.bottom - r.top));
    if (row) { row.boxes.push(b); row.bottom = Math.max(row.bottom, b.y + b.h); } else rows.push({top: b.y, bottom: b.y + b.h, boxes: [b]});
  }
  return rows.flatMap(r => r.boxes.sort((a, c) => a.x - c.x));
}

/** Numbers (1-based) of boxes the finder flagged `touching`: likely two parts. Chris, Nov 24 10:12 AM: no split, retake. */
export const twoPartsHint = boxes => boxes.map((b, i) => (b.touching ? i + 1 : 0)).filter(Boolean);

/** Adds `pad` of the box size on every side, kept inside the image. */
export function padBox(b, pad, w, h) {
  const dx = Math.round(b.w * pad), dy = Math.round(b.h * pad);
  const x = Math.max(0, b.x - dx), y = Math.max(0, b.y - dy);
  return {x, y, w: Math.min(w, b.x + b.w + dx) - x, h: Math.min(h, b.y + b.h + dy) - y};
}

/** A nearly flat crop is "empty": it is shown as "Not a part?" and never sent for naming. */
export function isEmptyCrop(img, minStd = 8) {
  const {data} = img; let n = 0, sum = 0, sq = 0;
  for (let i = 0; i < data.length; i += 16) { const l = luma(data, i); n++; sum += l; sq += l * l; }
  const mean = sum / n; return Math.sqrt(Math.max(0, sq / n - mean * mean)) < minStd;
}

/** Dark (mean brightness) and blurry (variance of a Laplacian) on a ~320 px copy. Thresholds get tuned on a real phone. */
export function quality(img, {darkBelow = 45, blurBelow = 12} = {}) {
  const {data, width: w, height: h} = img; const L = new Float32Array(w * h); let sum = 0;
  for (let i = 0; i < w * h; i++) { L[i] = luma(data, i * 4); sum += L[i]; }
  let n = 0, s1 = 0, s2 = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; const lap = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w]; n++; s1 += lap; s2 += lap * lap;
  }
  const mean = sum / (w * h); const lapVar = n ? s2 / n - (s1 / n) ** 2 : 0;
  return {dark: mean < darkBelow, blurry: lapVar < blurBelow, mean, lapVar};
}

/** JPEG quality steps for a crop: the first encoding at or under the limit wins; smaller sizes come after the quality steps. */
export const CROP = {longSide: 1024, pad: 0.08, maxBytes: 300 * 1024, qualities: [0.95, 0.92, 0.9, 0.87, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55], shrink: 0.75};

const luma = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
const terms = (u, v) => [1, u, v, u * u, u * v, v * v];
const bgAt = (coef, u, v) => { const t = terms(u, v); return coef.map(c => c.reduce((s, k, j) => s + k * t[j], 0)); };

/**
 * The mat under every pixel. First a quadratic surface per channel, fitted 3 times, each time without samples far from it.
 * Then a coarse grid of local corrections (median of the mat pixels in each cell; cells mostly covered by a part borrow
 * from their neighbours) for vignetting the quadratic can't follow, blended smoothly between cell centres.
 */
function background(ch, w, h) {
  const step = Math.max(1, Math.round(Math.max(w, h) / 160)); const pts = [];
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) { const i = y * w + x; pts.push([x / w, y / h, ch[0][i], ch[1][i], ch[2][i]]); }
  let keep = pts; let coef = []; let cut = Infinity;
  for (let round = 0; round < 3; round++) {
    coef = [2, 3, 4].map(c => leastSquares(keep, c));
    const res = pts.map(p => { const b = bgAt(coef, p[0], p[1]); return Math.abs(p[2] - b[0]) + Math.abs(p[3] - b[1]) + Math.abs(p[4] - b[2]); });
    cut = Math.max(24, 2.5 * median(res));
    const next = pts.filter((_, i) => res[i] <= cut);
    if (next.length < 12) break;
    keep = next;
  }
  const gx = 16, gy = Math.max(1, Math.round(16 * h / w)); const cw = w / gx, chh = h / gy;
  const cells = Array.from({length: gx * gy}, () => [[], [], [], 0]);
  for (const p of pts) {
    const cell = cells[Math.min(gy - 1, Math.floor(p[1] * gy)) * gx + Math.min(gx - 1, Math.floor(p[0] * gx))]; cell[3]++;
    const b = bgAt(coef, p[0], p[1]); const r = [p[2] - b[0], p[3] - b[1], p[4] - b[2]];
    if (Math.abs(r[0]) + Math.abs(r[1]) + Math.abs(r[2]) <= cut) for (let c = 0; c < 3; c++) cell[c].push(r[c]);
  }
  let fix = cells.map(c => (c[0].length >= 0.4 * c[3] && c[0].length > 0 ? [0, 1, 2].map(k => median(c[k])) : null));
  for (let pass = 0; pass < gx + gy && fix.some(f => !f); pass++) {
    fix = fix.map((f, i) => {
      if (f) return f;
      const x = i % gx, y = (i / gx) | 0;
      const nb = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].filter(([a, b]) => a >= 0 && b >= 0 && a < gx && b < gy).map(([a, b]) => fix[b * gx + a]).filter(Boolean);
      return nb.length ? [0, 1, 2].map(k => nb.reduce((s, n) => s + n[k], 0) / nb.length) : null;
    });
  }
  fix = fix.map(f => f ?? [0, 0, 0]);
  const out = [0, 1, 2].map(() => new Float32Array(w * h));
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(gy - 1, (y + 0.5) / chh - 0.5)); const y0 = Math.floor(fy), y1 = Math.min(gy - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, Math.min(gx - 1, (x + 0.5) / cw - 0.5)); const x0 = Math.floor(fx), x1 = Math.min(gx - 1, x0 + 1), tx = fx - x0;
      const u = x / w, v = y / h; const i = y * w + x;
      for (let c = 0; c < 3; c++) {
        const k = coef[c];
        const top = fix[y0 * gx + x0][c] * (1 - tx) + fix[y0 * gx + x1][c] * tx;
        const bot = fix[y1 * gx + x0][c] * (1 - tx) + fix[y1 * gx + x1][c] * tx;
        out[c][i] = k[0] + k[1] * u + k[2] * v + k[3] * u * u + k[4] * u * v + k[5] * v * v + top * (1 - ty) + bot * ty;
      }
    }
  }
  return out;
}

function leastSquares(pts, ch) {
  const A = Array.from({length: 6}, () => new Float64Array(7));
  for (const p of pts) {
    const t = terms(p[0], p[1]);
    for (let r = 0; r < 6; r++) { for (let c = 0; c < 6; c++) A[r][c] += t[r] * t[c]; A[r][6] += t[r] * p[ch]; }
  }
  for (let r = 0; r < 6; r++) A[r][r] += 1e-6;
  for (let c = 0; c < 6; c++) {
    let best = c; for (let r = c + 1; r < 6; r++) if (Math.abs(A[r][c]) > Math.abs(A[best][c])) best = r;
    [A[c], A[best]] = [A[best], A[c]];
    for (let r = 0; r < 6; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 7; k++) A[r][k] -= f * A[c][k]; }
  }
  return A.map((row, r) => row[6] / row[r]);
}

function blur3(L, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; s += L[yy * w + xx]; n++;
    }
    out[y * w + x] = s / n;
  }
  return out;
}
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/**
 * Our one addition to Chris's method: blobs whose boxes overlap are one part. A clear part's glints inside its own frame
 * come out as separate small blobs on some decodes of his sample photo (8 boxes instead of 4 in Chromium).
 */
function mergeOverlaps(list) {
  const out = list.map(b => ({...b}));
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++) for (let j = i + 1; j < out.length && !changed; j++) {
      if (!overlaps(out[i], out[j])) continue;
      const a = out[i], b = out[j]; const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      out[i] = {x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y, area: a.area + b.area}; out.splice(j, 1); changed = true;
    }
  }
  return out;
}
