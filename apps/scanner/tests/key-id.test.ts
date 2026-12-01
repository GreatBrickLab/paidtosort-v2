// A&S ruling on key.id (Dec 1 2026): a real key's id is opaque and random, never derived from the key or its hash.
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { KEY_ID_RE, MIN_SHARED, newKeyId, sharesRun } from '../src/platform/key-id';

const sha256Hex = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
// Made-up key material, test only.
const fakeKey = (n: number) => `pts_test_${String(n).padStart(4, '0')}${'cd'.repeat(30)}`;

test('a real key id is kid_ + 26 random base32 characters, and contains no run of 4+ characters of its key hash', async () => {
  expect(MIN_SHARED).toBe(4);
  for (let n = 0; n < 300; n++) {
    const key = fakeKey(n); const hash = await sha256Hex(key);
    const id = newKeyId(hash);
    expect(id).toMatch(KEY_ID_RE);
    expect(sharesRun(id.slice(4), hash), `${id} vs hash`).toBe(false);
    for (let len = MIN_SHARED; len <= 12; len++) for (let i = 0; i + len <= hash.length; i += len) expect(id).not.toContain(hash.slice(i, i + len));
    expect(id).not.toContain(key.slice(0, 8)); expect(id).not.toContain(key.slice(-8));
  }
});

test('the id is not derived from the key: the same secret material twice gets two different ids', async () => {
  const key = fakeKey(7); const hash = await sha256Hex(key);
  const ids = new Set(Array.from({ length: 200 }, () => newKeyId(hash)));
  expect(ids.size).toBe(200);
  expect(newKeyId()).not.toBe(newKeyId());
});

test('sharesRun finds a shared run of 4 and ignores 3', () => {
  expect(sharesRun('zzzabcdzz', '00abcd00')).toBe(true);
  expect(sharesRun('zzzabczz', '00abc000')).toBe(false);
});

test('A&S #66 L1: key-id.ts draws only from crypto.getRandomValues (no Math.random), and every one of the 32 symbols turns up', () => {
  const src = readFileSync(new URL('../src/platform/key-id.ts', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  expect(src).toMatch(/crypto\.getRandomValues\(/);
  expect(src).not.toMatch(/Math\.random|Date\.now|performance\.now|subtle\.digest|createHash/);
  const seen = new Set<string>();
  for (let i = 0; i < 1000; i++) for (const ch of newKeyId().slice(4)) seen.add(ch);
  expect([...seen].sort().join('')).toBe([...'abcdefghijklmnopqrstuvwxyz234567'].sort().join(''));
});

test('A&S #66 L2 (M16, deterministic): a first draw that shares a run with the hash is thrown away and the second draw is returned', () => {
  const hash = 'aaaa' + '0'.repeat(60); // fake hash: the first draw below (all "a") shares "aaaa" with it
  const draws = [new Uint8Array(26).fill(0), Uint8Array.from({ length: 26 }, (_, i) => 26 + (i % 6))]; // "a" x26, then only "2".."7"
  const spy = vi.spyOn(crypto, 'getRandomValues').mockImplementation(((b: Uint8Array) => { b.set(draws.shift()!); return b; }) as typeof crypto.getRandomValues);
  try {
    const id = newKeyId(hash);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(id).toBe(`kid_${Array.from({ length: 26 }, (_, i) => '234567'[i % 6]).join('')}`);
    expect(sharesRun(id.slice(4), hash)).toBe(false);
  } finally { spy.mockRestore(); }
});
