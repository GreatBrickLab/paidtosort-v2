// A&S requireAuth spec (v2-requireAuth-spec.md, Nov 28 2026), section 4: the twelve required tests, through the real app.
// Cookie for the browser OR key for scripts, never both; no Bearer requirement before the verifier. AUTH CODE: A&S review.
import { afterEach, describe, expect, test } from 'vitest';
import { SESSION_COOKIE, STANDARD_HEADERS } from '../src/platform/security';
import { type H, batchWithDrawer, cardForm, conforms, setup } from './helpers/harness';

let h: H | null = null;
afterEach(async () => { await h?.close(); h = null; });
const SELF = 'http://localhost';
const SAME = { origin: SELF };
const CF_ONLY = 'CF_Authorization=edge-gate-jwt; __cf_bm=abc';

/** #12: problem+json with code and request_id, plus every standard header. */
function isStandardProblem(r: { status: number; headers: Headers; json: any }) {
  expect(r.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  expect(r.json.code).toEqual(expect.any(String));
  expect(r.json.request_id).toBe(r.headers.get('x-request-id'));
  for (const [k, v] of Object.entries(STANDARD_HEADERS)) expect(r.headers.get(k), k).toBe(v);
}
function streamed(total: number) {
  let sent = 0; const chunk = new Uint8Array(64 * 1024).fill(120);
  const body = new ReadableStream<Uint8Array>({ pull(ctl) { if (sent >= total) return ctl.close(); sent += chunk.byteLength; ctl.enqueue(chunk); } });
  return { body, pulled: () => sent };
}

describe('export download: same-origin only for cookie callers (A&S, slice 5 reviews)', () => {
  async function exported(h: H) {
    const { batch } = await batchWithDrawer(h, 'admin');
    const c = await h.call('admin', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}) });
    await h.call('admin', 'POST', `/scanner/cards/${c.json.id}/decision`, { body: { state: 'approved' } });
    expect((await h.call('admin', 'POST', `/scanner/batches/${batch.id}/finish`)).status).toBe(200);
    const ex = await h.call('admin', 'POST', `/scanner/batches/${batch.id}/exports`, { body: { format: 'bsx' } });
    return ex.json.download_url.replace('/api/v1', '') as string;
  }
  test('LOCK export-download-same-origin: a cookie download needs Sec-Fetch-Site same-origin; none, same-site or cross-site → 403; a key download is not checked', async () => {
    h = await setup();
    const path = await exported(h);
    const ok = await h.call('admin', 'GET', path, { via: 'cookie', headers: { 'sec-fetch-site': 'same-origin' } });
    expect(ok.status).toBe(200); expect(ok.text).toContain('<BrickStoreXML>');
    for (const [site, code] of [['none', 'download_not_same_origin'], ['same-site', 'cross_origin_refused'], ['cross-site', 'cross_origin_refused']] as const) {
      for (const referer of [undefined, `${SELF}/scanner/batch`]) {
        const r = await h.call('admin', 'GET', path, { via: 'cookie', headers: { 'sec-fetch-site': site, ...(referer ? { referer } : {}) } });
        expect(r.status, `${site} ${referer}`).toBe(403); expect(r.json.code, site).toBe(code); isStandardProblem(r);
        expect(r.text).not.toContain('BrickStoreXML');
      }
    }
    expect((await h.call('admin', 'GET', path)).text).toBe(ok.text);
    expect((await h.call('admin', 'GET', path, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(200);
  });
  test('LOCK export-download-old-safari: with no Sec-Fetch-Site (Safari 15.4 to 16.3) a cookie download is allowed only when Referer is absent or this origin', async () => {
    h = await setup();
    const path = await exported(h);
    for (const referer of [undefined, `${SELF}/scanner/batch?id=x`, SELF]) {
      const r = await h.call('admin', 'GET', path, { via: 'cookie', headers: referer ? { referer } : {} });
      expect(r.status, String(referer)).toBe(200); expect(r.text).toContain('<BrickStoreXML>');
    }
    for (const referer of ['https://evil.example/page', 'http://localhost.evil.example/', 'https://localhost/', 'http://localhost:8788/', 'not a url', 'null', 'http://localhost.evil.com/', 'http://host.evil.com/', 'http://localhost@evil.example/', 'http://host@evil/', 'http://evil@localhost.evil.com/']) {
      const r = await h.call('admin', 'GET', path, { via: 'cookie', headers: { referer } });
      expect(r.status, referer).toBe(403); expect(r.json.code).toBe('download_not_same_origin'); isStandardProblem(r);
    }
  });
});

describe('A&S requireAuth spec §4', () => {
  test('#1 cookie only, valid session: GET and same-origin POST → 2xx (regression for the Bearer-first bug)', async () => {
    h = await setup();
    const me = conforms(await h.call('sorterA', 'GET', '/scanner/me', { via: 'cookie' }), 'GET', '/scanner/me');
    expect(me.status).toBe(200); expect(me.json.user.id).toBe('usr_sam_test');
    const b = conforms(await h.call('sorterA', 'POST', '/scanner/batches', { via: 'cookie', body: { condition: 'U' }, headers: SAME }), 'POST', '/scanner/batches');
    expect(b.status).toBe(201); expect(b.json.owner.id).toBe('usr_sam_test');
    const s = await h.call('sorterA', 'POST', `/scanner/batches/${b.json.id}/drawers`, { via: 'cookie', body: { code: 'a1' }, headers: { 'sec-fetch-site': 'same-origin' } });
    expect(s.status).toBe(201);
    expect(h.verifier.keyCalls).toBe(0);
  });
  test('#2 cookie only, POST from https://evil.example → 403 cross_origin_refused, verifier not called', async () => {
    h = await setup();
    const r = await h.call('sorterA', 'POST', '/scanner/batches', { via: 'cookie', body: { condition: 'U' }, headers: { origin: 'https://evil.example' } });
    expect(r.status).toBe(403); expect(r.json.code).toBe('cross_origin_refused'); isStandardProblem(r);
    expect(h.verifier.calls).toBe(0);
  });
  test('#3 cookie only, POST with no Origin and no Sec-Fetch-Site → 403', async () => {
    h = await setup();
    const r = await h.call('sorterA', 'POST', '/scanner/batches', { via: 'cookie', body: { condition: 'U' } });
    expect(r.status).toBe(403); expect(r.json.code).toBe('cross_origin_refused'); isStandardProblem(r);
    expect(h.verifier.calls).toBe(0);
  });
  test('#3b cookie only, POST with the right Origin but Sec-Fetch-Site none or same-site → 403', async () => {
    h = await setup();
    for (const site of ['none', 'same-site', 'cross-site']) {
      const r = await h.call('sorterA', 'POST', '/scanner/batches', { via: 'cookie', body: { condition: 'U' }, headers: { ...SAME, 'sec-fetch-site': site } });
      expect(r.status, site).toBe(403);
    }
  });
  test('#4 cookie only, GET with Sec-Fetch-Site cross-site → 403; same-site → 403; none or missing → allowed', async () => {
    h = await setup();
    for (const site of ['cross-site', 'same-site']) {
      const r = await h.call('sorterA', 'GET', '/scanner/me', { via: 'cookie', headers: { 'sec-fetch-site': site } });
      expect(r.status, site).toBe(403); expect(r.json.code).toBe('cross_origin_refused'); isStandardProblem(r);
    }
    expect(h.verifier.calls).toBe(0);
    expect((await h.call('sorterA', 'GET', '/scanner/me', { via: 'cookie', headers: { 'sec-fetch-site': 'none' } })).status).toBe(200);
    expect((await h.call('sorterA', 'GET', '/scanner/me', { via: 'cookie' })).status).toBe(200);
  });
  test('#5 cookie + Authorization: Bearer on a GET, a POST and an ID route → 400 ambiguous_credentials, verifier not called', async () => {
    h = await setup();
    const { batch } = await batchWithDrawer(h);
    const before = h.verifier.calls; const namerBefore = h.recognizer.calls;
    const cookie = `${SESSION_COOKIE}=${h.tokenOf.sorterA}`;
    for (const [m, p, o] of [['GET', '/scanner/me', {}], ['POST', '/scanner/batches', { body: { condition: 'U' } }], ['POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}) }]] as const) {
      const r = await h.call('sorterA', m, p, { ...o, headers: { cookie, ...SAME } });
      expect(r.status, `${m} ${p}`).toBe(400); expect(r.json.code).toBe('ambiguous_credentials'); isStandardProblem(r);
    }
    expect(h.verifier.calls).toBe(before); expect(h.recognizer.calls).toBe(namerBefore);
  });
  test('#6 cookie + Authorization: Basic → 400 (any Authorization header counts)', async () => {
    h = await setup();
    for (const authz of ['Basic eDp5', 'Bearer', 'junk']) {
      const r = await h.call(null, 'GET', '/scanner/me', { headers: { cookie: `${SESSION_COOKIE}=${h.tokenOf.sorterA}`, authorization: authz } });
      expect(r.status, authz).toBe(400); expect(r.json.code).toBe('ambiguous_credentials');
    }
    expect(h.verifier.calls).toBe(0);
  });
  test('#7 neither → 401 unauthenticated with a Bearer challenge; a big streamed body is not read', async () => {
    h = await setup();
    const r = conforms(await h.call(null, 'GET', '/scanner/me'), 'GET', '/scanner/me');
    expect(r.status).toBe(401); expect(r.json.code).toBe('unauthenticated'); isStandardProblem(r);
    expect(r.headers.get('www-authenticate')).toBe('Bearer realm="paidtosort"');
    const s = streamed(5 * 1024 * 1024);
    const big = await h.call(null, 'POST', '/scanner/batches', { raw: s.body, headers: { 'content-type': 'application/json' } });
    expect(big.status).toBe(401); expect(big.json.code).toBe('unauthenticated'); expect(s.pulled()).toBeLessThan(1024 * 1024);
    expect(h.verifier.calls).toBe(0);
  });
  test('#8 key only, valid, no Origin → 2xx; key only, bad → 401 api_key_invalid', async () => {
    h = await setup();
    expect((await h.call('sorterA', 'POST', '/scanner/batches', { body: { condition: 'U' } })).status).toBe(201);
    for (const authz of [`Bearer pts_test_${'x'.repeat(32)}`, 'Basic eDp5', 'Bearer']) {
      const r = await h.call(null, 'GET', '/scanner/me', { headers: { authorization: authz } });
      expect(r.status, authz).toBe(401); expect(r.json.code).toBe('api_key_invalid'); isStandardProblem(r);
      expect(r.headers.get('www-authenticate')).toBe('Bearer realm="paidtosort", error="invalid_token"');
    }
    expect(h.verifier.sessionCalls).toBe(0);
  });
  test('#9 only a CF_Authorization cookie + valid key → 2xx (other cookies are not a session)', async () => {
    h = await setup();
    const r = await h.call('sorterA', 'POST', '/scanner/batches', { body: { condition: 'U' }, headers: { cookie: CF_ONLY, origin: 'https://evil.example' } });
    expect(r.status).toBe(201);
    expect((await h.call('sorterA', 'GET', '/scanner/me', { headers: { cookie: CF_ONLY, 'sec-fetch-site': 'cross-site' } })).status).toBe(200);
  });
  test('#10 bad cookie → 401 session_invalid, no Bearer challenge, and the key path is never tried', async () => {
    h = await setup();
    const r = await h.call(null, 'GET', '/scanner/me', { headers: { cookie: `${SESSION_COOKIE}=unknown-session` } });
    expect(r.status).toBe(401); expect(r.json.code).toBe('session_invalid'); isStandardProblem(r);
    expect(r.headers.get('www-authenticate')).toBeNull();
    expect(h.verifier.sessionCalls).toBe(1); expect(h.verifier.keyCalls).toBe(0);
  });
  test('#11 valid session, user with no role → 403 on scanner routes; GET /me still says who they are (C1)', async () => {
    h = await setup();
    const me = conforms(await h.call('pending', 'GET', '/scanner/me', { via: 'cookie', headers: SAME }), 'GET', '/scanner/me');
    expect(me.status).toBe(200); expect(me.json.user.role).toBe('pending'); expect(me.json.key.scopes).toEqual([]);
    // Only GET /me is open to them: any other method on that path still goes through the role step.
    const post = await h.call('pending', 'POST', '/scanner/me', { via: 'cookie', headers: SAME, body: {} });
    expect(post.status).not.toBe(200); expect(post.json?.user).toBeUndefined();
    for (const [m, p] of [['GET', '/scanner/batches'], ['POST', '/scanner/batches'], ['GET', '/scanner/badges']] as const) {
      const r = await h.call('pending', m, p, { via: 'cookie', headers: SAME, body: m === 'POST' ? { condition: 'U' } : undefined });
      expect(r.status, `${m} ${p}`).toBe(403); expect(r.json).toMatchObject({ code: 'forbidden', need: 'role' }); isStandardProblem(r);
    }
  });
  test('#12 shipped default (DenyAllVerifier): a session cookie and a key are both refused with the standard shape', async () => {
    h = await setup({ defaults: true });
    const c = await h.call('sorterA', 'GET', '/scanner/me', { via: 'cookie', host: 'localhost' });
    expect(c.status).toBe(401); expect(c.json.code).toBe('session_invalid'); isStandardProblem(c);
    const k = await h.call('sorterA', 'GET', '/scanner/me', { host: 'localhost' });
    expect(k.status).toBe(401); expect(k.json.code).toBe('api_key_invalid'); isStandardProblem(k);
  });
  test('a verifier that returns an empty or over-long user id fails closed (scan_* tables hold 1 to 64 chars)', async () => {
    h = await setup();
    const realKey = h.verifier.verifyKey.bind(h.verifier);
    for (const user_id of ['', 'u'.repeat(65)]) {
      h.verifier.verifyKey = async (req) => { const p = await realKey(req); return p && { ...p, user_id }; };
      const r = await h.call('sorterA', 'GET', '/scanner/me');
      expect(r.status, `len ${user_id.length}`).toBe(401); expect(r.json.code).toBe('api_key_invalid');
    }
  });
  test('requireRole is an allow-list: only sorter, team and admin get in (A&S, slice 2)', async () => {
    h = await setup();
    const realKey = h.verifier.verifyKey.bind(h.verifier);
    for (const role of ['pending', 'declined', 'partner', '', 'Admin']) {
      h.verifier.verifyKey = async (req) => { const p = await realKey(req); return p && ({ ...p, role } as typeof p); };
      const r = await h.call('admin', 'GET', '/scanner/batches');
      expect(r.status, `role "${role}"`).toBe(403); expect(r.json).toMatchObject({ code: 'forbidden', need: 'role' });
      // /me answers, but an unknown role reads as pending with no scopes, even with an admin key's scopes (C1).
      const me = await h.call('admin', 'GET', '/scanner/me');
      expect(me.status, `me role "${role}"`).toBe(200); expect(me.json.user.role).toBe('pending'); expect(me.json.key.scopes).toEqual([]);
    }
    for (const role of ['sorter', 'team', 'admin']) {
      h.verifier.verifyKey = async (req) => { const p = await realKey(req); return p && ({ ...p, role } as typeof p); };
      expect((await h.call('admin', 'GET', '/scanner/batches')).status, role).toBe(200);
      expect((await h.call('admin', 'GET', '/scanner/me')).json.user.role, role).toBe(role);
    }
  });
  test('the proposed tables refuse an empty or over-long user id (BETWEEN 1 AND 64, all 4 columns)', async () => {
    h = await setup();
    const at = '2026-11-28T00:00:00.000Z';
    const batch = (owner: string, by: string | null) => h!.db.prepare(`INSERT INTO scan_batches (id, owner_user_id, name, condition, status, processed_by, created_at, updated_at) VALUES (?, ?, 'N', 'U', 'open', ?, ?, ?)`).bind(`bat_${Math.random().toString(36).slice(2, 12)}`, owner, by, at, at).run();
    for (const bad of ['', 'u'.repeat(65)]) {
      await expect(batch(bad, null), `owner "${bad.length}"`).rejects.toThrow(/CHECK/);
      await expect(batch('usr_ok', bad), `processed_by "${bad.length}"`).rejects.toThrow(/CHECK/);
    }
    await expect(batch('u'.repeat(64), 'u'.repeat(64))).resolves.toBeTruthy();
    const sql = (await import('node:fs')).readFileSync(new URL('../proposed-schema/0001_scan_tables.sql', import.meta.url), 'utf8');
    expect(sql.match(/length\((owner_user_id|processed_by|user_id)\) BETWEEN 1 AND 64/g)).toHaveLength(4);
    expect(sql).not.toMatch(/length\((owner_user_id|processed_by|user_id)\) <= 64/);
  });
  test('the cookie path names the cookie user as the event author, like the key path', async () => {
    h = await setup();
    const b = await h.call('sorterA', 'POST', '/scanner/batches', { via: 'cookie', body: { condition: 'U' }, headers: SAME });
    const ev = await h.call('sorterA', 'GET', `/scanner/batches/${b.json.id}/events`, { via: 'cookie' });
    expect(ev.status).toBe(200); expect(ev.json.data[0].user_id).toBe('usr_sam_test');
  });
});
