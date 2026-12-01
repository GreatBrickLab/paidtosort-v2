// Locks the fixes from the A&S review (M1, M1b, G1–G8, Nov 24 12:17 PM CT) and the Web Boss review (12:19 PM CT).
import { pickCatalog, pickRecognizer } from '../src/app';
import { pagesLog } from '../src/pages';
import { BrickognizeRecognizer } from '../src/scanner/adapters/recognizer';
import { SampleRecognizer, sampleAnswer } from '../src/scanner/adapters/sample-recognizer';
import { jpegHeader } from '../src/scanner/crop';
import fixtureCatalog from '../fixtures/catalog.json';
import { FixtureCatalog } from '../src/scanner/adapters/catalog';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { SESSION_COOKIE } from '../src/platform/security';
import { ID_LIMITS, MAX_JSON_BODY_BYTES } from '../src/scanner/limits';
import { type H, SPEC, addCard, batchWithDrawer, cardForm, conforms, setup } from './helpers/harness';

const SESSION = `${SESSION_COOKIE}=sess-test-value`;
const CF_ACCESS = 'CF_Authorization=edge-gate-jwt; __cf_bm=abc';
let h: H | null = null;
afterEach(async () => { await h?.close(); h = null; });

/** A body of `total` bytes streamed in 64 KB chunks with no Content-Length; `pulled()` says how much was read. */
function stream(total: number) {
  let sent = 0; const chunk = new Uint8Array(64 * 1024).fill(120);
  const s = new ReadableStream<Uint8Array>({
    pull(ctl) { if (sent >= total) return ctl.close(); const n = Math.min(chunk.byteLength, total - sent); sent += n; ctl.enqueue(chunk.slice(0, n)); },
  });
  return { body: s, pulled: () => sent };
}
const MB = 1024 * 1024;

/** Stands in for the outside namer: answers calls to api.brickognize.com and records exactly what was sent. */
function fakeNamer(answer: () => Response) {
  const before = globalThis.fetch;
  const calls: { url: string; body: FormData | null; headers: [string, string][] }[] = [];
  globalThis.fetch = (async (...a: Parameters<typeof fetch>) => {
    const url = typeof a[0] === 'string' ? a[0] : a[0] instanceof URL ? a[0].href : a[0].url;
    if (new URL(url).hostname !== 'api.brickognize.com') return before(...a);
    const init = a[1] ?? {};
    calls.push({ url, body: init.body instanceof FormData ? init.body : null, headers: [...new Headers(init.headers).entries()] });
    return answer();
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = before; } };
}

describe('M1: auth runs before anything reads the body', () => {
  test('signed-out 5 MB streamed POST (no Content-Length) → 401, body not read', async () => {
    h = await setup();
    for (const path of ['/scanner/batches', '/scanner/batches/bat_xxxxxxxxxxxxxxxx/cards', '/scanner/batches/bat_xxxxxxxxxxxxxxxx/events']) {
      const s = stream(5 * MB);
      const r = await h.call(null, 'POST', path, { raw: s.body, headers: { 'content-type': 'application/octet-stream' } });
      expect(r.status, path).toBe(401); expect(r.json.code).toBe('unauthenticated');
      expect(s.pulled(), path).toBeLessThan(MB);
    }
  });
  test('signed-out image / multipart content-types → 401, not 415', async () => {
    h = await setup();
    for (const ct of ['image/jpeg', 'multipart/form-data; boundary=x']) {
      const r = await h.call(null, 'POST', '/scanner/batches', { raw: 'x', headers: { 'content-type': ct } });
      expect(r.status).toBe(401);
    }
  });
});

