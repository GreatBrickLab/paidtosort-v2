// A&S preview-only sign-in (src/platform/preview-auth.ts). Every key and secret here is random and made at test time;
// nothing real is in the repo. The app is the shipped createApp() with NO injected verifier.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Miniflare } from 'miniflare';
import { createApp, createPublicApp } from '../src/app';
import { SESSION_COOKIE } from '../src/platform/security';
import { PREVIEW_HOST_RE, ROLE_SCOPES, SESSION_TTL_S, SignInLimiter, parseKeys, previewConfig, signSession, timingSafeEqual } from '../src/platform/preview-auth';
import { loadSchema } from './helpers/people';

const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const PREVIEW = 'https://slice-4.pts-v2.pages.dev';
const ORIGIN = { origin: PREVIEW, 'sec-fetch-site': 'same-origin' };

const people = [
  { user_id: 'usr_prev_sorter1', name: 'Preview Sorter One', role: 'sorter' },
  { user_id: 'usr_prev_sorter2', name: 'Preview Sorter Two', role: 'sorter' },
  { user_id: 'usr_prev_admin', name: 'Preview Admin', role: 'admin' },
] as const;
const keys: string[] = people.map(() => `pts_test_${hex(32)}`);
let KEYS_JSON = '';
const SECRET = hex(32);
let mf: Miniflare; let db: D1Database;
let nowS = 1_800_000_000;
const logs: Record<string, unknown>[] = [];

beforeAll(async () => {
  KEYS_JSON = JSON.stringify(await Promise.all(people.map(async (p, i) => ({ sha256: await sha(keys[i]), ...p }))));
  mf = new Miniflare({ modules: true, script: 'export default { fetch() { return new Response(null) } }', d1Databases: ['DB'] });
  db = await mf.getD1Database('DB'); await loadSchema(db);
});
afterAll(() => mf?.dispose());

const goodEnv = () => ({ DB: db, AUTH_MODE: 'preview', PREVIEW_TEST_KEYS: KEYS_JSON, PREVIEW_SESSION_SECRET: SECRET });
const mk = (limiter = new SignInLimiter()) => createApp({ log: (l) => logs.push(l), previewAuth: { now: () => nowS, limiter }, testDirect: true });

async function req(app: ReturnType<typeof mk>, env: Record<string, unknown>, method: string, path: string, o: { host?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  const base = o.host ?? PREVIEW;
  const headers: Record<string, string> = { ...(o.headers ?? {}) };
  let body: string | undefined;
  if (o.body !== undefined) { body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body); headers['content-type'] ??= 'application/json'; }
  const res = await app.request(`${base}/api/v1${path}`, { method, headers, body }, env);
  const text = await res.text();
  let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, headers: res.headers, text, json };
}
const signIn = (app: ReturnType<typeof mk>, env: Record<string, unknown>, key: string, o: { host?: string; headers?: Record<string, string> } = {}) =>
  req(app, env, 'POST', '/auth/preview-sign-in', { host: o.host, headers: { ...(o.host ? { origin: o.host, 'sec-fetch-site': 'same-origin' } : ORIGIN), 'cf-connecting-ip': '203.0.113.9', ...(o.headers ?? {}) }, body: { key } });
const cookieFrom = (r: { headers: Headers }) => /^([^=]+)=([^;]*)/.exec(r.headers.get('set-cookie') ?? '')![2];
const me = (app: ReturnType<typeof mk>, env: Record<string, unknown>, o: { cookie?: string; key?: string; host?: string }) =>
  req(app, env, 'GET', '/scanner/me', { host: o.host, headers: { ...(o.cookie ? { cookie: `${SESSION_COOKIE}=${o.cookie}`, 'sec-fetch-site': 'same-origin' } : {}), ...(o.key ? { authorization: `Bearer ${o.key}` } : {}) } });
