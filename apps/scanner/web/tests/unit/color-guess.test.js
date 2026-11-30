// The in-browser color guess (slice 6d.1): ranks the palette from the untouched crop pixels. Made-up pictures only.
import {describe, it, expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {PALETTE_HEX, GRID, MAX_RANKED, cropLab, guessFrom, lab8} from '../../../../../public/scanner/js/shared/color-guess.js';

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
/** A w by h picture: a part-colored square in the middle of a plain mat. */
function crop(hex, {w = 160, h = 160, mat = [232, 226, 212]} = {}) {
  const d = new Uint8ClampedArray(w * h * 4); const c = rgb(hex);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inside = x > w * 0.2 && x < w * 0.8 && y > h * 0.2 && y < h * 0.8; const v = inside ? c : mat; const i = 4 * (y * w + x);
    d[i] = v[0]; d[i + 1] = v[1]; d[i + 2] = v[2]; d[i + 3] = 255;
  }
  return d;
}
const top = (hex, o) => { const g = guessFrom(crop(hex, o), o?.w ?? 160, o?.h ?? 160); return g.ranked[0]; };

describe('color guess', () => {
  it('keeps the palette hexes equal to the swatch colors in tokens.css (one source of color)', () => {
    const css = readFileSync(new URL('../../../../../public/scanner/css/tokens.css', import.meta.url), 'utf8');
    for (const [id, hex] of Object.entries(PALETTE_HEX)) expect(css, `color ${id}`).toContain(`--part-${id}:${hex}`);
  });

  it('names the part color first, with a high fit, for the clear colors', () => {
    for (const id of [1, 2, 3, 5, 6, 7, 11, 85, 153, 156]) {
      const t = top(PALETTE_HEX[id]);
      expect(t.color_id, `color ${id}`).toBe(id);
      expect(t.fit, `color ${id}`).toBeGreaterThanOrEqual(0.9);
    }
  });

  it('is unsure of a gray that sits between two grays: a low top fit', () => {
    expect(top(PALETTE_HEX[86]).fit).toBeLessThan(0.4);
  });

  it('ranks every palette color, best MAX_RANKED sent, fits in 0..1, both rankings', () => {
    const g = guessFrom(crop(PALETTE_HEX[7]), 160, 160);
    expect(g.algo).toBe('gbl-lab-v1');
    expect(g.ranked).toHaveLength(Math.min(MAX_RANKED, Object.keys(PALETTE_HEX).length));
    expect(g.printed).toHaveLength(g.ranked.length);
    expect(new Set(g.ranked.map(r => r.color_id)).size).toBe(g.ranked.length);
    for (const r of [...g.ranked, ...g.printed]) { expect(r.fit).toBeGreaterThanOrEqual(0); expect(r.fit).toBeLessThanOrEqual(1); }
  });

  it('reads the crop at its own size: every sample is a real pixel, never a blend of neighbours', () => {
    const w = 600, h = 600, red = rgb('#C91A09'), blue = rgb('#0055BF'), d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = (x + y) % 2 ? blue : red; const i = 4 * (y * w + x); d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; }
    expect(Math.ceil(Math.max(w, h) / GRID)).toBeGreaterThan(1);
    const seen = new Set(cropLab(d, w, h).map(v => v.join()));
    const real = new Set([lab8(...red).join(), lab8(...blue).join()]);
    expect([...seen].every(v => real.has(v))).toBe(true);
  });

  it('gives a reading for a flat crop with no part in it (the middle of the picture)', () => {
    const d = new Uint8ClampedArray(64 * 64 * 4).fill(200);
    expect(guessFrom(d, 64, 64).ranked.length).toBeGreaterThan(0);
  });
});
