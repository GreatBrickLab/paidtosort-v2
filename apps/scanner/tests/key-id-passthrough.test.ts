// A&S key-id item (2), Dec 1 2026: a real key's id is made once by A&S's key service, stored with the key, and never changes
// for that key; a rotated key is a new key with a new id. The scanner never makes an id for an existing key: it passes the
// verifier's stored Principal.key_id through unchanged (GET /me/ `key.id`, and `keyId` on the events that key writes).
// Fake fixture ids only.
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { KEY_ID_RE } from '../src/platform/key-id';
import { type H, PEOPLE, setup } from './helpers/harness';

const STORED = 'kid_stablekeyidforthiskeyabcde'; // as the key service stored it
const ROTATED = 'kid_rotatedkeygetsanewidxyzabc';
let h: H;
beforeAll(async () => {
  h = await setup({ people: {
    stored: { ...PEOPLE.sorterA, user_id: 'usr_kid_test', name: 'Kit Stable', key_id: STORED },
    rotated: { ...PEOPLE.sorterA, user_id: 'usr_kid_test', name: 'Kit Stable', key_id: ROTATED },
  } as never });
});
afterAll(async () => { await h.close(); });

test('fixture ids have the real-key shape', () => { expect(STORED).toMatch(KEY_ID_RE); expect(ROTATED).toMatch(KEY_ID_RE); });

test('GET /me/ echoes the stored id unchanged on every call; the rotated key has its own id', async () => {
  for (let i = 0; i < 3; i++) expect((await h.callPublic('stored', 'GET', '/scanner/me/')).json.key.id).toBe(STORED);
  expect((await h.callPublic('rotated', 'GET', '/scanner/me/')).json.key.id).toBe(ROTATED);
  expect((await h.callPublic('stored', 'GET', '/scanner/me/')).json.key.id).toBe(STORED); // rotation never rewrites the old key's id
});

test('events written with a key carry that key\'s stored id', async () => {
  const b = await h.callPublic('stored', 'POST', '/scanner/batch/', { body: { condition: 'U' } });
  expect(b.status).toBe(201);
  await h.callPublic('stored', 'POST', `/scanner/batch/${b.json.id}/drawer/`, { body: { code: 'k1' } });
  await h.callPublic('rotated', 'POST', `/scanner/batch/${b.json.id}/event/`, { body: { events: [{ clientEventId: 'kid_test_evt_01', type: 'scanner:drawerOpened', payload: { code: 'k2' } }] } });
  const ev = await h.callPublic('stored', 'GET', `/scanner/batch/${b.json.id}/event/`);
  const ids = ev.json.results.map((e: { type: string; keyId: string }) => [e.type, e.keyId]);
  expect(ids).toContainEqual(['scanner:drawerOpened', STORED]);
  expect(ids).toContainEqual(['scanner:drawerOpened', ROTATED]);
});

test('no scanner code path makes a key id: newKeyId is called only by the key service (and tests), never under src/', () => {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  const root = new URL('../src', import.meta.url).pathname;
  const callers = walk(root).filter((f) => f.endsWith('.ts') && !f.endsWith('/platform/key-id.ts') && /newKeyId\s*\(/.test(readFileSync(f, 'utf8')));
  expect(callers).toEqual([]);
});