const isProblem = (r: { headers: Headers; json: any }, status: number, code: string) => {
  expect(r.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  expect(r.json).toMatchObject({ status, code }); expect(r.json.request_id).toMatch(/^req_/);
};

describe('role mapping: 2 sorters and 1 admin, by key and by cookie', () => {
  it('each key and each signed-in cookie maps to its own user, role and server-side scopes', async () => {
    const app = mk();
    for (const [i, p] of people.entries()) {
      const k = await me(app, goodEnv(), { key: keys[i] });
      expect(k.status, k.text).toBe(200);
      expect(k.json.user).toEqual({ id: p.user_id, name: p.name, role: p.role });
      expect(k.json.key.mode).toBe('test');
      expect([...k.json.key.scopes].sort()).toEqual([...ROLE_SCOPES[p.role]].sort());
      const s = await signIn(app, goodEnv(), keys[i]);
      expect(s.status, s.text).toBe(200);
      expect(s.json).toEqual({ user: { id: p.user_id, name: p.name, role: p.role }, expires_in_s: SESSION_TTL_S });
      const c = await me(app, goodEnv(), { cookie: cookieFrom(s) });
      expect(c.status, c.text).toBe(200);
      expect(c.json.user).toEqual({ id: p.user_id, name: p.name, role: p.role });
    }
  });
  it('sorters do not get admin scopes; the admin does', async () => {
    expect(ROLE_SCOPES.sorter).not.toContain('exports:create');
    expect(ROLE_SCOPES.admin).toEqual(expect.arrayContaining(['exports:create', 'batches:process', 'batches:read_all']));
  });
  it('a role change in the secret applies to an existing cookie (role is read from the secret, not the cookie)', async () => {
    const app = mk();
    const s = await signIn(app, goodEnv(), keys[0]);
    const promoted = JSON.stringify(JSON.parse(KEYS_JSON).map((e: any, i: number) => (i === 0 ? { ...e, role: 'admin' } : e)));
    const c = await me(app, { ...goodEnv(), PREVIEW_TEST_KEYS: promoted }, { cookie: cookieFrom(s) });
    expect(c.json.user.role).toBe('admin');
    expect(c.json.key.scopes).toContain('exports:create');
  });
  it('a key removed from the secret kills its cookie at once', async () => {
    const app = mk();
    const s = await signIn(app, goodEnv(), keys[1]);
    const without = JSON.stringify(JSON.parse(KEYS_JSON).filter((_: any, i: number) => i !== 1));
    const c = await me(app, { ...goodEnv(), PREVIEW_TEST_KEYS: without }, { cookie: cookieFrom(s) });
    isProblem(c, 401, 'session_invalid');
  });
});

describe('the cookie', () => {
  it('is HttpOnly, Secure, SameSite=Lax, Path=/, 8 h, Better Auth name, no Domain', async () => {
    const s = await signIn(mk(), goodEnv(), keys[0]);
    const sc = s.headers.get('set-cookie')!;
    expect(sc.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
    expect(SESSION_COOKIE).toBe('__Secure-better-auth.session_token');
    const attrs = sc.split(';').slice(1).map((x) => x.trim());
    expect(attrs).toEqual(expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', `Max-Age=${8 * 3600}`]));
    expect(sc).not.toMatch(/domain=/i);
    expect(sc).not.toContain(keys[0]);
    expect(s.text).not.toContain(keys[0]);
    expect(s.headers.get('cache-control')).toMatch(/no-store/);
  });
  it('carries no name, role, scopes or key; only a version, a key-hash id and times', async () => {
    const s = await signIn(mk(), goodEnv(), keys[2]);
    const payload = JSON.parse(Buffer.from(cookieFrom(s).split('.')[0], 'base64url').toString());
    expect(Object.keys(payload).sort()).toEqual(['exp', 'iat', 'kid', 'v']);
    expect(payload.exp - payload.iat).toBe(SESSION_TTL_S);
  });
});

describe('tampering', () => {
  it('every changed, swapped, truncated or foreign-signed cookie is 401 session_invalid', async () => {
    const app = mk();
    const a = cookieFrom(await signIn(app, goodEnv(), keys[0]));
    const b = cookieFrom(await signIn(app, goodEnv(), keys[2]));
    const [pa, ma] = a.split('.'); const [pb, mb] = b.split('.');
    const flip = (s: string, i: number) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
    const payload = JSON.parse(Buffer.from(pa, 'base64url').toString());
    const forged = Buffer.from(JSON.stringify({ ...payload, exp: payload.exp + 3600, iat: payload.iat + 3600 })).toString('base64url');
    const cfgOther = previewConfig({ ...goodEnv(), PREVIEW_SESSION_SECRET: hex(32) }, PREVIEW)!;
    const otherSecret = await signSession(cfgOther, cfgOther.entries[0] as never, nowS);
    const bad = [`${pa}.${flip(ma, 5)}`, `${flip(pa, 3)}.${ma}`, `${pb}.${ma}`, `${pa}.${mb}`, `${forged}.${ma}`, `${pa}.`, pa, `${pa}.${ma}x`,
      `${pa}.${ma}.${ma}`, otherSecret, 'x'.repeat(600), `${Buffer.from('{"v":1}').toString('base64url')}.${ma}`];
    for (const c of bad) isProblem(await me(app, goodEnv(), { cookie: c }), 401, 'session_invalid');
  });
});

describe('expiry', () => {
  it('works until 8 h, then is refused; a cookie dated in the future is refused', async () => {
    const app = mk();
    const t0 = nowS;
    const c = cookieFrom(await signIn(app, goodEnv(), keys[0]));
    try {
      nowS = t0 + SESSION_TTL_S - 1; expect((await me(app, goodEnv(), { cookie: c })).status).toBe(200);
      nowS = t0 + SESSION_TTL_S; isProblem(await me(app, goodEnv(), { cookie: c }), 401, 'session_invalid');
      nowS = t0 + 30 * 24 * 3600; isProblem(await me(app, goodEnv(), { cookie: c }), 401, 'session_invalid');
      nowS = t0 + 3600; const future = cookieFrom(await signIn(app, goodEnv(), keys[0]));
      nowS = t0; isProblem(await me(app, goodEnv(), { cookie: future }), 401, 'session_invalid');
    } finally { nowS = t0; }
  });
});

describe('production refuses every request (fail closed)', () => {
  const cases: [string, () => Record<string, unknown>, string?][] = [
    ['flag missing', () => ({ ...goodEnv(), AUTH_MODE: undefined })],
    ['flag is "production"', () => ({ ...goodEnv(), AUTH_MODE: 'production' })],
    ['flag is "Preview" (exact match only)', () => ({ ...goodEnv(), AUTH_MODE: 'Preview' })],
    ['PREVIEW_TEST_KEYS missing', () => ({ ...goodEnv(), PREVIEW_TEST_KEYS: undefined })],
    ['PREVIEW_SESSION_SECRET missing', () => ({ ...goodEnv(), PREVIEW_SESSION_SECRET: undefined })],
    ['both secrets missing', () => ({ DB: db, AUTH_MODE: 'preview' })],
    ['session secret too short', () => ({ ...goodEnv(), PREVIEW_SESSION_SECRET: 'short' })],
    ['keys secret not valid JSON', () => ({ ...goodEnv(), PREVIEW_TEST_KEYS: '{not json' })],
    ['production custom host', goodEnv, 'https://v2.paidtosort.com'],
    ['production pages.dev alias', goodEnv, 'https://pts-v2.pages.dev'],
    ['main site', goodEnv, 'https://paidtosort.com'],
    ['look-alike host', goodEnv, 'https://slice-4.pts-v2.pages.dev.evil.example'],
    ['other project preview', goodEnv, 'https://slice-4.pts-staff.pages.dev'],
    ['nested label', goodEnv, 'https://a.b.pts-v2.pages.dev'],
  ];
  it.each(cases)('%s: sign-in 404, sign-out 404, key 401, a valid preview cookie 401', async (_n, env, host) => {
    const app = mk();
    const goodCookie = cookieFrom(await signIn(app, goodEnv(), keys[0]));
    const h = host ?? PREVIEW;
    const si = await signIn(app, env(), keys[0], { host: h });
    isProblem(si, 404, 'not_found'); expect(si.headers.get('set-cookie')).toBeNull();
    isProblem(await req(app, env(), 'POST', '/auth/sign-out', { host: h, headers: { origin: h, 'sec-fetch-site': 'same-origin' } }), 404, 'not_found');
    for (const k of keys) isProblem(await me(app, env(), { key: k, host: h }), 401, 'api_key_invalid');
    isProblem(await me(app, env(), { cookie: goodCookie, host: h }), 401, 'session_invalid');
  });
  it('the shipped app with no env at all refuses everything', async () => {
    const app = createApp({ log: () => {}, testDirect: true });
    isProblem(await req(app, { DB: db }, 'POST', '/auth/preview-sign-in', { headers: ORIGIN, body: { key: keys[0] } }), 404, 'not_found');
    isProblem(await me(app, { DB: db }, { key: keys[0] }), 401, 'api_key_invalid');
  });
  it('a declined or unknown role in the secret disables preview auth entirely', async () => {
    for (const role of ['declined', 'partner', '', 'ADMIN', 'Pending']) {
      const bad = JSON.stringify(JSON.parse(KEYS_JSON).map((e: any, i: number) => (i === 0 ? { ...e, role } : e)));
      expect(parseKeys(bad)).toBeNull();
      isProblem(await me(mk(), { ...goodEnv(), PREVIEW_TEST_KEYS: bad }, { key: keys[1] }), 401, 'api_key_invalid');
    }
  });
  it('bad entries (duplicate hash or user, bad user id, bad hash) disable preview auth entirely', async () => {
    const base = JSON.parse(KEYS_JSON);
    for (const list of [[base[0], base[0]], [base[0], { ...base[1], user_id: base[0].user_id }], [{ ...base[0], user_id: '' }],
      [{ ...base[0], user_id: 'u'.repeat(65) }], [{ ...base[0], sha256: 'ABC' }], [], [{ ...base[0], role: undefined }]])
      expect(parseKeys(JSON.stringify(list))).toBeNull();
  });
  it('the preview host pattern', () => {
    for (const h of ['slice-4.pts-v2.pages.dev', 'a1b2c3d4.pts-v2.pages.dev', 'main.pts-v2.pages.dev']) expect(PREVIEW_HOST_RE.test(h)).toBe(true);
    for (const h of ['pts-v2.pages.dev', 'v2.paidtosort.com', '-x.pts-v2.pages.dev', 'x.pts-v2.pages.dev.', 'x_y.pts-v2.pages.dev', 'x.pts-v2xpages.dev']) expect(PREVIEW_HOST_RE.test(h)).toBe(false);
  });
});

describe('sign-in route', () => {
  it('a wrong, malformed or empty key is 401/400 problem+json and sets no cookie', async () => {
    const app = mk();
    const wrong = await signIn(app, goodEnv(), `pts_test_${hex(32)}`);
    isProblem(wrong, 401, 'api_key_invalid'); expect(wrong.headers.get('set-cookie')).toBeNull();
    isProblem(await signIn(app, goodEnv(), keys[0].toUpperCase()), 401, 'api_key_invalid');
    isProblem(await signIn(app, goodEnv(), keys[0].slice(0, -1)), 401, 'api_key_invalid');
    isProblem(await signIn(app, goodEnv(), ''), 401, 'api_key_invalid');
    const bad = (body: string, ct = 'application/json') => req(app, goodEnv(), 'POST', '/auth/preview-sign-in', { headers: { ...ORIGIN, 'content-type': ct }, body });
    isProblem(await bad('not json'), 400, 'invalid_request');
    isProblem(await bad(JSON.stringify({ key: 5 })), 400, 'invalid_request');
    isProblem(await bad(JSON.stringify({ key: keys[0], role: 'admin' })), 400, 'invalid_request');
    isProblem(await bad(JSON.stringify([keys[0]])), 400, 'invalid_request');
    isProblem(await bad(`key=${keys[0]}`, 'application/x-www-form-urlencoded'), 400, 'invalid_request');
    isProblem(await bad(JSON.stringify({ key: 'x'.repeat(2000) })), 413, 'body_too_large');
  });
  it('refuses cross-site and Origin-less calls (403), and a key in Authorization (400)', async () => {
    const app = mk();
    isProblem(await signIn(app, goodEnv(), keys[0], { headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } }), 403, 'cross_origin_refused');
    isProblem(await signIn(app, goodEnv(), keys[0], { headers: { origin: 'https://other.pts-v2.pages.dev', 'sec-fetch-site': 'same-site' } }), 403, 'cross_origin_refused');
    isProblem(await req(app, goodEnv(), 'POST', '/auth/preview-sign-in', { body: { key: keys[0] } }), 403, 'cross_origin_refused');
    isProblem(await signIn(app, goodEnv(), keys[0], { headers: { authorization: `Bearer ${keys[0]}` } }), 400, 'invalid_request');
  });
  it('rate limit: 10 tries a minute per IP, then 429 with Retry-After; good and bad tries both count', async () => {
    const app = mk(new SignInLimiter(10, 60));
    const t0 = nowS;
    try {
      for (let i = 0; i < 9; i++) expect((await signIn(app, goodEnv(), `pts_test_${hex(32)}`)).status).toBe(401);
      expect((await signIn(app, goodEnv(), keys[0])).status).toBe(200);
      const r = await signIn(app, goodEnv(), keys[0]);
      isProblem(r, 429, 'rate_limited'); expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0); expect(r.headers.get('set-cookie')).toBeNull();
      expect((await signIn(app, goodEnv(), keys[0], { headers: { 'cf-connecting-ip': '198.51.100.7' } })).status).toBe(200); // other IP
      nowS = t0 + 61; expect((await signIn(app, goodEnv(), keys[0])).status).toBe(200);
    } finally { nowS = t0; }
  });
  it('global cap across IPs', () => {
    const l = new SignInLimiter(10, 3);
    expect([l.take('a', 0), l.take('b', 1), l.take('c', 2)]).toEqual([null, null, null]);
    expect(l.take('d', 3)).toBeGreaterThan(0);
  });
});

describe('sign-out', () => {
  it('clears the cookie (same attributes, Max-Age=0); same-origin only', async () => {
    const app = mk();
    const c = cookieFrom(await signIn(app, goodEnv(), keys[0]));
    const r = await req(app, goodEnv(), 'POST', '/auth/sign-out', { headers: { ...ORIGIN, cookie: `${SESSION_COOKIE}=${c}` } });
    expect(r.status).toBe(204);
    const sc = r.headers.get('set-cookie')!;
    expect(sc.startsWith(`${SESSION_COOKIE}=;`)).toBe(true);
    expect(sc.split(';').map((x) => x.trim())).toEqual(expect.arrayContaining(['Max-Age=0', 'Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax']));
    isProblem(await req(app, goodEnv(), 'POST', '/auth/sign-out', { headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } }), 403, 'cross_origin_refused');
  });
});

