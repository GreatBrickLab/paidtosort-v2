// A PROPOSED split of one found part into two (or more) parts, ported from the Nov 28 review's lego-part-boxes-robust-v2.js.
// Nothing applies it: the box check only says "Two parts in one box?" for a part that has a proposal (Chris, Nov 24
// 10:12 AM: no automatic split, the sorter spreads them out and retakes). Parts are from detect() (they carry `pixels`).
//   - Color: two large connected regions with clearly different hues (a flush red and blue pair).
//   - Neck: a distance map finds thick centers and cuts where the join is much narrower than both (corner contacts).
// It can't split flush parts of one color, pairs with a wide shared side, or white against a color.
import {bounds, components} from './detect.js';

/** The part's silhouette as a local mask with a 1 px margin, holes filled. */
function silhouette(part, W) {
  const w = part.w + 2, h = part.h + 2, m = new Uint8Array(w * h).fill(1), inside = new Uint8Array(w * h);
  for (const p of part.pixels) inside[(((p / W) | 0) - part.y + 1) * w + (p % W) - part.x + 1] = 1;
  const stack = [0]; m[0] = 0;
  while (stack.length) {
    const p = stack.pop(), x = p % w;
    for (const t of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (t >= 0 && t < w * h && m[t] && !inside[t]) { m[t] = 0; stack.push(t); }
  }
  return {m, w, h};
}

/** Chamfer (3, 4) distance to the outside of the silhouette. */
function distanceMap({m, w, h}) {
  const d = new Int32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = m[i] ? 1e6 : 0;
  const relax = (i, j, c) => { if (d[j] + c < d[i]) d[i] = d[j] + c; };
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; relax(i, i - 1, 3); relax(i, i - w, 3); relax(i, i - w - 1, 4); relax(i, i - w + 1, 4); }
  for (let y = h - 2; y > 0; y--) for (let x = w - 2; x > 0; x--) { const i = y * w + x; relax(i, i + 1, 3); relax(i, i + w, 3); relax(i, i + w + 1, 4); relax(i, i + w - 1, 4); }
  return d;
}

/** Pixel lists split at a narrow neck: regions flooded down from the distance peaks stay apart only if they meet well below both. */
export function splitByNeck(part, W, opts = {}) {
  const o = {neck: 0.6, minPiece: 150, ...opts};
  const s = silhouette(part, W), d = distanceMap(s), w = s.w; const order = [];
  for (let i = 0; i < d.length; i++) if (d[i]) order.push(i);
  order.sort((a, b) => d[b] - d[a]);
  const parent = new Int32Array(d.length).fill(-1), peak = [], size = [];
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (const i of order) {
    const near = []; let up = -1;
    for (const k of [-w, -1, 1, w, -w - 1, -w + 1, w - 1, w + 1]) if (parent[i + k] >= 0) {
      const r = find(i + k); if (!near.includes(r)) near.push(r);
      if (up < 0 || d[i + k] > d[up]) up = i + k;
    }
    if (!near.length) { parent[i] = i; peak[i] = d[i]; size[i] = 1; continue; }
    let main = find(up); parent[i] = main; size[main]++;
    for (const other of near) {
      let a = find(main), b = find(other);
      if (a === b) continue;
      if (peak[b] > peak[a]) [a, b] = [b, a];
      if (d[i] >= o.neck * peak[b] || size[b] < o.minPiece) { parent[b] = a; size[a] += size[b]; }
      main = find(main);
    }
  }
  const out = new Map();
  for (const p of part.pixels) {
    const r = find((((p / W) | 0) - part.y + 1) * w + (p % W) - part.x + 1);
    if (!out.has(r)) out.set(r, []); out.get(r).push(p);
  }
  const pieces = [...out.values()];
  return pieces.length > 1 && pieces.every(q => q.length >= o.minPiece) ? pieces : [part.pixels];
}

function hueOf(pixels, data) {
  let r = 0, g = 0, b = 0;
  for (const p of pixels) { r += data[p * 4]; g += data[p * 4 + 1]; b += data[p * 4 + 2]; }
  r /= pixels.length; g /= pixels.length; b /= pixels.length;
  return {chroma: Math.max(r, g, b) - Math.min(r, g, b), hue: Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI};
}

/** Pixel lists split by color: 2-means on chroma, each side one large connected region, with a real hue change between them. */
export function splitByColor(part, img, opts = {}) {
  const o = {minSeparation: 0.18, minShare: 0.2, compact: 0.85, minHue: 30, ...opts};
  const {data, width: W, height: H} = img, px = part.pixels;
  const chroma = p => { const j = p * 4, r = data[j], g = data[j + 1], b = data[j + 2], s = r + g + b + 30; return [(r - g) / s, (g - b) / s]; };
  const f = px.map(chroma), d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  const far = from => f.reduce((best, v) => (d2(v, from) > d2(best, from) ? v : best), f[0]);
  let a = far(f[0]), b = far(a), side = [];
  for (let it = 0; it < 8; it++) {
    const sum = [[0, 0, 0], [0, 0, 0]];
    side = f.map(v => { const k = d2(v, a) <= d2(v, b) ? 0 : 1; sum[k][0] += v[0]; sum[k][1] += v[1]; sum[k][2]++; return k; });
    if (!sum[0][2] || !sum[1][2]) return [px];
    a = [sum[0][0] / sum[0][2], sum[0][1] / sum[0][2]]; b = [sum[1][0] / sum[1][2], sum[1][1] / sum[1][2]];
  }
  if (Math.sqrt(d2(a, b)) < o.minSeparation) return [px];
  const pieces = [0, 1].map(k => {
    const m = new Uint8Array(W * H); let n = 0;
    px.forEach((p, i) => { if (side[i] === k) { m[p] = 1; n++; } });
    const big = components(m, W, H).blobs.sort((x, y) => y.pixels.length - x.pixels.length)[0];
    return big.pixels.length >= o.compact * n && n >= o.minShare * px.length ? big.pixels : null;
  });
  if (!pieces[0] || !pieces[1]) return [px];
  // Shaded faces of one part shift in chroma but hardly in hue, so a real hue change is required.
  const [p, q] = pieces.map(list => hueOf(list, data)); const turn = Math.abs(p.hue - q.hue);
  return p.chroma > 40 && q.chroma > 40 && Math.min(turn, 360 - turn) > o.minHue ? pieces : [px];
}

/** The proposed pieces [{x, y, w, h, area}] of one detected part (color first, then neck), or null when it looks like one part. */
export function proposeSplit(part, img) {
  let pieces = splitByColor(part, img);
  if (pieces.length < 2) pieces = splitByNeck(part, img.width);
  return pieces.length < 2 ? null : pieces.map(px => ({...bounds(px, img.width), area: px.length}));
}