describe('G1: the size cap counts streamed bytes, not Content-Length', () => {
  test('JSON route: streamed body over 256 KB with no Content-Length → 413 body_too_large, reading stops at the cap', async () => {
    h = await setup();
    const s = stream(2 * MB);
    const r = conforms(await h.call('sorterA', 'POST', '/scanner/batches', { raw: s.body, headers: { 'content-type': 'application/json' } }), 'POST', '/scanner/batches');
    expect(r.status).toBe(413); expect(r.json).toMatchObject({ code: 'body_too_large', limit_bytes: MAX_JSON_BODY_BYTES });
    expect(s.pulled()).toBeLessThanOrEqual(MAX_JSON_BODY_BYTES + 128 * 1024);
  });
  test('naming route: streamed body over 400 KB with no Content-Length → 413 before parsing, namer not called', async () => {
    h = await setup();
    const { batch } = await batchWithDrawer(h);
    const s = stream(3 * MB);
    const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { raw: s.body, headers: { 'content-type': 'multipart/form-data; boundary=zzz' } });
    expect(r.status).toBe(413); expect(r.json).toMatchObject({ code: 'body_too_large', limit_bytes: ID_LIMITS.maxIdBodyBytes });
    expect(s.pulled()).toBeLessThanOrEqual(ID_LIMITS.maxIdBodyBytes + 128 * 1024);
    expect(h.recognizer.calls).toBe(0);
  });
  test('a body under the cap still works after being counted (re-buffered for the parsers)', async () => {
    h = await setup();
    const r = await h.call('sorterA', 'POST', '/scanner/batches', { body: { condition: 'U', note: 'x'.repeat(400) } });
    expect(r.status).toBe(201);
  });
});

describe('G2: atomic reservation before the recognizer, failed calls count, shared cap', () => {
  test('6 concurrent namings with a cap of 3 → exactly 3 recognizer calls', async () => {
    h = await setup({ perMinute: 3 });
    const { batch } = await batchWithDrawer(h);
    const rs = await Promise.all(Array.from({ length: 6 }, () => addCard(h!, batch.id)));
    const limited = rs.filter((r) => r.status === 429);
    expect(h.recognizer.calls).toBe(3);
    expect(limited.length).toBeGreaterThanOrEqual(3);
    for (const r of limited) expect(r.json.code).toBe('rate_limited');
    const rows = await h.db.prepare('SELECT COUNT(*) AS n FROM scan_identify_calls').first<{ n: number }>();
    expect(rows!.n).toBe(3);
  });
  test('failed recognizer calls still use up the cap', async () => {
    h = await setup({ perMinute: 2 });
    const { batch } = await batchWithDrawer(h);
    expect((await addCard(h, batch.id, 'error')).status).toBe(502);
    expect((await addCard(h, batch.id, 'timeout')).status).toBe(504);
    const r = await addCard(h, batch.id);
    expect(r.status).toBe(429); expect(r.json.limit).toBe('minute'); expect(h.recognizer.calls).toBe(2);
  });
  test('shared (all-sorters) hourly cap → 429 limit global_hourly with Retry-After', async () => {
    h = await setup({ globalPerHour: 2 });
    const a = await batchWithDrawer(h, 'sorterA'); const b = await batchWithDrawer(h, 'sorterB');
    expect((await addCard(h, a.batch.id)).status).toBe(201);
    expect((await addCard(h, b.batch.id, '', {}, 'sorterB')).status).toBe(201);
    const r = await addCard(h, b.batch.id, '', {}, 'sorterB');
    expect(r.status).toBe(429); expect(r.json.limit).toBe('global_hourly'); expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('G3: only our session cookie counts as a cookie credential', () => {
  test('edge access-gate cookies + API key → treated as a key call (works), on naming and other routes', async () => {
    h = await setup();
    const { batch } = await batchWithDrawer(h);
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}), headers: { cookie: CF_ACCESS } })).status).toBe(201);
    expect((await h.call('sorterA', 'GET', '/scanner/me', { headers: { cookie: CF_ACCESS, origin: 'https://evil.example' } })).status).toBe(200);
    expect((await h.call('sorterA', 'PATCH', `/scanner/batches/${batch.id}`, { body: { note: 'x' }, headers: { cookie: CF_ACCESS, origin: 'https://evil.example' } })).status).toBe(200);
  });
  test('a cookie whose name only contains the session name is ignored', async () => {
    h = await setup();
    const r = await h.call('sorterA', 'GET', '/scanner/me', { headers: { cookie: `x${SESSION_COOKIE}=v; ${SESSION_COOKIE}x=v` } });
    expect(r.status).toBe(200);
  });
});