describe('the credential rules still hold with the real verifier', () => {
  it('cookie + key on one request is 400; cross-site cookie read is 403; neither is 401', async () => {
    const app = mk();
    const c = cookieFrom(await signIn(app, goodEnv(), keys[0]));
    isProblem(await req(app, goodEnv(), 'GET', '/scanner/me', { headers: { cookie: `${SESSION_COOKIE}=${c}`, authorization: `Bearer ${keys[0]}` } }), 400, 'ambiguous_credentials');
    isProblem(await req(app, goodEnv(), 'GET', '/scanner/me', { headers: { cookie: `${SESSION_COOKIE}=${c}`, 'sec-fetch-site': 'cross-site' } }), 403, 'cross_origin_refused');
    isProblem(await req(app, goodEnv(), 'GET', '/scanner/me'), 401, 'unauthenticated');
  });
  it('logs never hold a key, a cookie value or a secret', async () => {
    const app = mk();
    const c = cookieFrom(await signIn(app, goodEnv(), keys[0]));
    await me(app, goodEnv(), { cookie: c }); await me(app, goodEnv(), { key: keys[1] });
    const all = JSON.stringify(logs);
    for (const s of [...keys, c, SECRET]) expect(all).not.toContain(s);
  });
  it('timingSafeEqual', () => {
    const a = new Uint8Array([1, 2, 3]);
    expect(timingSafeEqual(a, new Uint8Array([1, 2, 3]))).toBe(true);
    expect(timingSafeEqual(a, new Uint8Array([1, 2, 4]))).toBe(false);
    expect(timingSafeEqual(a, new Uint8Array([1, 2]))).toBe(false);
  });
});

