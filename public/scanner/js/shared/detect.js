// Edge-first part detection on plain pixel data ({data, width, height}), run in the finder worker and in unit tests.
// Ported from the Nov 28 review's lego-part-boxes-robust-v2.js (handoff samples/claude-review-20261128), on top of Chris's
// background fit. Pixel settings assume a FINDER.longSide (500 px) copy.
//   1. Background: a quadratic surface per color channel, refitted without the parts (fitBackground).
//   2. Evidence per pixel: color distance from the mat; "shadow" when the pixel is just the mat made darker (same tint);
//      Sobel gradient, called crisp above max(edgeMin, edgeFactor x the median gradient, i.e. the mat's grain).
//   3. Mask: (far from the mat and not shadow) or crisp. 8-connected fragments.
//   4. groupFragments: fragments within `gap` px join, but a group never holds two solid fragments, so two ordinary parts
//      are never glued together; a solid part only takes in scraps up to `absorb` of its box area.
//   5. A group whose outline is mostly soft (soft shadow, glare) is dropped, and so is one that is only the mat made brighter
//      or darker (a washed-out patch, vignette, grain) unless its outline is far crisper than the grain (partLike). One
//      within 1 px of the photo edge goes to `clipped` (a part cut off by the frame, or the table past the mat), never to
//      `parts`; it passes the same filters, so mat texture along an edge is never counted as a cut-off part.

export const DETECT = Object.freeze({sensitivity: 30, edgeFactor: 4, edgeMin: 40, shadowMin: 0.5, shadowTint: 12, gap: 8, solidDiff: 60,
  solidFraction: 0.5, absorb: 0.25, minArea: 80, minEdgeSupport: 0.25, toneTint: 14,
  minColorful: 0.15, rimContrast: 2});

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

function evidence(img, coef, o) {
  const {data, width: w, height: h} = img; const n = w * h;
  const diff = new Float32Array(n), grad = new Float32Array(n), shadow = new Uint8Array(n), tone = new Uint8Array(n), lum = new Float32Array(n); const bg = [0, 0, 0];
  for (let y = 0, i = 0; y < h; y++) {
    const v = y / h - 0.5;
    for (let x = 0; x < w; x++, i++) {
      const u = x / w - 0.5, j = i * 4, r = data[j], g = data[j + 1], b = data[j + 2];
      for (let c = 0; c < 3; c++) { const k = coef[c]; bg[c] = k[0] + u * (k[1] + k[3] * u + k[4] * v) + v * (k[2] + k[5] * v); }
      const dr = r - bg[0], dg = g - bg[1], db = b - bg[2];
      diff[i] = Math.sqrt(dr * dr + dg * dg + db * db);
      // The best brightness-only explanation, pixel = s x background: a shadow is the mat, darker, same tint.
      const s = (r * bg[0] + g * bg[1] + b * bg[2]) / (bg[0] * bg[0] + bg[1] * bg[1] + bg[2] * bg[2] || 1);
      const er = r - s * bg[0], eg = g - s * bg[1], eb = b - s * bg[2];
      const tint = er * er + eg * eg + eb * eb;
      shadow[i] = s > o.shadowMin && s < 1 && tint < o.shadowTint * o.shadowTint ? 1 : 0;
      tone[i] = s > o.shadowMin && tint < o.toneTint * o.toneTint ? 1 : 0;
      lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }
  for (let y = 1; y < h - 1; y++) for (let i = y * w + 1, e = i + w - 2; i < e; i++) {
    const a = lum[i - w - 1], b = lum[i - w], c = lum[i - w + 1], d = lum[i - 1], f = lum[i + 1], g = lum[i + w - 1], k = lum[i + w], l = lum[i + w + 1];
    const gx = c + 2 * f + l - a - 2 * d - g, gy = g + 2 * k + l - a - 2 * b - c;
    grad[i] = Math.sqrt(gx * gx + gy * gy);
  }
  const sample = []; for (let i = 0; i < n; i += 17) sample.push(grad[i]);
  sample.sort((a, b) => a - b);
  return {diff, grad, shadow, tone, edgeThr: Math.max(o.edgeMin, o.edgeFactor * (sample[sample.length >> 1] ?? 0))};
}

/** 8-connected components of a mask: {labels, blobs: [{id, pixels}]}. */
export function components(mask, w, h) {
  const labels = new Int32Array(w * h); const blobs = [];
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || labels[s]) continue;
    const id = blobs.length + 1; const pixels = [s]; labels[s] = id;
    for (let q = 0; q < pixels.length; q++) {
      const p = pixels[q], x = p % w, y = (p / w) | 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
        const t = yy * w + xx; if (mask[t] && !labels[t]) { labels[t] = id; pixels.push(t); }
      }
    }
    blobs.push({id, pixels});
  }
  return {labels, blobs};
}