describe('G4: session cookie + API key is refused on every route', () => {
  test.each([
    ['GET', '/scanner/me'], ['GET', '/scanner/batches'], ['POST', '/scanner/batches'], ['GET', '/scanner/openapi.json'], ['GET', '/scanner/finds?type=held'],
  ])('%s %s → 400 ambiguous_credentials', async (method, path) => {
    h = await setup();
    const r = conforms(await h.call('admin', method, path, { body: method === 'POST' ? { condition: 'U' } : undefined, headers: { cookie: SESSION } }), method, path.split('?')[0]);
    expect(r.status).toBe(400); expect(r.json.code).toBe('ambiguous_credentials');
  });
});

describe('G5: cookie-auth writes must prove same-origin', () => {
  test('session cookie write with neither Origin nor Sec-Fetch-Site → 403 cross_origin_refused', async () => {
    h = await setup();
    const r = await h.call(null, 'POST', '/scanner/batches', { body: { condition: 'U' }, headers: { cookie: SESSION } });
    expect(r.status).toBe(403); expect(r.json.code).toBe('cross_origin_refused');
  });
  test('Sec-Fetch-Site: same-site (sibling subdomain) → 403', async () => {
    h = await setup();
    expect((await h.call(null, 'POST', '/scanner/batches', { body: { condition: 'U' }, headers: { cookie: SESSION, 'sec-fetch-site': 'same-site' } })).status).toBe(403);
  });
  test('same-origin proof passes the guard (then the session verifier decides: 401 session_invalid for an unknown session)', async () => {
    h = await setup();
    for (const extra of [{ origin: 'http://localhost' }, { 'sec-fetch-site': 'same-origin' }] as Record<string, string>[]) {
      const r = await h.call(null, 'POST', '/scanner/batches', { body: { condition: 'U' }, headers: { cookie: SESSION, ...extra } });
      expect(r.status).toBe(401); expect(r.json.code).toBe('session_invalid');
    }
  });
});

