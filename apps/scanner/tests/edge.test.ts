// The public API edge (platform job P): the rulings and A&S conditions that live in behavior, checked through the edge.
// Fake fixture keys and cookies only (tests/helpers/people.ts); nothing here reaches a network or a real database.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { BRANCHED_409 } from '../src/platform/shape';
import { drfError, eventOld, safeEcho, storeTime } from '../src/platform/edge';
import { type H, PEOPLE, conformsPublic as ok, crop, setup } from './helpers/harness';
import { SESSION_COOKIE } from '../src/platform/security';

let h: H;
beforeAll(async () => { h = await setup({ limit: 2, people: { liveKey: { ...PEOPLE.sorterA, user_id: 'usr_live_test', name: 'Lee Live', mode: 'live' } } as never }); });
afterAll(async () => { await h.close(); });
const NOT_AUTH = '{"detail":"Authentication credentials were not provided."}';
const NO_PERM = { detail: 'You do not have permission to perform this action.' };
const form = (directive = '', meta: Record<string, unknown> = {}) => { const fd = crop(directive); fd.append('meta', JSON.stringify(meta)); return fd; };
const cookie = (who: string) => `${SESSION_COOKIE}=${(h.tokenOf as Record<string, string>)[who]}`;
const errorHeaders = (r: { headers: Headers }) => {
  expect(r.headers.get('content-type')).toBe('application/json');
  expect(r.headers.get('x-request-id')).toMatch(/^req_/);
  expect(r.headers.get('cache-control')).toBe('private, no-store');
  expect(r.headers.get('vary')).toBe('Cookie, Authorization');
  expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  expect(r.headers.get('www-authenticate')).toBeNull();
};
const keysDeep = (v: any, out: string[] = []): string[] => { if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out)); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); keysDeep(x, out); } return out; };

describe('paths (O-1, O-2, C5)', () => {
  test('old internal paths and unrouted /api/v1 paths are the JSON 404', async () => {
    for (const p of ['/scanner/batches', '/scanner/me', '/scanner/cards/crd_x', '/scanner/badges', '/scanner/finds?type=held', '/scanner/batch', '/nope', '/scanner/batch/x/nope/']) {
      const r = await h.callPublic('sorterA', 'GET', p);
      expect(r.status, p).toBe(404); expect(r.text, p).toBe('{"detail":"Not found."}'); errorHeaders(r);
    }
  });
  test('405 has Allow and fixed text, never the method echoed (A&S P condition 2); OPTIONS and HEAD answer', async () => {
    const r = await h.callPublic('sorterA', 'PUT', '/scanner/batch/');
    expect(r.status).toBe(405); expect(r.json).toEqual({ detail: 'Method not allowed.' }); expect(r.headers.get('allow')).toBe('GET, HEAD, POST, OPTIONS'); errorHeaders(r);
    const o = await h.callPublic('sorterA', 'OPTIONS', '/scanner/batch/');
    expect(o.status).toBe(200); expect(o.headers.get('allow')).toBe('GET, HEAD, POST, OPTIONS'); expect(o.json.renders).toEqual(['application/json']);
    const hd = await h.callPublic('sorterA', 'HEAD', '/scanner/me/');
    expect(hd.status).toBe(200); expect(hd.text).toBe(''); expect(hd.headers.get('content-type')).toBe('application/json');
    expect((await h.callPublic(null, 'OPTIONS', '/scanner/batch/')).status).toBe(403);
  });
  test('415 is fixed text and never echoes the content type (A&S P condition 2)', async () => {
    const r = await h.callPublic('sorterA', 'POST', '/scanner/batch/', { raw: 'x', headers: { 'content-type': 'image/png; evil=\u0007<script>' } });
    expect(r.status).toBe(415); expect(r.json).toEqual({ detail: 'Unsupported media type in request.' }); errorHeaders(r);
    expect(safeEcho(`a\u0000b\u001bc${'x'.repeat(100)}`)).toBe(`abc${'x'.repeat(61)}`);
  });
});

