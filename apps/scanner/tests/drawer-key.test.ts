// Drawer-code widening (API-RULES §9.9, BRIEF-drawer-code-widening-20261130): the matching key, legacy equality, uniqueness, replay.
// Plain literals and a seeded generator only; no real store codes.
import { expect, test } from 'vitest';
import { drawerCodeProblem, drawerKey, normDrawer } from '../src/scanner/names';
import { lots, reduce, type StoredEvent } from '../src/scanner/reducer';
import { toBSX, toCSV, toJSON } from '../src/scanner/bsx';
import { FixtureCatalog } from '../src/scanner/adapters/catalog';

/** Today's rule, kept here as the reference copy (T2): the shipped normDrawer must keep matching it. */
const DRAWER_RE_REF = /^[A-Z0-9][A-Z0-9 ._-]{0,23}$/;
function normDrawerRef(raw: unknown): string | null {
  const code = String(raw ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  return DRAWER_RE_REF.test(code) ? code : null;
}

/** mulberry32: a small deterministic PRNG so every run makes the same strings. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = <T>(r: () => number, xs: ArrayLike<T>): T => xs[Math.floor(r() * xs.length)];

test('T1 Key A table', () => {
  const table: [string, string][] = [
    ['test-a1', 'TEST-A1'],
    ['  Test   a1 ', 'TEST A1'],
    ['Shelf 3/Row (A) & B+C, x:1', 'SHELF 3/ROW (A) & B+C, X:1'],
    ['a\r\nb', 'A B'],
    ['a\nb', 'A B'],
    ['Étagère-2b', 'ÉTAGèRE-2B'],
    ['x'.repeat(128), 'X'.repeat(128)],
  ];
  for (const [entered, key] of table) expect(drawerKey(entered), JSON.stringify(entered)).toBe(key);
  // Invalid codes have no key (the routes refuse them; nothing falls back).
  expect(drawerKey('x'.repeat(129))).toBeNull();
  expect(drawerKey('Shelf 3/row\tbin 4')).toBeNull(); // (a tab in a code that is valid today keeps today's key: legacy branch)
  expect(drawerKey('   ')).toBeNull();
});

test('LOCK drawer-key-legacy-equal: every code valid today keeps the same key, byte for byte (T2)', () => {
  // The shipped normDrawer is still today's rule.
  for (const s of ['3d', ' a-14 ', 'x/y', 'A'.repeat(24), 'A'.repeat(25), 'ſhelf-1', 'ıa', 'ﬀ1', '']) expect(normDrawer(s), s).toBe(normDrawerRef(s));
  // Unicode toUpperCase oddities that land in ASCII keep today's key.
  expect(drawerKey('ſhelf-1')).toBe('SHELF-1');
  expect(drawerKey('ıa')).toBe('IA');
  expect(drawerKey('ﬀ1')).toBe('FF1');
  const r = rng(20261130);
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._- ';
  let checked = 0;
  for (let i = 0; i < 10_000; i++) {
    const len = 1 + Math.floor(r() * 30);
    let s = '';
    for (let j = 0; j < len; j++) {
      const x = r();
      s += x < 0.05 ? '\n' : x < 0.08 ? '\r\n' : x < 0.15 ? '   ' : pick(r, alphabet);
    }
    if (r() < 0.2) s = ` ${s}  `;
    const legacy = normDrawerRef(s);
    if (legacy === null) continue;
    checked++;
    expect(drawerKey(s), JSON.stringify(s)).toBe(legacy);
  }
  expect(checked).toBeGreaterThan(1000);
});

test('T3 uniqueness on 24,682 synthetic codes, every variant maps to its canonical key, in under 2 s', () => {
  const t0 = performance.now();
  const r = rng(24682);
  const punct = [',', '/', '.', '$', '+', ':', '!', '@', '*', '(', ')', '[', ']', '-', '_', '&'];
  const nonAscii = ['é', 'Ü', 'ø', 'ß', 'Ł', 'ñ', 'ç', 'Å', '中', '𝒜'];
  const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const word = () => { let w = ''; const n = 1 + Math.floor(r() * 8); for (let i = 0; i < n; i++) { const x = r(); w += x < 0.55 ? pick(r, letters) : x < 0.8 ? String(Math.floor(r() * 10)) : x < 0.95 ? pick(r, punct) : pick(r, nonAscii); } return w; };
  const cps = (s: string) => [...s].length;
  const canon = new Map<string, string>(); // key -> canonical code
  const codes: string[] = [];
  const add = (c: string) => {
    if (cps(c) < 1 || cps(c) > 128 || drawerCodeProblem(c) || c !== c.trim()) return;
    const k = drawerKey(c)!;
    if (canon.has(k)) return;
    canon.set(k, c); codes.push(c);
  };
  // Fixed shapes first: lengths 1..128 (98 and 59 included), every punctuation mark, digits only, pasted-looking pairs.
  for (let n = 1; n <= 128; n++) add(`L${n}-`.padEnd(n, 'q').slice(0, n));
  for (const p of punct) add(`P${p}1`);
  for (let i = 0; i < 200; i++) add(String(100000 + i));
  for (let i = 0; i < 200; i++) add(`${word()}${' '.repeat(2 + Math.floor(r() * 19))}${word()}`);
  while (codes.length < 24_682) {
    const parts = 1 + Math.floor(r() * 6);
    let c = word();
    for (let i = 1; i < parts; i++) c += (r() < 0.15 ? ' '.repeat(2 + Math.floor(r() * 19)) : ' ') + word();
    if (r() < 0.02) c = `${c}${' '.repeat(20)}${word()}${' '.repeat(18)}${word()}`; // pasted together
    add([...c].slice(0, 128).join('').trim());
  }
  expect(codes.some((c) => cps(c) === 98)).toBe(true);
  expect(codes.some((c) => cps(c) === 59)).toBe(true);
  expect(codes.some((c) => cps(c) === 128)).toBe(true);
  for (const p of punct) expect(codes.some((c) => c.includes(p)), p).toBe(true);
  const keys = new Set(codes.map((c) => drawerKey(c)));
  expect(keys.size).toBe(24_682);
  // Variants: ASCII case flips, extra inner whitespace, LF or CRLF, leading/trailing spaces.
  const flip = (s: string) => s.replace(/[a-zA-Z]/g, (ch) => (r() < 0.5 ? (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()) : ch));
  let variants = 0;
  const wrong: string[] = [];
  for (const c of codes) {
    const n = 1 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      const kind = Math.floor(r() * 4);
      let v = kind === 0 ? flip(c) : kind === 1 ? c.replace(/ /g, '  ') : kind === 2 ? c.replace(' ', r() < 0.5 ? '\n' : '\r\n') : `  ${c} `;
      if (cps(v) > 128) v = flip(c);
      if (drawerCodeProblem(v)) continue;
      variants++;
      if (drawerKey(v) !== drawerKey(c)) wrong.push(v);
    }
  }
  expect(wrong.slice(0, 5)).toEqual([]);
  expect(variants).toBeGreaterThan(24_682);
  // Known collapse pairs share a key.
  expect(drawerKey('ab')).toBe(drawerKey('AB'));
  expect(drawerKey('a b')).toBe(drawerKey('a   b'));
  const ms = performance.now() - t0;
  console.log(`T3: 24682 codes, ${variants} variants, ${ms.toFixed(0)} ms`);
  expect(ms).toBeLessThan(2000);
});

// T8: a batch stored before the widening (no `drawer_key` marker) replays exactly as before this slice:
// the 30-character drawer.opened is ignored and the later photo and card fall back to the current drawer.
const at = '2026-11-24T17:31:00Z';
const ev = (seq: number, type: string, payload: Record<string, unknown>): StoredEvent => ({ seq, type, payload, user_id: 'usr_test', device_id: null, at });
const OLD_LOG: StoredEvent[] = [
  ev(1, 'batch.created', { name: 'Test 11-24-26', condition: 'U', owner_user_id: 'usr_test' }),
  ev(2, 'drawer.opened', { code: 'test-a1' }),
  ev(3, 'drawer.opened', { code: 'Test shelf 3/row (a) & b+c x:1' }), // 30 characters, refused by today's rule
  ev(4, 'photo.taken', { photo_id: 'pho_1', boxes: 1, drawer_code: 'Test shelf 3/row (a) & b+c x:1' }),
  ev(5, 'card.added', { card_id: 'crd_1', photo_id: 'pho_1', box: 0, drawer_code: 'Test shelf 3/row (a) & b+c x:1', kind: 'part', qty: 2, color_id: 5,
    identify: { status: 'ok', candidates: [{ part_no: '3001', name: 'Brick 2 x 4', item_type: 'P', score: 0.95 }] } }),
  ev(6, 'card.decided', { card_id: 'crd_1', state: 'approved' }),
];

test('T8 replay unchanged: an unmarked log with a 30-character code replays to the same state and export bytes as before', () => {
  const s = reduce('bat_test', OLD_LOG);
  expect(s.drawers.map((d) => d.code)).toEqual(['TEST-A1']);
  expect(s.current_drawer).toBe('TEST-A1');
  expect(s.photos.map((p) => p.drawer)).toEqual(['TEST-A1']);
  expect(s.cards.map((c) => c.drawer)).toEqual(['TEST-A1']);
  const ls = lots(s, new FixtureCatalog());
  expect(ls.map((l) => [l.drawer, l.drawer_entered])).toEqual([['TEST-A1', 'TEST-A1']]);
  // Bytes as written at aac95482 (Remarks/Drawer/drawer_code = the key).
  expect(toBSX(ls)).toContain('<Remarks>TEST-A1</Remarks>');
  expect(toCSV(ls).split('\r\n')[1].startsWith('TEST-A1,Part,3001,')).toBe(true);
  const j = toJSON({ id: 'bat_test', name: 'n', condition: 'U' }, ls).lots[0];
  expect(j.drawer_code).toBe('TEST-A1');
  expect(j.drawer_code_entered).toBe('TEST-A1');
});

test('marked events use drawerKey and keep the spelling as sent; first spelling wins (T9, reducer level)', () => {
  const s = reduce('bat_test', [
    OLD_LOG[0],
    ev(2, 'drawer.opened', { code: 'Shelf  3', drawer_key: 'a1' }),
    ev(3, 'drawer.opened', { code: 'shelf 3', drawer_key: 'a1' }),
    ev(4, 'drawer.opened', { code: 'Test shelf 3/row (a) & b+c x:1', drawer_key: 'a1' }),
  ]);
  expect(s.drawers.map((d) => [d.code, d.entered])).toEqual([['SHELF 3', 'Shelf  3'], ['TEST SHELF 3/ROW (A) & B+C X:1', 'Test shelf 3/row (a) & b+c x:1']]);
});