describe('G6 + Web Boss #2: shipped defaults are fail-closed, fakes only via test injection', () => {
  test('createApp() with nothing injected: every key is refused (401)', async () => {
    h = await setup({ defaults: true });
    for (const who of ['admin', 'sorterA'] as const) {
      const r = await h.call(who, 'GET', '/scanner/me', { host: 'localhost' });
      expect(r.status).toBe(401); expect(r.json.code).toBe('api_key_invalid');
    }
  });
  test('no recognizer injected → 503 recognizer_not_configured, nothing saved, no slot used, on any host', async () => {
    h = await setup({ defaultRecognizer: true });
    const { batch } = await batchWithDrawer(h);
    for (const host of [undefined, 'v2.example.test']) {
      const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}), host });
      expect(r.status).toBe(503); expect(r.json.code).toBe('recognizer_not_configured');
    }
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards`)).json.data).toHaveLength(0);
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM scan_identify_calls').first<{ n: number }>())!.n).toBe(0);
  });
  test('LOCK catalog-gate: the fixture catalog loads only on a preview host with AUTH_MODE=preview; production gets a not-configured catalog', () => {
    const off = (env: Parameters<typeof pickCatalog>[0], url: string) => (pickCatalog(env, url) as { notConfigured?: boolean }).notConfigured === true;
    const PREVIEW = 'https://feat-x.pts-v2.pages.dev/api/v1/scanner/batches';
    expect(pickCatalog({ AUTH_MODE: 'preview' }, PREVIEW)).toBeInstanceOf(FixtureCatalog);
    expect(pickCatalog({ AUTH_MODE: 'preview' }, PREVIEW).part('3063b')?.name).toBeTruthy();
    for (const url of ['https://pts-v2.pages.dev/x', 'https://v2.paidtosort.com/x', 'https://paidtosort.com/api/v1/scanner/me', 'https://a.b.pts-v2.pages.dev/x',
      'https://feat-x.pts-v2.pages.dev.evil.test/x', 'http://localhost/x', 'not a url']) expect(off({ AUTH_MODE: 'preview' }, url), url).toBe(true);
    for (const mode of [undefined, '', 'production', 'prod', 'Preview', 'local', 'ci']) expect(off({ AUTH_MODE: mode }, PREVIEW), String(mode)).toBe(true);
    expect(off(undefined, PREVIEW)).toBe(true);
    for (const m of ['part', 'mainNumber', 'colorName', 'validColors', 'value', 'inStock', 'wantedFor', 'openOrdersNeeding', 'figPieces'] as const) expect(() => (pickCatalog(undefined, PREVIEW) as any)[m]('3001', 5), m).toThrow('catalog not configured');
    expect(readFileSync('src/app.ts', 'utf8').match(/new FixtureCatalog\(\)/g)).toHaveLength(1);
    expect(readFileSync('src/app.ts', 'utf8')).toMatch(/if \(env\?\.AUTH_MODE === 'preview' && isPreviewHost\(requestUrl\)\) return new FixtureCatalog\(\);/);
  });
  test('LOCK catalog-gate: shipped defaults on production hosts refuse every scanner call with 503 catalog_not_configured (problem+json), before any write; preview is unaffected', async () => {
    h = await setup({ defaultCatalog: true });
    for (const host of [undefined, 'v2.paidtosort.com', 'pts-v2.pages.dev', 'localhost']) {
      for (const [method, path, body] of [['GET', '/scanner/me', undefined], ['POST', '/scanner/batches', { condition: 'U' }], ['GET', '/scanner/batches', undefined], ['GET', '/scanner/finds?type=held', undefined]] as const) {
        const r = await h.call('admin', method, path, { body, host });
        expect(r.status, `${host} ${method} ${path}`).toBe(503); expect(r.json.code).toBe('catalog_not_configured');
        expect(r.headers.get('content-type')).toMatch(/application\/problem\+json/); expect(r.json.title).toBe('The part catalog is not connected here');
        expect(JSON.stringify(r.json)).not.toMatch(/fixture|3001|Brick/i);
      }
    }
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM scan_events').first<{ n: number }>())!.n).toBe(0);
    expect((await h.call('admin', 'GET', '/scanner/openapi.json')).status).toBe(200);
    expect((await h.call('admin', 'GET', '/scanner/me', { host: 'feat-x.pts-v2.pages.dev' })).status).toBe(503); // a preview host alone is not enough: AUTH_MODE=preview too
  });
  test('LOCK catalog-gate: a catalog refusal leaves scan_identify_calls, the rate counters and the event log untouched, and never reaches the recognizer or the rate-limit hook', async () => {
    const checked: string[] = [];
    h = await setup({ defaultCatalog: true, rateLimit: { async check(caller, bucket) { checked.push(`${caller}/${bucket}`); return { ok: true }; } } });
    const count = async (t: string) => (await h!.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())!.n;
    const before = { calls: await count('scan_identify_calls'), events: await count('scan_events'), batches: await count('scan_batches') };
    const seenBefore = h.recognizer.calls;
    for (const host of ['v2.paidtosort.com', 'pts-v2.pages.dev']) {
      for (let i = 0; i < 30; i++) {
        const made = await h.call('sorterA', 'POST', '/scanner/batches/bat_nothing/cards', { form: cardForm({}, 'part=3001,score=0.9'), host });
        expect(made.status).toBe(503); expect(made.json.code).toBe('catalog_not_configured');
        const again = await h.call('sorterA', 'POST', '/scanner/cards/crd_nothing/identify', { form: cardForm({}), host });
        expect(again.status).toBe(503); expect(again.json.code).toBe('catalog_not_configured');
      }
    }
    expect({ calls: await count('scan_identify_calls'), events: await count('scan_events'), batches: await count('scan_batches') }).toEqual(before);
    expect(h.recognizer.calls).toBe(seenBefore); expect(checked).toEqual([]);
  });
  test('LOCK catalog-gate: with the preview env (AUTH_MODE=preview on a preview host) the shipped app serves the fixture catalog', async () => {
    h = await setup({ defaultCatalog: true, env: { AUTH_MODE: 'preview' } });
    const r = await h.call('admin', 'GET', '/scanner/me', { host: 'feat-x.pts-v2.pages.dev' });
    expect(r.status, r.text).toBe(200);
  });
  test('RECOGNIZER picks naming: "brickognize" anywhere; "sample" only with AUTH_MODE=preview on a preview host; same crop same answer, names marked', async () => {
    const PREVIEW = 'https://feat-x.pts-v2.pages.dev/api/v1/scanner/batches/b/cards';
    const off = (env: Parameters<typeof pickRecognizer>[0], url: string) => (pickRecognizer(env, url) as { notConfigured?: boolean }).notConfigured;
    for (const url of [PREVIEW, 'https://pts-v2.pages.dev/x', 'https://v2.paidtosort.com/x'])
      for (const mode of [undefined, 'preview']) expect(pickRecognizer({ RECOGNIZER: 'brickognize', AUTH_MODE: mode }, url), url).toBeInstanceOf(BrickognizeRecognizer);
    for (const v of [undefined, '', 'Sample', 'stub', 'paid', 'Brickognize', 'brickognize-paid']) expect(off({ RECOGNIZER: v, AUTH_MODE: 'preview' }, PREVIEW), String(v)).toBe(true);
    expect(off(undefined, PREVIEW)).toBe(true);
    for (const mode of [undefined, '', 'production', 'Preview']) expect(off({ RECOGNIZER: 'sample', AUTH_MODE: mode }, PREVIEW), String(mode)).toBe(true);
    for (const url of ['https://pts-v2.pages.dev/x', 'https://v2.paidtosort.com/x', 'https://a.b.pts-v2.pages.dev/x', 'https://feat-x.pts-v2.pages.dev.evil.test/x', 'http://localhost/x', 'not a url'])
      expect(off({ RECOGNIZER: 'sample', AUTH_MODE: 'preview' }, url), url).toBe(true);
    const s = pickRecognizer({ RECOGNIZER: 'sample', AUTH_MODE: 'preview' }, PREVIEW); expect(s).toBeInstanceOf(SampleRecognizer);
    const crop = new Blob([jpegHeader(320, 240, 'one crop')]);
    const first = await s.identify(crop, { kind: 'part' });
    expect(await s.identify(new Blob([jpegHeader(320, 240, 'one crop')]), { kind: 'part' })).toEqual(first);
    const kinds = new Set<string>();
    for (let a = 0; a < 20; a++) {
      const r = sampleAnswer(Uint8Array.from([a, 7]));
      kinds.add(r.status === 'ok' ? (r.candidates[0].score >= 0.8 ? 'sure' : 'hand') : r.status);
      if (r.status === 'ok') for (const c of r.candidates) { expect(c.name).toMatch(/\(sample name\)$/); expect(Object.keys(fixtureCatalog.parts)).toContain(c.part_no); }
    }
    expect([...kinds].sort()).toEqual(['hand', 'none', 'sure']);
  });
  test('LOCK sample-namer-preview-only: RECOGNIZER=sample without AUTH_MODE=preview → 503 on a preview host', async () => {
    h = await setup({ defaultRecognizer: true, env: { RECOGNIZER: 'sample' } });
    const { batch } = await batchWithDrawer(h);
    const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}), host: 'feat-x.pts-v2.pages.dev' });
    expect(r.status).toBe(503); expect(r.json.code).toBe('recognizer_not_configured');
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM scan_identify_calls').first<{ n: number }>())!.n).toBe(0);
  });
  test('LOCK sample-namer-preview-only: RECOGNIZER=sample with AUTH_MODE=preview on a production host → 503', async () => {
    h = await setup({ defaultRecognizer: true, env: { RECOGNIZER: 'sample', AUTH_MODE: 'preview' } });
    const { batch } = await batchWithDrawer(h);
    for (const host of [undefined, 'pts-v2.pages.dev', 'v2.paidtosort.com']) {
      const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}), host });
      expect(r.status, String(host)).toBe(503); expect(r.json.code).toBe('recognizer_not_configured');
    }
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards`)).json.data).toHaveLength(0);
  });
  test('LOCK sample-namer-preview-only: RECOGNIZER=sample with AUTH_MODE=preview on a preview host names the crop with marked sample names', async () => {
    h = await setup({ defaultRecognizer: true, env: { RECOGNIZER: 'sample', AUTH_MODE: 'preview' } });
    const { batch } = await batchWithDrawer(h);
    const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}), host: 'feat-x.pts-v2.pages.dev' });
    expect(r.status).toBe(201); expect(r.json.object).toBe('card');
    for (const c of r.json.identify.candidates ?? []) expect(c.name).toMatch(/\(sample name\)$/);
  });
  test('LOCK brickognize-crops-only: RECOGNIZER=brickognize sends only the crop, from the server, and names the card', async () => {
    const namer = fakeNamer(() => Response.json({ items: [{ id: '3023', name: 'Plate 1 x 2', type: 'part', score: 0.93 }] }));
    try {
      h = await setup({ defaultRecognizer: true, env: { RECOGNIZER: 'brickognize' } });
      const { batch } = await batchWithDrawer(h);
      const form = cardForm({}, '', 2048); const cropBytes = new Uint8Array(await (form.get('crop') as File).arrayBuffer());
      const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form });
      expect(r.status, r.text).toBe(201);
      expect(r.json.identify).toMatchObject({ status: 'ok', source: 'recognizer' }); expect(r.json.identify.candidates[0].part_no).toBe('3023');
      expect(namer.calls).toHaveLength(1);
      expect(namer.calls[0].url).toBe('https://api.brickognize.com/predict/parts/');
      const body = namer.calls[0].body!;
      expect([...body.keys()]).toEqual(['query_image']);
      expect(new Uint8Array(await (body.get('query_image') as File).arrayBuffer())).toEqual(cropBytes);
      expect(namer.calls[0].headers).toEqual([]);
    } finally { namer.restore(); }
  });
  test('LOCK brickognize-limits: the per-sorter and shared caps run before any outside call', async () => {
    const namer = fakeNamer(() => Response.json({ items: [] }));
    try {
      h = await setup({ defaultRecognizer: true, perMinute: 1, env: { RECOGNIZER: 'brickognize' } });
      const { batch } = await batchWithDrawer(h);
      expect((await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}) })).status).toBe(201);
      const over = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}) });
      expect(over.status).toBe(429); expect(over.json).toMatchObject({ code: 'rate_limited', limit: 'minute' });
      expect(namer.calls).toHaveLength(1);
      await h.close();
      h = await setup({ defaultRecognizer: true, globalPerMinute: 1, env: { RECOGNIZER: 'brickognize' } });
      const a = await batchWithDrawer(h); const b = await batchWithDrawer(h, 'sorterB');
      expect((await h.call('sorterA', 'POST', `/scanner/batches/${a.batch.id}/cards`, { form: cardForm({}) })).status).toBe(201);
      const shared = await h.call('sorterB', 'POST', `/scanner/batches/${b.batch.id}/cards`, { form: cardForm({}) });
      expect(shared.status).toBe(429); expect(shared.json).toMatchObject({ code: 'rate_limited', limit: 'global_minute' });
      expect(namer.calls).toHaveLength(2);
    } finally { namer.restore(); }
  });
  test('LOCK brickognize-real-reasons: namer busy, down, or slow → 429 id_service_busy, 502 id_service_error, 504 id_service_timeout; card kept as error', async () => {
    const answers: (() => Response)[] = [
      () => new Response('', { status: 429, headers: { 'Retry-After': '7' } }),
      () => new Response('', { status: 503 }), () => new Response('', { status: 503 }),
      () => { throw Object.assign(new Error('slow'), { name: 'TimeoutError' }); },
    ];
    const namer = fakeNamer(() => answers.shift()!());
    try {
      h = await setup({ defaultRecognizer: true, env: { RECOGNIZER: 'brickognize' } });
      const { batch } = await batchWithDrawer(h);
      const post = () => h!.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}) });
      const busy = await post();
      expect(busy.status).toBe(429); expect(busy.json).toMatchObject({ code: 'id_service_busy', retry_after_s: 7 }); expect(busy.json.card_id).toBeTruthy();
      const down = await post();
      expect(down.status).toBe(502); expect(down.json.code).toBe('id_service_error'); expect(down.json.card_id).toBeTruthy();
      const slow = await post();
      expect(slow.status).toBe(504); expect(slow.json.code).toBe('id_service_timeout');
      expect(namer.calls).toHaveLength(4);
      const cards = (await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards`)).json.data;
      expect(cards.map((c: { identify: { error_code: string } }) => c.identify.error_code).sort()).toEqual(['id_service_busy', 'id_service_error', 'id_service_timeout']);
      const naming = h.logs.filter((l) => l.method === 'POST' && l.route === '/api/v1/scanner/batches/:batch_id/cards');
      expect(naming.map((l) => [l.status, l.naming_error, l.upstream_status])).toEqual([[429, 'busy', 429], [502, 'upstream_status', 503], [504, 'timeout', undefined]]);
    } finally { namer.restore(); }
  });
  test('LOCK brickognize-no-redirects: a redirect or a fetch the runtime refuses → 502 id_service_error at once, not retried; the log line says why, with no body or headers', async () => {
    const answers: (() => Response)[] = [
      () => new Response('<html>moved</html>', { status: 302, headers: { Location: 'https://elsewhere.invalid/' } }),
      () => { throw new TypeError('Invalid redirect value, must be one of "follow" or "manual"'); },
    ];
    const namer = fakeNamer(() => answers.shift()!());
    try {
      h = await setup({ defaultRecognizer: true, env: { RECOGNIZER: 'brickognize' } });
      const { batch } = await batchWithDrawer(h);
      for (const _ of [1, 2]) {
        const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}) });
        expect(r.status).toBe(502); expect(r.json.code).toBe('id_service_error'); expect(r.json.card_id).toBeTruthy();
      }
      expect(namer.calls).toHaveLength(2);
      const naming = h.logs.filter((l) => l.method === 'POST' && l.route === '/api/v1/scanner/batches/:batch_id/cards');
      expect(naming.map((l) => [l.status, l.naming_error, l.upstream_status])).toEqual([[502, 'redirect', 302], [502, 'fetch_refused', undefined]]);
      const all = JSON.stringify(h.logs);
      expect(all).not.toMatch(/moved|elsewhere|Invalid redirect|Bearer|pts_test_|authorization|cookie/i);
      // On Pages (src/pages.ts) only these naming lines reach Cloudflare's logs; every other line is the pts-v2 router's.
      const written: string[] = [];
      for (const l of h.logs) pagesLog(l, (s) => written.push(s));
      expect(written.map((s) => JSON.parse(s)).map((l) => [l.status, l.naming_error, l.upstream_status, l.route])).toEqual([[502, 'redirect', 302, '/api/v1/scanner/batches/:batch_id/cards'], [502, 'fetch_refused', undefined, '/api/v1/scanner/batches/:batch_id/cards']]);
      for (const s of written) expect(Object.keys(JSON.parse(s)).sort()).toEqual(expect.arrayContaining(['method', 'naming_error', 'path', 'request_id', 'route', 'status']));
      for (const s of written) expect(Object.keys(JSON.parse(s)).filter((k) => !['level', 'service', 'request_id', 'method', 'path', 'route', 'status', 'ms', 'naming_error', 'upstream_status'].includes(k))).toEqual([]);
      expect(written.join('\n')).not.toMatch(/moved|elsewhere|Invalid redirect|Bearer|pts_test_|authorization|cookie/i);
    } finally { namer.restore(); }
  });
  test('LOCK brickognize-answer-cap: an answer over 256 KB → 502 id_service_error with the card kept, nothing parsed', async () => {
    const big = JSON.stringify({ items: Array.from({ length: 3000 }, (_, i) => ({ id: `p${i}`, name: 'x'.repeat(100), type: 'part', score: 0.9 })) });
    const namer = fakeNamer(() => new Response(big, { headers: { 'Content-Type': 'application/json' } }));
    try {
      h = await setup({ defaultRecognizer: true, env: { RECOGNIZER: 'brickognize' } });
      const { batch } = await batchWithDrawer(h);
      const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}) });
      expect(r.status).toBe(502); expect(r.json.code).toBe('id_service_error'); expect(r.json.card_id).toBeTruthy();
      expect(namer.calls).toHaveLength(1);
    } finally { namer.restore(); }
  });
  test('no local-test switch or test fakes in shipped source or in the Pages bundle', () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
    walk('src');
    const banned = /SCANNER_LOCAL_TEST|DEV_AUTH_TOKENS|FakeLocalVerifier|StubRecognizer|STUB:/;
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(banned);
    expect(readFileSync('pages-bundle/scanner.mjs', 'utf8')).not.toMatch(banned);
  });
});

describe('G7: sync payloads are allow-listed and use the route limits', () => {
  test('unknown payload keys and over-long notes are rejected; good events still land', async () => {
    h = await setup();
    const { batch } = await batchWithDrawer(h);
    const c = await addCard(h, batch.id);
    const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/events`, { body: { events: [
      { client_event_id: 'g7-extra-key-01', type: 'batch.noted', payload: { note: 'ok', smuggled: 'plain words '.repeat(300) } },
      { client_event_id: 'g7-long-note-01', type: 'batch.noted', payload: { note: 'x'.repeat(501) } },
      { client_event_id: 'g7-card-note-01', type: 'card.edited', payload: { card_id: c.json.id, field: 'note', to: 'y'.repeat(201) } },
      { client_event_id: 'g7-card-xtra-01', type: 'card.reopened', payload: { card_id: c.json.id, extra: 1 } },
      { client_event_id: 'g7-good-note-01', type: 'batch.noted', payload: { note: 'fine' } },
    ] } });
    expect(r.status).toBe(200);
    expect(Object.fromEntries(r.json.rejected.map((x: any) => [x.client_event_id, x.reason]))).toEqual({
      'g7-extra-key-01': 'unknown_payload_key', 'g7-long-note-01': 'bad_note', 'g7-card-note-01': 'bad_note', 'g7-card-xtra-01': 'unknown_payload_key' });
    expect(r.json.acks.map((x: any) => x.client_event_id)).toEqual(['g7-good-note-01']);
  });
});