/** Fragment pairs whose fronts meet within `gap` px, closest first. Specks (under 6 px) can't form bridges. */
function nearbyPairs(cc, w, h, gap) {
  const own = cc.labels.slice(), dist = new Uint8Array(w * h), pairs = new Map(), q = [];
  for (const b of cc.blobs) for (const p of b.pixels) if (b.pixels.length >= 6) q.push(p); else own[p] = 0;
  for (let k = 0; k < q.length; k++) {
    const p = q[k], x = p % w;
    for (const t of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
      if (t < 0 || t >= w * h) continue;
      if (!own[t]) { if (dist[p] < Math.ceil(gap / 2)) { own[t] = own[p]; dist[t] = dist[p] + 1; q.push(t); } }
      else if (own[t] !== own[p]) {
        const a = Math.min(own[p], own[t]), b = Math.max(own[p], own[t]), key = a * 1e6 + b, d = dist[p] + dist[t];
        if (d <= gap && !(pairs.get(key) <= d)) pairs.set(key, d);
      }
    }
  }
  return [...pairs].sort((a, b) => a[1] - b[1]).map(([k]) => [Math.floor(k / 1e6), k % 1e6]);
}

/** Joins close fragments into groups [{pixels, solid}]: weak with weak first, then weak scraps onto a solid part; never two solids. */
export function groupFragments(cc, ev, w, h, o) {
  const parent = [0], solid = [0], box = [null];
  for (const b of cc.blobs) {
    let strong = 0; for (const p of b.pixels) if (ev.diff[p] > o.solidDiff) strong++;
    parent[b.id] = b.id; solid[b.id] = b.pixels.length >= o.minArea && strong / b.pixels.length > o.solidFraction ? 1 : 0;
    box[b.id] = bounds(b.pixels, w);
  }
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const area = i => box[i].w * box[i].h;
  const union = (a, b) => {
    const p = box[a], q = box[b], x = Math.min(p.x, q.x), y = Math.min(p.y, q.y);
    return {x, y, w: Math.max(p.x + p.w, q.x + q.w) - x, h: Math.max(p.y + p.h, q.y + q.h) - y};
  };
  const pairs = nearbyPairs(cc, w, h, o.gap);
  for (const withSolid of [0, 1]) for (const [a, b] of pairs) {
    let x = find(a), y = find(b);
    if (x === y || solid[x] + solid[y] !== withSolid) continue;
    if (solid[y]) [x, y] = [y, x];
    if (withSolid && area(y) > o.absorb * area(x)) continue;
    box[x] = union(x, y); parent[y] = x; solid[x] += solid[y];
  }
  const groups = new Map();
  for (const b of cc.blobs) {
    const r = find(b.id);
    if (!groups.has(r)) groups.set(r, {pixels: [], solid: Boolean(solid[r])});
    const g = groups.get(r); for (const p of b.pixels) g.pixels.push(p);
  }
  return [...groups.values()];
}