describe('signed out: one 403 body, no 401 (O-6, C1, C2, C8)', () => {
  test('no credential, unknown key, the old Bearer scheme, a bad cookie: byte-identical 403, error headers, no WWW-Authenticate', async () => {
    const answers = [
      await h.callPublic(null, 'GET', '/scanner/batch/'),
      await h.callPublic(null, 'GET', '/scanner/batch/', { headers: { authorization: 'Api-Key pts_test_unknownunknownunknown' } }),
      await h.callPublic('sorterA', 'GET', '/scanner/batch/', { via: 'bearer' }),
      await h.callPublic(null, 'GET', '/scanner/batch/', { headers: { authorization: 'Token abc' } }),
      await h.callPublic(null, 'GET', '/scanner/batch/', { headers: { cookie: `${SESSION_COOKIE}=nope` } }),
      await h.callPublic(null, 'GET', '/scanner/me/'),
    ];
    for (const r of answers) { expect(r.status).toBe(403); expect(r.text).toBe(NOT_AUTH); errorHeaders(r); }
  });
  test('GET /me/ answers a pending caller (P4: /me/ is the exempt path); everything else is the not-allowed 403', async () => {
    const me = ok(await h.callPublic('pending', 'GET', '/scanner/me/'), 'GET', '/scanner/me/');
    expect(me.json).toMatchObject({ user: { role: 'PENDING' }, key: { scopes: [] } });
    const other = await h.callPublic('pending', 'GET', '/scanner/batch/');
    expect(other.status).toBe(403); expect(other.json).toEqual(NO_PERM);
    const ns = ok(await h.callPublic('nostore', 'GET', '/scanner/me/'), 'GET', '/scanner/me/');
    expect(ns.json).toMatchObject({ storeKnown: false, key: { scopes: [] } });
  });
  test('C3: a not-allowed 403 names its reason only in the denied_by log line, keyed by x-request-id', async () => {
    h.logs.length = 0;
    const r = await h.callPublic('sorterA', 'GET', '/scanner/batch/?owner=ALL');
    expect(r.status).toBe(403); expect(r.json).toEqual(NO_PERM); errorHeaders(r);
    const line = h.logs.find((l) => l.denied_by);
    expect(line).toMatchObject({ denied_by: 'batches:read_all', request_id: r.headers.get('x-request-id') });
    expect(r.text).not.toMatch(/need|scope|batches:read_all/);
  });
});