describe('G8: events per batch are capped', () => {
  test('routes → 409 batch_event_limit (before any recognizer call); sync → rejected', async () => {
    h = await setup({ eventsPerBatch: 5 });
    const { batch } = await batchWithDrawer(h); // created, drawer, photo = 3 events
    expect((await addCard(h, batch.id)).status).toBe(201); // 4
    expect((await addCard(h, batch.id)).status).toBe(201); // 5
    const calls = h.recognizer.calls;
    const r = await addCard(h, batch.id);
    expect(r.status).toBe(409); expect(r.json).toMatchObject({ code: 'batch_event_limit', limit: 5 }); expect(h.recognizer.calls).toBe(calls);
    expect((await h.call('sorterA', 'PATCH', `/scanner/batches/${batch.id}`, { body: { note: 'x' } })).status).toBe(409);
    const s = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/events`, { body: { events: [{ client_event_id: 'g8-over-cap-01', type: 'batch.noted', payload: { note: 'x' } }] } });
    expect(s.json.rejected).toEqual([{ client_event_id: 'g8-over-cap-01', reason: 'batch_event_limit' }]);
  });
});

describe('Web Boss #3, #4 and M1b', () => {
  test('license MIT, esbuild pinned as a direct devDependency, third-party notices for the bundled packages', () => {
    const pj = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pj.license).toBe('MIT');
    expect(pj.devDependencies.esbuild).toMatch(/^\d+\.\d+\.\d+$/);
    const notices = readFileSync('pages-bundle/THIRD_PARTY_NOTICES.md', 'utf8');
    for (const name of ['hono', 'zod', '@hono/zod-openapi']) expect(notices).toContain(`## ${name} `);
  });
  test('no vendor or tool names in the public spec', () => {
    expect(JSON.stringify(SPEC)).not.toMatch(/bricqer|brickognize|bricklink|brickstore|cloudflare|better.?auth|wrangler|pts-v2/i);
  });
});
test('LOCK pages-naming-log: on Pages the scanner writes its own log line only when naming failed', () => {
  const written: string[] = [];
  pagesLog({ level: 'info', request_id: 'req_x', method: 'GET', path: '/api/v1/scanner/batches', route: '/api/v1/scanner/batches', status: 200, ms: 3 }, (s) => written.push(s));
  expect(written).toEqual([]);
  pagesLog({ level: 'error', request_id: 'req_y', method: 'POST', path: '/api/v1/scanner/batches/bat_x/cards', route: '/api/v1/scanner/batches/:batch_id/cards', status: 502, ms: 9, naming_error: 'network' }, (s) => written.push(s));
  expect(written.map((s) => JSON.parse(s))).toEqual([expect.objectContaining({ request_id: 'req_y', status: 502, naming_error: 'network' })]);
  expect(readFileSync('src/pages.ts', 'utf8')).toMatch(/createPublicApp\(\{ log: \(line\) => pagesLog\(line\) \}\)/);
  // A&S #66 flip-step 1: the denied_by line (C3) is kept on Pages, as exactly request id, path and reason.
  written.length = 0;
  pagesLog({ level: 'info', service: 'pts-scanner', request_id: 'req_z', path: '/api/v1/scanner/batch/', denied_by: 'store', user_id: 'usr_should_not_pass' }, (s) => written.push(s));
  expect(written.map((s) => JSON.parse(s))).toEqual([{ request_id: 'req_z', path: '/api/v1/scanner/batch/', denied_by: 'store' }]);
});
