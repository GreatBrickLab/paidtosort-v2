// G-3 (slice 1, for A&S review): the verifier decides. A browser with only the session cookie reaches the verifier
// instead of being refused for a missing Bearer header. Cookie plus key stays refused (G4), cross-site cookie writes stay
// refused (G5), the body is still not read before auth (M1), and the shipped DenyAllVerifier still refuses everyone.
import { afterEach, describe, expect, test } from 'vitest';
import { SESSION_COOKIE } from '../src/platform/security';
import { type H, conforms, setup } from './helpers/harness';

let h: H | null = null;
afterEach(async () => { await h?.close(); h = null; });
const SAME = { origin: 'http://localhost' };

describe('G-3: session cookie reaches the verifier', () => {
  test('cookie only → the verifier decides (200 for a valid session)', async () => {
    h = await setup();
    const r = conforms(await h.call('sorterA', 'GET', '/scanner/me', { via: 'cookie' }), 'GET', '/scanner/me');
    expect(r.status).toBe(200); expect(r.json.user.id).toBe('usr_sam_test');
  });
  test('cookie-only same-origin write works and is owned by the cookie user', async () => {
    h = await setup();
    const r = await h.call('sorterA', 'POST', '/scanner/batches', { via: 'cookie', body: { condition: 'U' }, headers: SAME });
    expect(r.status, r.text).toBe(201); expect(r.json.owner.id).toBe('usr_sam_test');
  });
  test('cookie-only cross-site write → 403 cross_origin_refused before auth', async () => {
    h = await setup();
    const r = await h.call('sorterA', 'POST', '/scanner/batches', { via: 'cookie', body: { condition: 'U' }, headers: { origin: 'https://evil.example' } });
    expect(r.status).toBe(403); expect(r.json.code).toBe('cross_origin_refused');
  });
  test('unknown session value → 401 api_key_invalid', async () => {
    h = await setup();
    const r = await h.call(null, 'GET', '/scanner/me', { headers: { cookie: `${SESSION_COOKIE}=not-a-session` } });
    expect(r.status).toBe(401); expect(r.json.code).toBe('api_key_invalid');
  });
  test('no cookie and no key → 401 api_key_missing (unchanged)', async () => {
    h = await setup();
    const r = await h.call(null, 'GET', '/scanner/me');
    expect(r.status).toBe(401); expect(r.json.code).toBe('api_key_missing');
  });
  test('other cookies alone (edge gate) are not a credential → 401 api_key_missing', async () => {
    h = await setup();
    const r = await h.call(null, 'GET', '/scanner/me', { headers: { cookie: 'CF_Authorization=edge; __cf_bm=x' } });
    expect(r.status).toBe(401); expect(r.json.code).toBe('api_key_missing');
  });
  test('cookie plus key is still refused (G4)', async () => {
    h = await setup();
    const r = await h.call('sorterA', 'GET', '/scanner/me', { headers: { cookie: `${SESSION_COOKIE}=x` } });
    expect(r.status).toBe(400); expect(r.json.code).toBe('ambiguous_credentials');
  });
  test('shipped default (DenyAllVerifier) refuses a session cookie too', async () => {
    h = await setup({ defaults: true });
    const r = await h.call('sorterA', 'GET', '/scanner/me', { via: 'cookie', host: 'localhost' });
    expect(r.status).toBe(401); expect(r.json.code).toBe('api_key_invalid');
  });
  test('M1: an invalid cookie session never makes the server read a big body', async () => {
    h = await setup();
    let pulled = 0; const chunk = new Uint8Array(64 * 1024).fill(120);
    const body = new ReadableStream<Uint8Array>({ pull(ctl) { if (pulled >= 4 * 1024 * 1024) return ctl.close(); pulled += chunk.byteLength; ctl.enqueue(chunk); } });
    const r = await h.call(null, 'POST', '/scanner/batches', { raw: body, headers: { cookie: `${SESSION_COOKIE}=nope`, ...SAME, 'content-type': 'application/json' } });
    expect(r.status).toBe(401); expect(pulled).toBeLessThan(1024 * 1024);
  });
});