describe('ruling 3: ambiguous credentials (A&S conditions)', () => {
  test('decided on presence only: valid+valid, valid+bad and bad+bad are byte-identical 400 non-field lists', async () => {
    const bodies: string[] = [];
    for (const headers of <Record<string, string>[]>[
      { authorization: `Api-Key ${(h.tokenOf as any).sorterA}`, cookie: cookie('sorterA') },
      { authorization: `Api-Key ${(h.tokenOf as any).sorterA}`, cookie: `${SESSION_COOKIE}=bad` },
      { authorization: 'Api-Key bad', cookie: `${SESSION_COOKIE}=bad` },
      { 'api-key': 'bad', cookie: cookie('sorterA') },
    ]) {
      const r = await h.callPublic(null, 'GET', '/scanner/me/', { headers });
      expect(r.status).toBe(400); errorHeaders(r); bodies.push(r.text);
    }
    expect(new Set(bodies).size).toBe(1);
    expect(JSON.parse(bodies[0])).toEqual(['Send one credential: a session cookie or an API key, not both.']);
  });
  test('an empty or all-space Authorization header does not count as a key; an empty cookie value does not count as a session', async () => {
    const r = await h.callPublic(null, 'GET', '/scanner/me/', { headers: { authorization: '   ', cookie: cookie('sorterA') } });
    expect(r.status).toBe(200);
    const e = await h.callPublic(null, 'GET', '/scanner/me/', { headers: { authorization: `Api-Key ${(h.tokenOf as any).sorterA}`, cookie: `${SESSION_COOKIE}=` } });
    expect(e.status).toBe(200);
  });
  test('no side effects: nothing past the edge runs (no request line from the app, no identify slot, no audit naming a key or user)', async () => {
    h.logs.length = 0;
    const r = await h.callPublic(null, 'POST', '/scanner/batch/', { body: { condition: 'U' }, headers: { authorization: `Api-Key ${(h.tokenOf as any).sorterA}`, cookie: cookie('sorterA') } });
    expect(r.status).toBe(400);
    expect(h.logs).toHaveLength(1); expect(h.logs[0]).toMatchObject({ route: 'edge', status: 400 });
    expect(JSON.stringify(h.logs)).not.toMatch(/usr_|kid_|pts_test/);
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM scan_batches').first<{ n: number }>())!.n).toBe(0);
  });
  test('guard: the presence check stays ahead of every credential check (else it must collapse into the C2 403)', () => {
    const src = readFileSync(new URL('../src/platform/edge.ts', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('return async function edge('));
    const check = body.indexOf('if (keyPresent && hasSessionCookie(');
    expect(check).toBeGreaterThan(0);
    for (const later of ["headers.set('authorization'", 'await inner(', 'mapError(']) expect(body.indexOf(later), later).toBeGreaterThan(check);
  });
});

describe('ruling 1: key.mode from the stored key record', () => {
  test('key.mode is the record\'s mode, never the request\'s; only id, mode and scopes are echoed, no part of the key', async () => {
    const r = ok(await h.callPublic('liveKey' as never, 'GET', '/scanner/me/?mode=test', { headers: { 'x-key-mode': 'test', mode: 'test' } }), 'GET', '/scanner/me/');
    expect(r.json.key.mode).toBe('live');
    expect(Object.keys(r.json.key).sort()).toEqual(['id', 'mode', 'scopes']);
    const token = (h.tokenOf as Record<string, string>).liveKey;
    for (let i = 0; i + 4 <= token.length; i += 4) expect(r.text).not.toContain(token.slice(i, i + 8));
    expect(ok(await h.callPublic('sorterA', 'GET', '/scanner/me/'), 'GET', '/scanner/me/').json.key.mode).toBe('test');
  });
});

describe('ruling 4 and ruling 5: field keys', () => {
  let batch = '';
  test('Idempotency-Key is the field key for the missing-key 400 and the mismatch 422', async () => {
    const miss = await h.callPublic('sorterA', 'POST', '/scanner/batch/', { body: { condition: 'U' }, key: null });
    expect(miss.status).toBe(400); expect(Object.keys(miss.json)).toEqual(['Idempotency-Key']); errorHeaders(miss);
    const first = await h.callPublic('sorterA', 'POST', '/scanner/batch/', { body: { condition: 'U' }, key: 'k-same-key-0001' });
    expect(first.status).toBe(201); batch = first.json.id;
    const again = await h.callPublic('sorterA', 'POST', '/scanner/batch/', { body: { condition: 'N' }, key: 'k-same-key-0001' });
    expect(again.status).toBe(422); expect(Object.keys(again.json)).toEqual(['Idempotency-Key']);
  });
  test('open_batch_exists is {"batch":[...]} with no Retry-After', async () => {
    const r = ok(await h.callPublic('sorterA', 'POST', '/scanner/batch/', { body: { condition: 'U' } }), 'POST', '/scanner/batch/');
    expect(r.status).toBe(409); expect(Object.keys(r.json)).toEqual(['batch']); expect(r.headers.get('retry-after')).toBeNull(); errorHeaders(r);
  });
  test('cards_undecided {"card"}, pieces_decided {"pieces"}, retry_not_needed {"card"}; any other 409 is detail only', async () => {
    await h.callPublic('sorterA', 'POST', `/scanner/batch/${batch}/drawer/`, { body: { code: 'test-a1' } });
    const c = await h.callPublic('sorterA', 'POST', `/scanner/batch/${batch}/card/`, { form: form('part=3001,score=0.9') });
    const fin = ok(await h.callPublic('sorterA', 'POST', `/scanner/batch/${batch}/finish/`), 'POST', '/scanner/batch/{batch_id}/finish/');
    expect(fin.status).toBe(409); expect(Object.keys(fin.json)).toEqual(['card']);
    const retry = ok(await h.callPublic('sorterA', 'POST', `/scanner/card/${c.json.id}/identify/`, { form: crop('part=3001,score=0.9') }), 'POST', '/scanner/card/{card_id}/identify/');
    expect(retry.status).toBe(409); expect(Object.keys(retry.json)).toEqual(['card']);
    const fig = await h.callPublic('sorterA', 'POST', `/scanner/batch/${batch}/card/`, { form: form('fig') });
    const out = await h.callPublic('sorterA', 'POST', `/scanner/card/${fig.json.id}/part-out/`, { body: {} });
    const piece = out.json.pieces[0];
    await h.callPublic('sorterA', 'POST', `/scanner/card/${piece.id}/decision/`, { body: { state: piece.allowedDecisions[0] } });
    const undo = ok(await h.callPublic('sorterA', 'POST', `/scanner/card/${fig.json.id}/undo-part-out/`), 'POST', '/scanner/card/{card_id}/undo-part-out/');
    expect(undo.status).toBe(409); expect(Object.keys(undo.json)).toEqual(['pieces']); expect(undo.text).not.toMatch(/decided"|total"|firstCardId/);
    const decided = await h.callPublic('sorterA', 'POST', `/scanner/card/${piece.id}/decision/`, { body: { state: 'APPROVED' } });
    expect(decided.status).toBe(409); expect(Object.keys(decided.json)).toEqual(['detail']);
  });
  test('each of the six maps to its key; write_conflict alone keeps Retry-After; fig_in_flight drops it', () => {
    for (const [code, b] of Object.entries(BRANCHED_409)) {
      const op = b.ops === 'writes' ? 'scannerCreateBatch' : b.ops[0];
      const d = drfError(409, { code, retry_after_s: 3 }, op, '3', new Map());
      expect(d.body, code).toEqual(b.key ? { [b.key]: [b.message] } : { detail: b.message });
      expect(Boolean(d.retryAfter), code).toBe(code === 'write_conflict');
    }
    expect(drfError(409, { code: 'cards_undecided' }, 'scannerCreateBatch', null, new Map()).body).toEqual({ detail: 'This change is not allowed right now.' });
  });
  test('a choice sent lowercase in a body is a 400 for that field, never folded (O-7)', async () => {
    const r = await h.callPublic('sorterB', 'POST', '/scanner/batch/', { body: { condition: 'U' } });
    expect(r.status).toBe(201);
    await h.callPublic('sorterB', 'POST', `/scanner/batch/${r.json.id}/drawer/`, { body: { code: 'b1' } });
    const c = await h.callPublic('sorterB', 'POST', `/scanner/batch/${r.json.id}/card/`, { form: form('part=3001,score=0.9') });
    const low = await h.callPublic('sorterB', 'POST', `/scanner/card/${c.json.id}/decision/`, { body: { state: 'approved' } });
    expect(low.status).toBe(400); expect(low.json).toEqual({ state: ['"approved" is not a valid choice.'] });
  });
});

describe('429 and 503 wait on Retry-After (C7, A&S P condition 3)', () => {
  test('the identify cap is a 429 with Retry-After and a detail-only body (no card id)', async () => {
    const b = await h.callPublic('team', 'POST', '/scanner/batch/', { body: { condition: 'U' } });
    await h.callPublic('team', 'POST', `/scanner/batch/${b.json.id}/drawer/`, { body: { code: 't1' } });
    let r: any;
    for (let i = 0; i < 4; i++) r = await h.callPublic('team', 'POST', `/scanner/batch/${b.json.id}/card/`, { form: form('part=3001,score=0.9') });
    expect(r.status).toBe(429); expect(Object.keys(r.json)).toEqual(['detail']); expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0); errorHeaders(r);
    expect(r.json.detail).toMatch(/^Request was throttled\. Expected available in \d+ seconds\.$/);
  });
  test('db_unavailable (the health 503) and every 503 carry Retry-After', () => {
    expect(drfError(503, { code: 'db_unavailable', title: 'Database check failed' }, 'x', null, new Map())).toMatchObject({ status: 503, retryAfter: '30', body: { detail: 'Database check failed' } });
    expect(drfError(503, { code: 'catalog_not_configured', detail: 'Not connected.' }, 'x', '12', new Map()).retryAfter).toBe('12');
  });
});

