// Part finding and photo checks on plain pixel data ({data, width, height}), so the same code runs in the finder worker and
// in unit tests, never on the page's main thread. Boxes are in the pixels of the image they were found in.
// Detection is detect.js (edge-first, on Chris's background fit); a "Two parts in one box?" hint comes from split.js's
// proposal, which is never applied. Parts cut off by the photo edge come back as `clipped`, never as boxes.
import {detect} from './detect.js';
import {proposeSplit} from './split.js';

export const FINDER = Object.freeze({longSide: 500, sensitivity: 30});

/**
 * {boxes: [{x, y, w, h, area, split}] in reading order, clipped: [{x, y, w, h, area}]}: plain numbers only (no pixel lists),
 * small enough to post from the worker. `split` is true when the part looks like two parts pushed together.
 */
export function findBoxes(img, options = {}) {
  const {parts, clipped} = detect(img, {sensitivity: FINDER.sensitivity, ...options});
  const plain = ({x, y, w, h, area}) => ({x, y, w, h, area});
  const boxes = readingOrder(parts.map(p => ({...plain(p), split: Boolean(proposeSplit(p, img))})));
  return {boxes, clipped: clipped.map(c => ({...plain(c), cutOffPart: looksCutOff(c, boxes, img.width, img.height)}))};
}

/**
 * Whether something at the photo edge looks like a part the frame cut off (so the sorter is asked to move it in), rather than
 * the table or floor past the mat: it touches exactly one edge, covers less than half of that edge, and is no bigger than
 * 3x the largest part found. Off-mat areas sit in a corner (two edges, as on Chris's Nov 28 photo) or run along an edge.
 * A part cut off exactly at a corner is not caught; its box is still never made.
 */
export function looksCutOff(c, boxes, w, h) {
  const sides = [c.x <= 1, c.y <= 1, c.x + c.w >= w - 1, c.y + c.h >= h - 1];
  if (sides.filter(Boolean).length !== 1) return false;
  const along = sides[0] || sides[2] ? c.h / h : c.w / w;
  const biggest = Math.max(0, ...boxes.map(b => b.w * b.h));
  return along < 0.5 && (!biggest || c.w * c.h <= 3 * biggest);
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

/** Numbers (1-based) of boxes with a split proposal: likely two parts. Chris, Nov 24 10:12 AM: no split, retake. */
export const twoPartsHint = boxes => boxes.map((b, i) => (b.split ? i + 1 : 0)).filter(Boolean);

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
