// Part finding and photo checks on plain pixel data ({data, width, height}), so the same code runs in the finder worker and
// in unit tests, never on the page's main thread. Boxes are in the pixels of the image they were found in.
// Background = median of the border pixels (a plain mat); a pixel is "part" when its color is far from the background.

export function findBoxes(img, {threshold = 48, minAreaFrac = 0.002} = {}) {
  const {data, width: w, height: h} = img;
  const border = [];
  for (let x = 0; x < w; x++) border.push(px(data, w, x, 0), px(data, w, x, h - 1));
  for (let y = 0; y < h; y++) border.push(px(data, w, 0, y), px(data, w, w - 1, y));
  const bg = [0, 1, 2].map(i => median(border.map(p => p[i])));
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    mask[i] = Math.abs(data[i * 4] - bg[0]) + Math.abs(data[i * 4 + 1] - bg[1]) + Math.abs(data[i * 4 + 2] - bg[2]) > threshold ? 1 : 0;
  }
  const seen = new Uint8Array(w * h); const boxes = []; const stack = [];
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || seen[start]) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, area = 0;
    stack.push(start); seen[start] = 1;
    while (stack.length) {
      const i = stack.pop(); const x = i % w, y = (i / w) | 0; area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0) visit(i - 1); if (x < w - 1) visit(i + 1); if (y > 0) visit(i - w); if (y < h - 1) visit(i + w);
    }
    if (area >= minAreaFrac * w * h) boxes.push({x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1});
  }
  function visit(j) { if (mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); } }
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
const px = (d, w, x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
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