describe('output shape', () => {
  test('no snake_case key in live answers; money as strings; times with the store offset; badges in badgeDetails order (QA N1)', async () => {
    const b = await h.callPublic('admin', 'POST', '/scanner/batch/', { body: { condition: 'U' } });
    await h.callPublic('admin', 'POST', `/scanner/batch/${b.json.id}/drawer/`, { body: { code: 'a1' } });
    const c = await h.callPublic('admin', 'POST', `/scanner/batch/${b.json.id}/card/`, { form: form('part=3001,score=0.6') });
    const patched = ok(await h.callPublic('admin', 'PATCH', `/scanner/card/${c.json.id}/`, { body: { partNo: '3794' } }), 'PATCH', '/scanner/card/{card_id}/');
    expect(patched.json.chosen).toMatchObject({ partNo: '15573' }); // camelCase in, mapped to the internal name
    const card = ok(await h.callPublic('admin', 'GET', `/scanner/card/${c.json.id}/?include[]=VALUES`), 'GET', '/scanner/card/{card_id}/');
    const full = ok(await h.callPublic('admin', 'GET', `/scanner/batch/${b.json.id}/?expand[]=CARDS&expand[]=DRAWERS`), 'GET', '/scanner/batch/{batch_id}/');
    for (const r of [card, full]) expect(keysDeep(r.json).filter((k) => k.includes('_'))).toEqual([]);
    expect(card.json.badges.length).toBeGreaterThan(0);
    expect(card.json.badges).toEqual(card.json.badgeDetails.map((d: any) => d.id));
    expect(full.json.createdAt).toMatch(/-0[56]:00$/);
    expect(storeTime('2026-11-30T12:41:00Z', 'America/Chicago')).toBe('2026-11-30T06:41:00-06:00');
    expect(storeTime('2026-07-01T12:00:00.250Z', 'America/Chicago')).toBe('2026-07-01T07:00:00.250-05:00');
  });
  test('O-9 events map both ways', () => {
    expect(eventOld('scanner:cardPartedOut')).toBe('card.parted_out');
    expect(eventOld('scanner:batchCreated')).toBe('batch.created');
    expect(eventOld('card.edited')).toBeNull();
  });
});
