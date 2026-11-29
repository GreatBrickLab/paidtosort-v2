// Every color the catalog can offer has a swatch, and see-through colors can't pass for white or empty (Web Boss, Nov 29).
import {describe, it, expect} from 'vitest';
import {readFileSync} from 'node:fs';

const REPO = new URL('../../../../../', import.meta.url).pathname;
const css = f => readFileSync(`${REPO}public/scanner/css/${f}`, 'utf8');
const catalog = JSON.parse(readFileSync(`${REPO}apps/scanner/fixtures/catalog.json`, 'utf8'));
const tokens = css('tokens.css'); const rules = css('scanner.css');
const hex = id => new RegExp(`--part-${id}:(#[0-9A-Fa-f]{6})[;}\\s]`).exec(tokens)?.[1];
const rule = id => new RegExp(`\\.part-${id}\\{background:([^}]*)\\}`).exec(rules)?.[1];
const colors = Object.entries(catalog.colors).map(([id, name]) => ({id: Number(id), name})).filter(c => c.id !== 0);

describe('color swatches', () => {
  it('the stand-in catalog has colors to check', () => expect(colors.map(c => c.id)).toEqual(expect.arrayContaining([2, 6, 9, 12, 15, 153, 156])));
  it('every catalog color has a swatch hex and a swatch rule that uses it', () => {
    for (const {id, name} of colors) {
      expect(hex(id), `${id} ${name}: --part-${id} in tokens.css`).toBeTruthy();
      expect(rule(id), `${id} ${name}: .part-${id} in scanner.css`).toContain(`var(--part-${id})`);
    }
  });
  it('every part color used by a part in the catalog is a named catalog color', () => {
    for (const [no, p] of Object.entries(catalog.parts)) for (const id of p.colors) expect(catalog.colors[String(id)], `${no} color ${id}`).toBeTruthy();
  });
  it('no swatch hex or rule is left without a catalog color', () => {
    const inTokens = [...tokens.matchAll(/--part-(\d+):#/g)].map(m => m[1]);
    const inRules = [...rules.matchAll(/\.part-(\d+)\{background/g)].map(m => m[1]);
    const known = colors.map(c => String(c.id));
    expect(inTokens.filter(i => !known.includes(i))).toEqual([]);
    expect(inRules.filter(i => !known.includes(i))).toEqual([]);
  });
  it('distinct colors get distinct hexes, and only White is white', () => {
    const seen = new Map();
    for (const {id, name} of colors) { const h = hex(id).toUpperCase(); expect(seen.get(h), `${name} repeats ${seen.get(h)}`).toBeUndefined(); seen.set(h, name); }
    expect(hex(1).toUpperCase()).toBe('#FFFFFF');
  });
  it('see-through colors (Trans-…) are striped, not a flat dot', () => {
    const trans = colors.filter(c => /^Trans-/.test(c.name));
    expect(trans.map(c => c.id)).toEqual(expect.arrayContaining([12, 15]));
    for (const {id, name} of trans) expect(rule(id), name).toMatch(/^repeating-linear-gradient\(/);
    for (const {id, name} of colors.filter(c => !/^Trans-/.test(c.name))) expect(rule(id), name).toBe(`var(--part-${id})`);
  });
  it('a swatch with no color rule is a plain wash dot, never transparent', () => expect(/\.swatch\{[^}]*background:var\(--wash\)/.test(rules)).toBe(true));
});
