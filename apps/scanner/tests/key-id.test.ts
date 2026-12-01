// A&S ruling on key.id (Dec 1 2026): a real key's id is opaque and random, never derived from the key or its hash.
import { expect, test } from 'vitest';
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