describe('pending role and optional store_id (Web Boss, Nov 30)', () => {
  const extra = [`pts_test_${hex(32)}`, `pts_test_${hex(32)}`, `pts_test_${hex(32)}`];
  let ENV2: Record<string, unknown>;
  beforeAll(async () => {
    const list = [...JSON.parse(KEYS_JSON),
      { sha256: await sha(extra[0]), user_id: 'usr_prev_pending', name: 'Preview Pending', role: 'pending' },
      { sha256: await sha(extra[1]), user_id: 'usr_prev_storeb', name: 'Preview Store B Team', role: 'team', store_id: 'sto_fixturestoreb' },
      { sha256: await sha(extra[2]), user_id: 'usr_prev_storeg', name: 'Preview GBL Sorter', role: 'sorter', store_id: 'sto_greatbricklab' }];
    ENV2 = { ...goodEnv(), PREVIEW_TEST_KEYS: JSON.stringify(list) };
  });
  it('existing entries (no store_id) still parse and sign in unchanged', async () => {
    expect(parseKeys(KEYS_JSON)!.map((e) => e.store_id)).toEqual([null, null, null]);
    const k = await me(mk(), ENV2, { key: keys[0] });
    expect(k.status).toBe(200); expect(k.json.user.role).toBe('sorter');
  });
  it('pending: signs in (key or cookie) with no scopes; /me says pending (A&S C1), every other scanner route answers 403 need role', async () => {
    const e = parseKeys(ENV2.PREVIEW_TEST_KEYS as string)!.find((x) => x.user_id === 'usr_prev_pending')!;
    expect(e.role).toBe('pending'); expect(ROLE_SCOPES.pending).toEqual([]);
    const s = await signIn(mk(), ENV2, extra[0]);
    expect(s.status).toBe(200);
    expect(s.json.user).toEqual({ id: 'usr_prev_pending', name: 'Preview Pending', role: 'pending' });
    const byCookie = await me(mk(), ENV2, { cookie: cookieFrom(s) });
    expect(byCookie.status).toBe(200); expect(byCookie.json.user.role).toBe('pending'); expect(byCookie.json.key.scopes).toEqual([]);
    const byKey = await me(mk(), ENV2, { key: extra[0] });
    expect(byKey.status).toBe(200); expect(byKey.json.user.role).toBe('pending'); expect(byKey.json.store_known).toBe(true);
    const st = await req(mk(), ENV2, 'GET', '/scanner/store', { headers: { authorization: `Bearer ${extra[0]}` } });
    isProblem(st, 403, 'forbidden'); expect(st.json.need).toBe('role');
    isProblem(await req(mk(), ENV2, 'GET', '/scanner/batches', { headers: { authorization: `Bearer ${extra[0]}` } }), 403, 'forbidden');
  });
  it('store_id: carried to the principal; a known store is served, an unknown one fails closed (403 need store)', async () => {
    const parsed = parseKeys(ENV2.PREVIEW_TEST_KEYS as string)!;
    expect(parsed.find((x) => x.user_id === 'usr_prev_storeb')!.store_id).toBe('sto_fixturestoreb');
    const g = await req(mk(), ENV2, 'GET', '/scanner/store', { headers: { authorization: `Bearer ${extra[2]}` } });
    expect(g.status).toBe(200); expect(g.json.id).toBe('sto_greatbricklab');
    const b = await req(mk(), ENV2, 'GET', '/scanner/store', { headers: { authorization: `Bearer ${extra[1]}` } });
    isProblem(b, 403, 'forbidden'); expect(b.json.need).toBe('store');
    // /me still answers that account, with store_known false (A&S C1), and the role it really has
    const bm = await me(mk(), ENV2, { key: extra[1] });
    expect(bm.status).toBe(200); expect(bm.json.store_known).toBe(false); expect(bm.json.user.role).not.toBe('pending');
    // by cookie too: the store comes from the secret entry, never from the cookie or the request
    const s = await signIn(mk(), ENV2, extra[1]);
    const bc = await req(mk(), ENV2, 'GET', '/scanner/store?store_id=sto_greatbricklab', { headers: { cookie: `${SESSION_COOKIE}=${cookieFrom(s)}`, 'sec-fetch-site': 'same-origin' } });
    isProblem(bc, 403, 'forbidden'); expect(bc.json.need).toBe('store');
  });
  it('a bad store_id disables preview auth entirely (fail closed)', async () => {
    const base = JSON.parse(KEYS_JSON);
    for (const store_id of ['', 'gbl', 'sto_UPPERCASE00', 'sto_short', `sto_${'a'.repeat(33)}`, 42, null, ['sto_greatbricklab']])
      expect(parseKeys(JSON.stringify([{ ...base[0], store_id }, base[1]])), String(store_id)).toBeNull();
  });
});


