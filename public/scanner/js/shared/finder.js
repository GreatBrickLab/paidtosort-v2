// Part finding and photo checks on plain pixel data ({data, width, height}), so the same code runs in the finder worker and
// in unit tests, never on the page's main thread. Boxes are in the pixels of the image they were found in.
// Background = a smooth surface fitted to the mat (real mats are lit unevenly), refitted without the pixels that don't fit.
// A pixel is "part" when its color is far from that surface, or when it sits on a sharp edge that is a little off the mat
// (clear parts show up mostly as edges and glints).

/** 1 = part pixel. Exported for tests and tuning. */
export function partMask(img, {threshold = 48, edge = 60, edgeMin = 18} = {}) {
  const {data, width: w, height: h} = img;
  const ch = [0, 1, 2].map(c => blur3(Float32Array.from({length: w * h}, (_, i) => data[i * 4 + c]), w, h));
  const bg = background(ch, w, h);
  // A pixel must differ on its own and with its neighbours averaged in, so mat grain and lone specks drop out.
  const diff = new Float32Array(w * h); const soft = new Float32Array(w * h); const S = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    diff[i] = Math.abs(data[i * 4] - bg[0][i]) + Math.abs(data[i * 4 + 1] - bg[1][i]) + Math.abs(data[i * 4 + 2] - bg[2][i]);
    soft[i] = Math.abs(ch[0][i] - bg[0][i]) + Math.abs(ch[1][i] - bg[1][i]) + Math.abs(ch[2][i] - bg[2][i]);
    S[i] = 0.299 * ch[0][i] + 0.587 * ch[1][i] + 0.114 * ch[2][i];
  }
  const mask = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (diff[i] > threshold && soft[i] > threshold / 2) { mask[i] = 1; continue; }
    if (diff[i] <= edgeMin || x === 0 || y === 0 || x === w - 1 || y === h - 1) continue;
    const gx = S[i - w + 1] + 2 * S[i + 1] + S[i + w + 1] - S[i - w - 1] - 2 * S[i - 1] - S[i + w - 1];
    const gy = S[i + w - 1] + 2 * S[i + w] + S[i + w + 1] - S[i - w - 1] - 2 * S[i - w] - S[i - w + 1];
    if (Math.hypot(gx, gy) > edge) mask[i] = 1;
  }
  return mask;
}

/**
 * Boxes around groups of part pixels. Pixels within `join` (a share of the long side) count as one part, so a clear part's
 * edges become one box; the box itself is drawn around the real part pixels only. Groups touching two photo edges are the
 * table or the mat's edge, not a part.
 */
export function findBoxes(img, {minAreaFrac = 0.002, join = 0.008, ...maskOpts} = {}) {
  const {width: w, height: h} = img;
  const mask = partMask(img, maskOpts);
  const near = dilate(mask, w, h, Math.round(join * Math.max(w, h)));
  const seen = new Uint8Array(w * h); const boxes = []; const stack = [];
  for (let start = 0; start < w * h; start++) {
    if (!near[start] || seen[start]) continue;
    let x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0;
    stack.push(start); seen[start] = 1;
    while (stack.length) {
      const i = stack.pop(); const x = i % w, y = (i / w) | 0;
      if (mask[i]) { area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x > 0) visit(i - 1); if (x < w - 1) visit(i + 1); if (y > 0) visit(i - w); if (y < h - 1) visit(i + w);
    }
    if (area < minAreaFrac * w * h) continue;
    const edges = (x0 === 0) + (y0 === 0) + (x1 === w - 1) + (y1 === h - 1);
    if (edges < 2) boxes.push({x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1});
  }
  function visit(j) { if (near[j] && !seen[j]) { seen[j] = 1; stack.push(j); } }
  return readingOrder(mergeOverlaps(boxes));
}

/** Rows top to bottom (a box joins a row it overlaps by at least half the shorter height), then left to right in each row. */
export function readingOrder(boxes) {
  const rows = [];
  for (const b of [...boxes].sort((a, c) => a.y - c.y)) {
    const row = rows.find(r => Math.min(r.bottom, b.y + b.h) - Math.max(r.top, b.y) >= 0.5 * Math.min(b.h, r.bottom - r.top));
    if (row) { row.boxes.push(b); row.bottom = Math.max(row.bottom, b.y + b.h); } else rows.push({top: b.y, bottom: b.y + b.h, boxes: [b]});
  }
  return rows.flatMap(r => r.boxes.sort((a, c) => a.x - c.x));
}

/** Numbers (1-based) of boxes far bigger than the others: likely two parts touching. Chris, Nov 24 10:12 AM: no split, retake. */
export function twoPartsHint(boxes) {
  if (boxes.length < 2) return [];
  const areas = boxes.map(b => b.w * b.h); const mid = median(areas);
  return areas.map((a, i) => (a > 2.5 * mid ? i + 1 : 0)).filter(Boolean);
}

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
export const CROP = {longSide: 1024, pad: 0.08, maxBytes: 300 * 1024, qualities: [0.85, 0.75, 0.65, 0.55], shrink: 0.75};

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

function dilate(mask, w, h, r) {
  if (r < 1) return mask;
  const a = new Uint8Array(w * h), b = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -Infinity;
    for (let x = 0; x < w; x++) if (mask[y * w + x]) last = x; else if (x - last <= r) a[y * w + x] = 1;
    last = Infinity;
    for (let x = w - 1; x >= 0; x--) { if (mask[y * w + x]) { last = x; a[y * w + x] = 1; } else if (last - x <= r) a[y * w + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let last = -Infinity;
    for (let y = 0; y < h; y++) if (a[y * w + x]) last = y; else if (y - last <= r) b[y * w + x] = 1;
    last = Infinity;
    for (let y = h - 1; y >= 0; y--) { if (a[y * w + x]) { last = y; b[y * w + x] = 1; } else if (last - y <= r) b[y * w + x] = 1; }
  }
  return b;
}
const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] ?? 0; };
const overlaps = (a, b) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
function mergeOverlaps(list) {
  const out = [...list];
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++) for (let j = i + 1; j < out.length && !changed; j++) {
      if (!overlaps(out[i], out[j])) continue;
      const a = out[i], b = out[j]; const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      out[i] = {x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y}; out.splice(j, 1); changed = true;
    }
  }
  return out;
}