/** Bounding box {x, y, w, h} of pixel indexes in an image `w` wide. */
export function bounds(pixels, w) {
  let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0;
  for (const p of pixels) { const x = p % w, y = (p / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return {x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1};
}

/** Share of a group's outline pixels that sit on a crisp edge (soft shadows and glare score low). */
function edgeSupport(pixels, ev, w) {
  const set = new Set(pixels); let outline = 0, crisp = 0;
  for (const p of pixels) {
    if (set.has(p - 1) && set.has(p + 1) && set.has(p - w) && set.has(p + w)) continue;
    outline++;
    if ([p, p - 1, p + 1, p - w, p + w].some(t => ev.grad[t] > ev.edgeThr)) crisp++;
  }
  return outline ? crisp / outline : 0;
}

const median = a => { if (!a.length) return 0; const b = Float32Array.from(a).sort(); return b[b.length >> 1]; };
/**
 * {colorful, rim, thr}: the share of pixels the mat can't explain by brightness alone (a washed-out or vignetted patch of mat
 * scores 0), the median gradient on the outline (photo border excluded) and the crisp-edge threshold.
 */
export function groupStats(pixels, ev, w, h, o) {
  const set = new Set(pixels); let colorful = 0; const rim = [];
  for (const p of pixels) {
    const x = p % w, y = (p / w) | 0;
    if (ev.diff[p] > o.sensitivity && !ev.tone[p]) colorful++;
    if (x <= 1 || y <= 1 || x >= w - 2 || y >= h - 2) continue;
    if (set.has(p - 1) && set.has(p + 1) && set.has(p - w) && set.has(p + w)) continue;
    rim.push(Math.max(ev.grad[p], ev.grad[p - 1], ev.grad[p + 1], ev.grad[p - w], ev.grad[p + w]));
  }
  return {colorful: colorful / pixels.length, rim: median(rim), thr: ev.edgeThr};
}

/** A part differs from the mat in color, or (clear and gray parts) has an outline much crisper than the mat's grain. */
export const partLike = (st, o) => st.colorful >= o.minColorful || st.rim >= o.rimContrast * st.thr;

/**
 * {parts, clipped, width, height}. Each is [{x, y, w, h, area, solid, pixels}] (pixel indexes, for proposeSplit); parts
 * top to bottom. A solid part's box holds only its colored pixels, so rim highlights don't pad it.
 */
export function detect(img, options = {}) {
  const o = {...DETECT, ...options}; const {width: w, height: h} = img;
  const ev = evidence(img, fitBackground(img.data, w, h), o);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = (ev.diff[i] > o.sensitivity && !ev.shadow[i]) || ev.grad[i] > ev.edgeThr ? 1 : 0;
  const cc = components(mask, w, h);
  const parts = [], clipped = [];
  for (const g of groupFragments(cc, ev, w, h, o)) {
    const core = g.solid ? g.pixels.filter(p => ev.diff[p] > o.sensitivity && !ev.shadow[p]) : [];
    const box = bounds(core.length ? core : g.pixels, w);
    if (g.pixels.length < o.minArea || Math.min(box.w, box.h) < 6) continue;
    if (edgeSupport(g.pixels, ev, w) < o.minEdgeSupport || !partLike(groupStats(g.pixels, ev, w, h, o), o)) continue;
    const pixels = g.pixels.filter(p => { const x = p % w, y = (p / w) | 0; return x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h; });
    const part = {...box, area: pixels.length, solid: g.solid, pixels};
    // The Sobel border is 0, so "at the photo edge" means within 1 px.
    const cut = box.x <= 1 || box.y <= 1 || box.x + box.w >= w - 1 || box.y + box.h >= h - 1;
    (cut ? clipped : parts).push(part);
  }
  parts.sort((a, b) => a.y - b.y || a.x - b.x);
  return {parts, clipped, width: w, height: h};
}