// C9 (platform job P): the shipped app is the public edge over createApp. Preview sign-in keeps working through it:
// the auth routes pass through as they are, the session cookie signs the caller in to the public /scanner/ API, and a
// signed-out or bad cookie is the one public 403 (no 401, no WWW-Authenticate). The client half is
// public/scanner/js/pages/sign-in.js (host check first) and web/tests/e2e/sign-in.spec.js.
describe('C9: preview sign-in through the public app (createPublicApp)', () => {
  const NOT_AUTH = '{"detail":"Authentication credentials were not provided."}';
  const pub = (limiter = new SignInLimiter()) => createPublicApp({ log: (l) => logs.push(l), previewAuth: { now: () => nowS, limiter } }) as unknown as ReturnType<typeof mk>;
  const meP = (app: ReturnType<typeof mk>, env: Record<string, unknown>, cookie?: string, o: { host?: string } = {}) =>
    req(app, env, 'GET', '/scanner/me/', { host: o.host, headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}`, 'sec-fetch-site': 'same-origin' } : {} });
  it('sign-in passes through; the cookie answers GET /scanner/me/ in the public shape (UPPER role, preview key id)', async () => {
    const app = pub();
    for (const [i, p] of people.entries()) {
      const s = await signIn(app, goodEnv(), keys[i]);
      expect(s.status, s.text).toBe(200); expect(s.json.user).toEqual({ id: p.user_id, name: p.name, role: p.role });
      const m = await meP(app, goodEnv(), cookieFrom(s));
      expect(m.status, m.text).toBe(200);
      expect(m.json.user).toEqual({ id: p.user_id, name: p.name, role: p.role.toUpperCase() });
      expect(m.json.key).toMatchObject({ id: expect.stringMatching(/^kid_[0-9a-f]{12}$/), mode: 'test' });
      expect(m.json.key.id).toBe(`kid_${(await sha(keys[i])).slice(0, 12)}`); // the preview-only exception, unchanged
      expect(Object.keys(m.json).sort()).toEqual(['key', 'storeKnown', 'user']);
    }
  });
  it('no cookie, a tampered cookie or a key removed from the secret: the public 403, JSON, no WWW-Authenticate', async () => {
    const app = pub();
    const s = await signIn(app, goodEnv(), keys[1]);
    const without = JSON.stringify(JSON.parse(KEYS_JSON).filter((_: any, i: number) => i !== 1));
    for (const r of [await meP(app, goodEnv()), await meP(app, goodEnv(), `${cookieFrom(s)}x`), await meP(app, { ...goodEnv(), PREVIEW_TEST_KEYS: without }, cookieFrom(s))]) {
      expect(r.status).toBe(403); expect(r.text).toBe(NOT_AUTH);
      expect(r.headers.get('content-type')).toBe('application/json'); expect(r.headers.get('www-authenticate')).toBeNull();
    }
  });
  it('the auth routes keep their own answers (a wrong key is still the sign-in 401), and the old path is a 404', async () => {
    const app = pub();
    const wrong = await signIn(app, goodEnv(), `pts_test_${hex(32)}`);
    isProblem(wrong, 401, 'api_key_invalid');
    expect(wrong.headers.get('www-authenticate'), 'the preview wrong-key 401 sends no WWW-Authenticate').toBeNull();
    const s = await signIn(app, goodEnv(), keys[0]);
    expect((await req(app, goodEnv(), 'GET', '/scanner/me', { headers: { cookie: `${SESSION_COOKIE}=${cookieFrom(s)}` } })).status).toBe(404);
    const out = await req(app, goodEnv(), 'POST', '/auth/sign-out', { headers: { ...ORIGIN, cookie: `${SESSION_COOKIE}=${cookieFrom(s)}` } });
    expect(out.status).toBe(204); expect(out.headers.get('set-cookie')).toMatch(/Max-Age=0/);
  });
  it('off a preview host, or in production mode, sign-in is not there and /me/ is the public 403', async () => {
    const app = pub();
    expect((await signIn(app, goodEnv(), keys[0], { host: 'https://pts-v2.pages.dev' })).status).toBe(404);
    expect((await signIn(app, { ...goodEnv(), AUTH_MODE: 'production' }, keys[0])).status).toBe(404);
    expect((await meP(app, { ...goodEnv(), AUTH_MODE: 'production' })).text).toBe(NOT_AUTH);
  });
  it('N13: off preview, and for an auth path that does not exist, /api/v1/auth/* is the same C5 JSON 404 as any unrouted path', async () => {
    const app = pub();
    const offHost = 'https://pts-v2.pages.dev';
    const answers = [
      await signIn(app, goodEnv(), keys[0], { host: offHost }),
      await req(app, goodEnv(), 'POST', '/auth/sign-out', { host: offHost, headers: { origin: offHost, 'sec-fetch-site': 'same-origin' } }),
      await signIn(app, { ...goodEnv(), AUTH_MODE: 'production' }, keys[0]),
      await req(app, goodEnv(), 'GET', '/auth/nope'),
      await req(app, goodEnv(), 'GET', '/nope'),
    ];
    for (const r of answers) {
      expect(r.status).toBe(404); expect(r.text).toBe('{"detail":"Not found."}');
      expect(r.headers.get('content-type')).toBe('application/json'); expect(r.headers.get('x-request-id')).toMatch(/^req_/);
      expect(r.headers.get('cache-control')).toBe('private, no-store'); expect(r.headers.get('set-cookie')).toBeNull();
    }
    expect(answers[0].text).not.toMatch(/No such API route/);
  });
  // L9 (A&S, #66 at de9e6ce): the internal header guards (two credentials, cross-site cookie) must not answer for a route that
  // is not there. Off preview the edge gives the C5 404 first; on preview those guards still answer, unchanged.
  const twoCreds = (host: string, cookie: string) => ({ origin: host, 'sec-fetch-site': 'same-origin', authorization: `Api-Key pts_test_${hex(32)}`, cookie: `${SESSION_COOKIE}=${cookie}` });
  const crossSite = (cookie: string) => ({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', cookie: `${SESSION_COOKIE}=${cookie}` });
  const l9Calls = (app: ReturnType<typeof mk>, env: Record<string, unknown>, host: string, cookie: string) => Promise.all([
    req(app, env, 'POST', '/auth/preview-sign-in', { host, headers: twoCreds(host, cookie), body: { key: keys[0] } }),
    req(app, env, 'POST', '/auth/sign-out', { host, headers: twoCreds(host, cookie) }),
    req(app, env, 'POST', '/auth/preview-sign-in', { host, headers: crossSite(cookie), body: { key: keys[0] } }),
    req(app, env, 'POST', '/auth/sign-out', { host, headers: crossSite(cookie) }),
  ]);
  it('L9: off preview, two credentials or a cross-site cookie POST on /api/v1/auth/* is the C5 JSON 404, not the internal 400/403', async () => {
    const app = pub();
    const cookie = cookieFrom(await signIn(app, goodEnv(), keys[0]));
    for (const [what, env, host] of [['main host', goodEnv(), 'https://pts-v2.pages.dev'], ['production mode', { ...goodEnv(), AUTH_MODE: 'production' }, PREVIEW], ['no secrets', {}, PREVIEW]] as const) {
      for (const [i, r] of (await l9Calls(app, env as Record<string, unknown>, host, cookie)).entries()) {
        expect(r.status, `${what} #${i}`).toBe(404); expect(r.text, `${what} #${i}`).toBe('{"detail":"Not found."}');
        expect(r.headers.get('content-type')).toBe('application/json'); expect(r.headers.get('x-request-id')).toMatch(/^req_/);
        expect(r.headers.get('cache-control')).toBe('private, no-store'); expect(r.headers.get('set-cookie')).toBeNull();
      }
    }
  });
  it('L9: on preview the same requests keep their existing answers (the ambiguous 400, the cross-site 403)', async () => {
    const app = pub();
    const cookie = cookieFrom(await signIn(app, goodEnv(), keys[0]));
    const [a, b, c, d] = await l9Calls(app, goodEnv(), PREVIEW, cookie);
    for (const r of [a, b]) isProblem(r, 400, 'ambiguous_credentials');
    for (const r of [c, d]) isProblem(r, 403, 'cross_origin_refused');
  });
});
