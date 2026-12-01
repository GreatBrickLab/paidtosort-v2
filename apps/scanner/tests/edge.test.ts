// The public API edge (platform job P): the rulings and A&S conditions that live in behavior, checked through the edge.
// Fake fixture keys and cookies only (tests/helpers/people.ts); nothing here reaches a network or a real database.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AMBIGUOUS, BRANCHED_409 } from '../src/platform/shape';
import { createEdge, drfError, eventOld, optionsActions, safeEcho, storeTime } from '../src/platform/edge';
import { createApp } from '../src/app';
import { PUBLIC_SPEC, SPEC } from './helpers/harness';
import { type H, PEOPLE, conformsPublic as ok, crop, setup } from './helpers/harness';
import { SESSION_COOKIE } from '../src/platform/security';

let h: H;
beforeAll(async () => { h = await setup({ limit: 2, people: { liveKey: { ...PEOPLE.sorterA, user_id: 'usr_live_test', name: 'Lee Live', mode: 'live' }, f1Sorter: { ...PEOPLE.sorterA, user_id: 'usr_f1_test', name: 'Fay One' }, n11Sorter: { ...PEOPLE.sorterA, user_id: 'usr_n11_test', name: 'Nell Eleven' }, b3Empty: { ...PEOPLE.sorterA, user_id: 'usr_b3_test', name: 'Bea Three' }, n5Sorter: { ...PEOPLE.sorterA, user_id: 'usr_n5_test', name: 'Nia Five' } } as never }); });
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

describe('API Manager review of #66 at 66c2b19a', () => {
  const batch = async (who: string = 'sorterB') => {
    const made = await h.callPublic(who, 'POST', '/scanner/batch/', { body: { condition: 'U' } }); // one open batch per sorter
    const b: string = made.status === 201 ? made.json.id : (await h.callPublic(who, 'GET', '/scanner/batch/?owner=ME&status=OPEN')).json.results[0].id;
    await h.callPublic(who, 'POST', `/scanner/batch/${b}/drawer/`, { body: { code: 'f1' } });
    const c = await h.callPublic(who, 'POST', `/scanner/batch/${b}/card/`, { form: form('part=3001,score=0.9') });
    expect(c.status).toBe(201);
    return { b, c: c.json.id as string };
  };
  const send = (b: string, events: unknown[], who = 'sorterB') => h.callPublic(who, 'POST', `/scanner/batch/${b}/event/`, { body: { events } });
  test('F1: an internal snake_case body key is a 400 under the key as sent; nothing is aliased', async () => {
    const { b, c } = await batch();
    for (const [k, v] of [['part_no', '3794'], ['color_id', 5], ['drawer_code', 'x1']] as const) {
      const r = await h.callPublic('sorterB', 'PATCH', `/scanner/card/${c}/`, { body: { [k]: v } });
      expect(r.status, k).toBe(400); expect(r.json, k).toEqual({ [k]: ['Unknown field.'] }); errorHeaders(r);
    }
    const ev = await send(b, [{ client_event_id: 'ce_snake_00001', type: 'scanner:drawerOpened', payload: { code: 'f2' } }]);
    expect(ev.status).toBe(400); expect(Object.keys(ev.json)).toEqual(['events.0.client_event_id']);
    const fd = form('part=3001,score=0.9'); fd.append('drawer_code', 'f1');
    const mp = await h.callPublic('sorterB', 'POST', `/scanner/batch/${b}/card/`, { form: fd });
    expect(mp.status).toBe(400); expect(mp.json).toEqual({ drawer_code: ['Unknown field.'] });
  });
  test('F1: event payloads take camelCase keys and public choice spellings only (no raw set_aside)', async () => {
    const { b, c } = await batch('f1Sorter');
    const raw = await send(b, [{ clientEventId: 'ce_low_00001', type: 'scanner:cardDecided', payload: { cardId: c, state: 'set_aside' } }], 'f1Sorter');
    expect(raw.status).toBe(400); expect(raw.json).toEqual({ 'events.0.payload.state': ['"set_aside" is not a valid choice.'] });
    const snakeKey = await send(b, [{ clientEventId: 'ce_sk_00001', type: 'scanner:cardDecided', payload: { card_id: c, state: 'SET_ASIDE' } }], 'f1Sorter');
    expect(snakeKey.status).toBe(400); expect(snakeKey.json).toEqual({ 'events.0.payload.card_id': ['Unknown field.'] });
    const good = await send(b, [{ clientEventId: 'ce_up_00001', type: 'scanner:cardDecided', payload: { cardId: c, state: 'SET_ASIDE' } }], 'f1Sorter');
    expect(good.status).toBe(200); expect(good.json.rejected).toEqual([]); expect(good.json.acks[0]).toMatchObject({ clientEventId: 'ce_up_00001' });
    const card = await h.callPublic('f1Sorter', 'GET', `/scanner/card/${c}/`);
    expect(card.json.state).toBe('SET_ASIDE');
  });
  test('N5: card.edited `field` is colorId publicly and color_id inside, both ways; the internal spelling is refused', async () => {
    const { b, c } = await batch('n5Sorter');
    const card = await h.callPublic('n5Sorter', 'GET', `/scanner/card/${c}/`);
    const to = card.json.validColors?.[0]?.colorId ?? 11;
    const bad = await send(b, [{ clientEventId: 'ce_cid_00001', type: 'scanner:cardEdited', payload: { cardId: c, field: 'color_id', to } }], 'n5Sorter');
    expect(bad.status).toBe(400); expect(bad.json).toEqual({ 'events.0.payload.field': ['"color_id" is not a valid choice.'] });
    const r = await send(b, [{ clientEventId: 'ce_col_00001', type: 'scanner:cardEdited', payload: { cardId: c, field: 'colorId', to } }], 'n5Sorter');
    expect(r.status).toBe(200); expect(r.json.rejected).toEqual([]);
    const stored = await h.call('n5Sorter', 'GET', `/scanner/batches/${b}/events`); // the internal layer stores the internal name
    expect(stored.json.data.find((e: any) => e.type === 'card.edited')?.payload).toMatchObject({ card_id: c, field: 'color_id', to });
    const pub = await h.callPublic('n5Sorter', 'GET', `/scanner/batch/${b}/event/`);
    expect(pub.json.results.find((e: any) => e.type === 'scanner:cardEdited')?.payload).toMatchObject({ cardId: c, field: 'colorId', to });
    expect((await h.callPublic('n5Sorter', 'GET', `/scanner/card/${c}/`)).json.colorId).toBe(to);
  });
  test('F3 (A&S ruled, B2): another method on /me/ is never the exemption: the fixed 405 with Allow after authentication', async () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await h.callPublic('sorterA', m, '/scanner/me/', { body: {} });
      expect(r.status, m).toBe(405); expect(r.json).toEqual({ detail: 'Method not allowed.' }); expect(r.headers.get('allow')).toBe('GET, HEAD, OPTIONS');
      expect((await h.call('sorterA', m, '/scanner/me', { body: {} })).status, m).toBe(405); // the internal layer refuses it too
    }
  });
  test('F6: OPTIONS carries DRF-style actions for the write methods, with public field names', async () => {
    const o = await h.callPublic('sorterA', 'OPTIONS', '/scanner/batch/');
    expect(Object.keys(o.json.actions)).toEqual(['POST']);
    expect(o.json.actions.POST.condition).toMatchObject({ type: 'choice', read_only: false });
    expect(o.json.actions.POST.condition.choices.map((x: any) => x.value)).toEqual(expect.arrayContaining(['U', 'N']));
    const { c } = await batch('admin');
    const p = await h.callPublic('admin', 'OPTIONS', `/scanner/card/${c}/`);
    expect(Object.keys(p.json.actions)).toEqual(['PATCH']);
    expect(keysDeep(p.json.actions).filter((k) => k.includes('_') && !['read_only', 'help_text', 'max_length', 'display_name'].includes(k))).toEqual([]);
    expect(p.json.actions.PATCH).toHaveProperty('partNo');
    expect((await h.callPublic('sorterA', 'OPTIONS', '/scanner/me/')).json.actions).toBeUndefined();
    expect(optionsActions(PUBLIC_SPEC, [{ method: 'GET', pub: '/scanner/badge/' }])).toBeUndefined();
  });
  test('N9: the same-origin download 403 is fixed text, whatever the internal detail says', () => {
    expect(drfError(403, { code: 'download_not_same_origin', detail: 'internal words <x>' }, 'scannerGetExportFile', null, new Map()).body)
      .toEqual({ detail: 'Open the batch in the scanner and download it from there.' });
  });
});

// A&S early review of #66 at 66c2b19a (security/reviews/PR66-EARLY-REVIEW-20261201.md): B1-B4 and the Lows.
describe('A&S #66 review: B1, the edge is the only way in', () => {
  const raw = (path: string, o: RequestInit = {}) => h.pub.fetch(new Request(`https://scanner.test${path}`, { ...o, headers: { authorization: `Api-Key ${(h.tokenOf as any).sorterA}`, ...(o.headers as Record<string, string> ?? {}) } }), h.env);
  test('encoded, odd-case, doubled-slash and %2F spellings of the prefix are the JSON 404 at the edge, never the internal app', async () => {
    for (const p of ['/%61pi/v1/scanner/batches', '/%61pi/v1/scanner/batch/', '/API/v1/scanner/batch/', '/Api/V1/scanner/batch/', '/api/V1/scanner/batch/', '//api/v1/scanner/batch/',
      '/api//v1/scanner/batch/', '/api/v1//scanner/batch/', '/api/v1/scanner//batch/', '/api/v1/scanner%2Fbatch/', '/api%2Fv1/scanner/batch/', '/api/v1/scanner/batch%2F', '/api/v1/%73canner/batch/', '/%2Fapi/v1/scanner/batch/']) {
      h.logs.length = 0;
      const r = await raw(p); const text = await r.text();
      expect(r.status, p).toBe(404); expect(text, p).toBe('{"detail":"Not found."}'); errorHeaders(r);
      expect(h.logs, p).toEqual([expect.objectContaining({ route: 'edge', status: 404, path: '(non-canonical path)' })]); // nothing reached the app
    }
    expect((await raw('/api/v1/scanner/batch/')).status).toBe(200); // the exact spelling still works
  });
  test('the internal app refuses scanner requests that did not come through the edge (an in-process marker no header can set)', async () => {
    const direct = createApp({ verifier: h.verifier, log: () => {} } as Parameters<typeof createApp>[0]); // as shipped: no test bypass
    const tok = (h.tokenOf as any).sorterA;
    for (const [p, extra] of [['/api/v1/scanner/batches', {}], ['/api/v1/scanner/me', {}], ['/api/v1/scanner/batches', { 'x-edge': '1', 'x-pts-edge': '1', 'x-forwarded-host': 'scanner.test', via: 'edge' }]] as const) {
      const r = await direct.request(p, { headers: { authorization: `Bearer ${tok}`, ...extra } }, h.env);
      expect(r.status, p).toBe(404); expect(await r.json()).toMatchObject({ code: 'not_found', detail: 'Not found.' }); // the internal problem shape
    }
    expect((await h.callPublic('sorterA', 'GET', '/scanner/me/')).status).toBe(200); // the same principal through the edge
    const src = readFileSync(new URL('../src/platform/edge.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/export const EDGE = Symbol\(/); // a Symbol on the env object: not a header, not a string key
    const app = readFileSync(new URL('../src/app.ts', import.meta.url), 'utf8');
    expect(app.match(/testDirect/g)).toHaveLength(3); // declared, checked, and forced false in createPublicApp: nothing shipped turns it on
    expect(app).toMatch(/createApp\(\{ \.\.\.over, testDirect: false/);
    for (const entry of ['index.ts', 'pages.ts']) expect(readFileSync(new URL(`../src/${entry}`, import.meta.url), 'utf8'), entry).toMatch(/createPublicApp\(/);
  });
});

describe('A&S #66 review: B2/B4, the locked order (unrouted 404, ambiguous 400, signed out 403, wrong method 405, role/store 403)', () => {
  const both = { authorization: 'Api-Key bad', cookie: `${SESSION_COOKIE}=bad` };
  const deniedLines = () => h.logs.filter((l) => 'denied_by' in l);
  test('step 1: an unrouted path is the 404 before the credential check (even with two credentials)', async () => {
    const r = await h.callPublic(null, 'GET', '/scanner/nope/', { headers: both });
    expect(r.status).toBe(404); expect(r.json).toEqual({ detail: 'Not found.' });
  });
  test('step 2: two credentials are the 400 before signed out and before the method check', async () => {
    for (const m of ['GET', 'DELETE', 'OPTIONS']) expect((await h.callPublic(null, m, '/scanner/batch/', { headers: both })).status, m).toBe(400);
  });
  test('step 3 (L-65 guard i, iii): signed out, a wrong method is the byte-identical C2 403 with no Allow', async () => {
    const base = await h.callPublic(null, 'GET', '/scanner/batch/');
    for (const [m, p] of [['POST', '/scanner/me/'], ['PUT', '/scanner/me/'], ['PATCH', '/scanner/me/'], ['DELETE', '/scanner/me/'], ['DELETE', '/scanner/batch/'], ['PUT', '/scanner/']]) {
      const r = await h.callPublic(null, m, p, { body: {} });
      expect(r.status, `${m} ${p}`).toBe(403); expect(r.text, `${m} ${p}`).toBe(NOT_AUTH); expect(r.text).toBe(base.text);
      expect(r.headers.get('allow'), `${m} ${p}`).toBeNull(); errorHeaders(r);
    }
  });
  test('step 4 (L-65 guard ii): signed in, a wrong method is the fixed 405 with Allow, before role and store; nothing written, no denied_by', async () => {
    const before = (await h.db.prepare('SELECT COUNT(*) AS n FROM scan_batches').first<{ n: number }>())!.n;
    for (const who of ['sorterA', 'pending', 'nostore']) {
      h.logs.length = 0;
      const r = await h.callPublic(who, 'POST', '/scanner/me/', { body: { condition: 'U' } });
      expect(r.status, who).toBe(405); expect(r.json).toEqual({ detail: 'Method not allowed.' }); expect(r.headers.get('allow')).toBe('GET, HEAD, OPTIONS'); errorHeaders(r);
      expect(deniedLines(), who).toEqual([]);
      const d = await h.callPublic(who, 'DELETE', '/scanner/batch/');
      expect(d.status, who).toBe(405); expect(d.headers.get('allow')).toBe('GET, HEAD, POST, OPTIONS');
    }
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM scan_batches').first<{ n: number }>())!.n).toBe(before);
  });
  test('step 5: pending and no-store callers get the not-allowed 403 on every route, OPTIONS, the root and HEAD /me/ included; only GET /me/ is exempt', async () => {
    for (const [who, why] of [['pending', 'role'], ['nostore', 'store']] as const) {
      for (const [m, p] of [['GET', '/scanner/batch/'], ['OPTIONS', '/scanner/batch/'], ['OPTIONS', '/scanner/me/'], ['GET', '/scanner/'], ['HEAD', '/scanner/'], ['OPTIONS', '/scanner/'], ['HEAD', '/scanner/me/']]) {
        h.logs.length = 0;
        const r = await h.callPublic(who, m, p);
        expect(r.status, `${who} ${m} ${p}`).toBe(403); errorHeaders(r);
        if (m !== 'HEAD') expect(r.json, `${who} ${m} ${p}`).toEqual(NO_PERM); else expect(r.text).toBe('');
        expect(deniedLines().map((l) => l.denied_by), `${who} ${m} ${p}`).toEqual([m === 'GET' && p === '/scanner/batch/' ? expect.any(String) : why]);
        expect(JSON.stringify(deniedLines()[0])).not.toMatch(/usr_|kid_|sto_|pts_/);
      }
      const me = await h.callPublic(who, 'GET', '/scanner/me/');
      expect(me.status, who).toBe(200);
    }
  });
  test('HEAD is not GET: HEAD /me/ is gated (403 for pending), GET /me/ answers', async () => {
    expect((await h.callPublic('pending', 'HEAD', '/scanner/me/')).status).toBe(403);
    expect((await h.callPublic('pending', 'GET', '/scanner/me/')).status).toBe(200);
    expect((await h.callPublic('sorterA', 'HEAD', '/scanner/me/')).status).toBe(200);
  });
  test('a CORS preflight is the C2 403, with no CORS headers; a signed-in cross-origin OPTIONS gets none either', async () => {
    const pre = await h.callPublic(null, 'OPTIONS', '/scanner/batch/', { headers: { origin: 'https://other.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type' } });
    expect(pre.status).toBe(403); expect(pre.text).toBe(NOT_AUTH); errorHeaders(pre);
    const cors = (r: { headers: Headers }) => [...r.headers.keys()].filter((k) => k.startsWith('access-control-'));
    expect(cors(pre)).toEqual([]);
    const signed = await h.callPublic('sorterA', 'OPTIONS', '/scanner/batch/', { headers: { origin: 'https://other.example', 'access-control-request-method': 'POST' } });
    expect(signed.status).toBe(200); expect(cors(signed)).toEqual([]);
    expect(cors(await h.callPublic('sorterA', 'GET', '/scanner/me/', { headers: { origin: 'https://other.example' } }))).toEqual([]);
  });
  test('(c) the OPTIONS and root bodies carry no store fields', async () => {
    for (const p of ['/scanner/', '/scanner/me/', '/scanner/batch/', '/scanner/store/']) {
      const r = await h.callPublic('sorterA', p === '/scanner/' ? 'GET' : 'OPTIONS', p);
      expect(r.status, p).toBe(200);
      expect(keysDeep(r.json).filter((k) => /^(storeId|storeKnown|timeZone|currency|locale)$/.test(k)), p).toEqual([]);
      expect(r.text, p).not.toMatch(/sto_|America\//);
    }
  });
  test('one inner call per public request, the edge-answered ones included (a single in-process /me)', async () => {
    const seen: string[] = [];
    const counted = createEdge((req, env, ctx) => { seen.push(`${req.method} ${new URL(req.url).pathname}`); return h.app.fetch(req, env as never, ctx as never); }, { spec: SPEC, publicSpec: PUBLIC_SPEC, log: () => {} });
    const tok = (h.tokenOf as any);
    for (const [who, m, p] of [['sorterA', 'GET', '/scanner/batch/'], ['sorterA', 'OPTIONS', '/scanner/batch/'], ['sorterA', 'GET', '/scanner/'], ['sorterA', 'HEAD', '/scanner/me/'],
      ['sorterA', 'GET', '/scanner/me/'], ['sorterA', 'DELETE', '/scanner/batch/'], ['pending', 'OPTIONS', '/scanner/batch/'], ['pending', 'GET', '/scanner/batch/'], [null, 'PUT', '/scanner/me/'], [null, 'GET', '/scanner/batch/']]) {
      seen.length = 0;
      const r = await counted(new Request(`https://scanner.test/api/v1${p}`, { method: m!, headers: who ? { authorization: `Api-Key ${tok[who]}` } : {} }), h.env);
      expect(seen, `${who} ${m} ${p} -> ${r.status}`).toHaveLength(1);
    }
  });
});

describe('A&S #66 review: B3, the page number is checked after auth, role and store', () => {
  test('signed out ?page=0 is the C2 403; pending ?page=0 is the not-allowed 403', async () => {
    const out = await h.callPublic(null, 'GET', '/scanner/batch/?page=0');
    expect(out.status).toBe(403); expect(out.text).toBe(NOT_AUTH);
    const pend = await h.callPublic('pending', 'GET', '/scanner/batch/?page=0');
    expect(pend.status).toBe(403); expect(pend.json).toEqual(NO_PERM);
    const nost = await h.callPublic('nostore', 'GET', '/scanner/batch/?page=abc');
    expect(nost.status).toBe(403); expect(nost.json).toEqual(NO_PERM);
  });
  test('signed in: a bad page number, or a page past the end, is the 404 "Invalid page."; page 1 of an empty list is a 200', async () => {
    for (const pg of ['0', '-1', 'abc', '1.5', '2', '100001']) {
      const r = await h.callPublic('b3Empty', 'GET', `/scanner/batch/?owner=ME&page=${pg}`);
      expect(r.status, pg).toBe(404); expect(r.json, pg).toEqual({ detail: 'Invalid page.' }); errorHeaders(r);
    }
    const one = await h.callPublic('b3Empty', 'GET', '/scanner/batch/?owner=ME&page=1');
    expect(one.status).toBe(200); expect(one.json.results).toEqual([]); expect(one.json.page).toMatchObject({ count: 0, number: 1 });
    expect((await h.callPublic('b3Empty', 'GET', '/scanner/batch/?owner=ME')).status).toBe(200);
  });
  test('the page count is the list\'s own count under the same filter (owner, status)', async () => {
    const n = async (sql: string, ...a: unknown[]) => (await h.db.prepare(sql).bind(...a).first<{ n: number }>())!.n;
    await h.callPublic('sorterA', 'POST', '/scanner/batch/', { body: { condition: 'U' } });
    const all = await h.callPublic('team', 'GET', '/scanner/batch/?owner=ALL');
    expect(all.json.page.count).toBe(await n('SELECT COUNT(*) AS n FROM scan_batches'));
    const mine = await h.callPublic('sorterA', 'GET', '/scanner/batch/?owner=ME');
    expect(mine.json.page.count).toBe(await n('SELECT COUNT(*) AS n FROM scan_batches WHERE owner_user_id = ?', 'usr_sam_test'));
    expect(mine.json.page.count).toBe(mine.json.results.length);
    const open = await h.callPublic('team', 'GET', '/scanner/batch/?owner=ALL&status=OPEN');
    expect(open.json.page.count).toBe(await n("SELECT COUNT(*) AS n FROM scan_batches WHERE status = 'open'"));
    expect(open.json.results.every((b: any) => b.status === 'OPEN')).toBe(true);
    expect(all.json.page.count).toBeGreaterThan(mine.json.page.count);
  });
});

describe('A&S #66 review: the Lows', () => {
  test('L4: api-key header + cookie has no side effects either (no app line, no write)', async () => {
    h.logs.length = 0;
    const before = (await h.db.prepare('SELECT COUNT(*) AS n FROM scan_batches').first<{ n: number }>())!.n;
    const r = await h.callPublic(null, 'POST', '/scanner/batch/', { body: { condition: 'U' }, headers: { 'api-key': (h.tokenOf as any).sorterA, cookie: cookie('sorterA') } });
    expect(r.status).toBe(400);
    expect(h.logs).toHaveLength(1); expect(h.logs[0]).toMatchObject({ route: 'edge', status: 400 });
    expect(JSON.stringify(h.logs)).not.toMatch(/usr_|kid_|pts_test/);
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM scan_batches').first<{ n: number }>())!.n).toBe(before);
  });
  test('L5 + L6: an inner error with none of the standard headers still leaves with all of them, and a fresh request id on the reply that the log line uses', async () => {
    const lines: Record<string, unknown>[] = [];
    const bare = createEdge(async (req) => (new URL(req.url).pathname.endsWith('/batches')
      ? new Response(JSON.stringify({ code: 'forbidden', need: 'batches:read', detail: 'x' }), { status: 403 })
      : new Response('oops', { status: 500 })), { spec: SPEC, publicSpec: PUBLIC_SPEC, log: (l) => lines.push(l) });
    const r = await bare(new Request('https://scanner.test/api/v1/scanner/batch/', { headers: { authorization: 'Api-Key fake' } }), {});
    expect(r.status).toBe(403); expect(await r.json()).toEqual(NO_PERM); errorHeaders(r);
    const rid = r.headers.get('x-request-id');
    expect(lines).toEqual([expect.objectContaining({ request_id: rid, denied_by: 'batches:read' })]);
    const e = await bare(new Request('https://scanner.test/api/v1/scanner/card/crd_x/', { headers: { authorization: 'Api-Key fake' } }), {});
    expect(e.status).toBe(500); expect(await e.json()).toEqual({ detail: 'A server error occurred.' }); errorHeaders(e);
  });
  test('L7: the edge\'s own log line names the public method and path', async () => {
    h.logs.length = 0;
    await h.callPublic('sorterA', 'OPTIONS', '/scanner/batch/');
    await h.callPublic('sorterA', 'GET', '/scanner/');
    await h.callPublic('sorterA', 'DELETE', '/scanner/batch/');
    const edge = h.logs.filter((l) => l.route === 'edge');
    expect(edge.map((l) => `${l.method} ${l.path} ${l.status}`)).toEqual(['OPTIONS /api/v1/scanner/batch/ 200', 'GET /api/v1/scanner/ 200', 'DELETE /api/v1/scanner/batch/ 405']);
  });
});

// API Manager review of #66 at da4548d3 (F8): every 400 the edge can produce has the shape and text the contract documents.
describe('API Manager #66 F8: 400 bodies match the contract', () => {
  const D400: string = PUBLIC_SPEC.paths['/scanner/batch/{batch_id}/card/'].post.responses['400'].description;
  test('two crops on one request: 400 {"crop":["Send 1 crop per request (got 2)."]} through the public route', async () => {
    const made = await h.callPublic('b3Empty', 'POST', '/scanner/batch/', { body: { condition: 'U' } });
    const b = made.json.id;
    await h.callPublic('b3Empty', 'POST', `/scanner/batch/${b}/drawer/`, { body: { code: 'c2' } });
    const fd = form('part=3001,score=0.9'); fd.append('crop', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), 'two.jpg');
    const r = await h.callPublic('b3Empty', 'POST', `/scanner/batch/${b}/card/`, { form: fd });
    expect(r.status).toBe(400); expect(r.json).toEqual({ crop: ['Send 1 crop per request (got 2).'] }); errorHeaders(r);
    expect(D400).toContain('{"crop":["Send 1 crop per request (got N)."]}');
  });
  test('every 400 shape the edge makes is documented, and only ambiguous_credentials is a bare list', async () => {
    const codes = readFileSync(new URL('../slices/bricqer-shape-map-codes.txt', import.meta.url), 'utf8').split('\n').map((l) => l.trim().split(/\s+/)).filter(([st, c]) => st === '400' && c).map(([, c]) => c);
    expect(codes.sort()).toEqual(['ambiguous_credentials', 'idempotency_key_missing', 'invalid_request', 'too_many_crops']);
    const IDEM = 'Send an Idempotency-Key header (8–200 letters, digits, _ . : -).'; // base.ts, as thrown
    const e = (code: string, extra: Record<string, unknown>, op: string) => drfError(400, { code, ...extra }, op, null, new Map()).body;
    const shapes: [string, unknown, unknown][] = [
      ['ambiguous_credentials', e('ambiguous_credentials', { detail: 'x' }, 'scannerGetMe'), AMBIGUOUS],
      ['idempotency_key_missing', e('idempotency_key_missing', { detail: IDEM }, 'scannerCreateBatch'), { 'Idempotency-Key': [IDEM] }],
      ['too_many_crops', e('too_many_crops', { detail: 'Send 1 crop per request (got 3).' }, 'scannerCreateCard'), { crop: ['Send 1 crop per request (got 3).'] }],
      ['invalid_request (field)', e('invalid_request', { errors: [{ field: 'json.name', message: 'Too long' }] }, 'scannerRenameBatch'), { name: ['Too long'] }],
      ['invalid_request (parse)', e('invalid_request', { detail: 'JSON parse error.' }, 'scannerCreateBatch'), { detail: 'JSON parse error.' }],
    ];
    for (const [what, body, want] of shapes) expect(body, what).toEqual(want);
    // and the contract documents each of those shapes and texts
    expect(D400).toContain(JSON.stringify(AMBIGUOUS));
    expect(D400).toContain('`Idempotency-Key`');
    expect(D400).toContain('{"crop":["Send 1 crop per request (got N)."]}');
    expect(D400).toContain('{"detail":"JSON parse error."}');
    // only ambiguous_credentials is a bare list, whatever the code
    for (const c of [...codes, 'something_new']) if (c !== 'ambiguous_credentials') expect(Array.isArray(e(c, { detail: 'x' }, 'scannerCreateBatch')), c).toBe(false);
    // every 400 response in the contract carries the same documented text
    for (const [p, item] of Object.entries<any>(PUBLIC_SPEC.paths)) for (const [m, op] of Object.entries<any>(item)) if (op?.responses?.['400']) expect(op.responses['400'].description, `${m} ${p}`).toBe(D400);
    // live: a body that is not JSON, a missing Idempotency-Key, two credentials
    const bad = await h.callPublic('sorterA', 'POST', '/scanner/batch/', { raw: '{nope', headers: { 'content-type': 'application/json' } });
    expect(bad.status).toBe(400); expect(bad.json).toEqual({ detail: 'JSON parse error.' });
    const nokey = await h.callPublic('sorterA', 'POST', '/scanner/batch/', { body: { condition: 'U' }, key: null });
    expect(nokey.status).toBe(400); expect(nokey.json).toEqual({ 'Idempotency-Key': [IDEM] });
  });
  test('guard: every problem(400) thrown without errors[] in scanner code has its own keyed branch in drfError', () => {
    const edgeSrc = readFileSync(new URL('../src/platform/edge.ts', import.meta.url), 'utf8');
    const files = ['scanner/limits.ts', 'scanner/api.ts', 'platform/base.ts', 'platform/auth.ts', 'platform/security.ts', 'platform/paging.ts', 'platform/edge.ts'];
    for (const f of files) {
      const src = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
      for (const m of src.matchAll(/problem\(400, '([a-z_]+)'(?:, \{([\s\S]*?)\}\))?/g)) {
        if (/errors:/.test(m[2] ?? '')) continue;
        if (m[1] === 'invalid_request') { expect(m[2] ?? '', `${f}: ${m[0]}`).toMatch(/JSON parse error/); continue; } // the one detail-only 400
        expect(edgeSrc, `${f}: ${m[1]} needs a keyed branch`).toContain(`code === '${m[1]}'`);
      }
    }
  });
});

// A&S #66 B5: a body that is not JSON is never parsed before the caller is known. Signed out it is the C2 403, a pending or
// no-store caller gets the not-allowed 403 (the need only in the log), nothing is written and no parse-error text leaks.
describe('A&S #66 B5: an unparseable JSON body does not get ahead of auth', () => {
  const NOPE = { raw: '{nope', headers: { 'content-type': 'application/json' } };
  const SAME_SITE = { origin: 'https://scanner.test', 'sec-fetch-site': 'same-origin' };
  const counts = async () => {
    const tables = (await h.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%' ORDER BY name").all<{ name: string }>()).results.map((t) => t.name);
    const out: Record<string, number> = {};
    for (const t of tables) out[t] = (await h.db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).first<{ n: number }>())!.n;
    // every table, batch rows and the event log (the server's outbox) included; idempotency records too
    expect(Object.keys(out)).toEqual(expect.arrayContaining(['scan_batches', 'scan_events']));
    return out;
  };
  const noParseText = (r: { text: string; headers: Headers }, what: string) => {
    expect(r.text, what).not.toMatch(/parse/i);
    expect(JSON.stringify([...r.headers.entries()]), what).not.toMatch(/parse/i);
  };
  test('signed out: the byte-identical C2 403, same headers as the standard signed-out 403; nothing written', async () => {
    const before = await counts();
    const base = await h.callPublic(null, 'POST', '/scanner/batch/', { body: { condition: 'U' } });
    const r = await h.callPublic(null, 'POST', '/scanner/batch/', NOPE);
    expect(base.status).toBe(403); expect(base.text).toBe(NOT_AUTH);
    expect(r.status).toBe(403); expect(r.text).toBe(base.text); errorHeaders(r);
    const hdrs = (x: { headers: Headers }) => [...x.headers.entries()].filter(([k]) => k !== 'x-request-id');
    expect(hdrs(r)).toEqual(hdrs(base));
    noParseText(r, 'signed out');
    expect(await counts()).toEqual(before);
  });
  test('pending and no-store, by key and by cookie: the not-allowed 403 with the need only in the log; nothing written', async () => {
    const before = await counts();
    for (const [who, need] of [['pending', 'role'], ['nostore', 'store']] as const) {
      for (const via of ['key', 'cookie'] as const) {
        const what = `${who} via ${via}`;
        h.logs.length = 0;
        const r = await h.callPublic(who, 'POST', '/scanner/batch/', { ...NOPE, via, headers: { ...NOPE.headers, ...(via === 'cookie' ? SAME_SITE : {}) } });
        expect(r.status, what).toBe(403); expect(r.json, what).toEqual(NO_PERM); errorHeaders(r);
        const denied = h.logs.filter((l) => 'denied_by' in l);
        expect(denied.map((l) => l.denied_by), what).toEqual([need]);
        expect(denied[0], what).toMatchObject({ request_id: r.headers.get('x-request-id') });
        expect(r.text, what).not.toMatch(/role|store|need|scope/i);
        noParseText(r, what);
        expect(JSON.stringify(h.logs), what).not.toMatch(/JSON parse error/);
      }
    }
    expect(await counts()).toEqual(before);
  });
});

// N11 (API Manager): the request events[].type list is marked extensible in the contract, and an unknown type is still a 200
// with the event in `rejected` (never a 400), so the marker is true to behavior.
describe('N11: the request events[].type list is x-extensible', () => {
  test('the contract marks it with the x-extensible vendor extension and says so in words, like the other open lists', () => {
    const t = PUBLIC_SPEC.components.schemas.ScannerAppendEventsRequest.properties.events.items.properties.type;
    expect(t['x-extensible']).toBe(true);
    expect(t.enum.length).toBeGreaterThan(0);
    expect(t.description).toMatch(/extensible/);
    const marked: string[] = [];
    const walk = (v: any, at: string) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'x-extensible') marked.push(at); walk(x, `${at}/${k}`); } };
    walk(PUBLIC_SPEC, '#');
    expect(marked).toContain('#/components/schemas/ScannerAppendEventsRequest/properties/events/items/properties/type'); // the same marker the badge, tone, values-reason and rejected-reason lists already use
    const file = JSON.parse(readFileSync(new URL('../contract/openapi.json', import.meta.url), 'utf8'));
    expect(file.components.schemas.ScannerAppendEventsRequest.properties.events.items.properties.type['x-extensible']).toBe(true);
    const merged = JSON.parse(readFileSync(new URL('../../../spec/openapi.json', import.meta.url), 'utf8'));
    expect(JSON.stringify(merged)).toContain('"x-extensible":true');
  });
  test('a type outside the list is a 200 with the event rejected, not a 400', async () => {
    const made = await h.callPublic('n11Sorter', 'POST', '/scanner/batch/', { body: { condition: 'U' } });
    expect(made.status, made.text).toBe(201);
    const r = await h.callPublic('n11Sorter', 'POST', `/scanner/batch/${made.json.id}/event/`, { body: { events: [{ clientEventId: 'n11-later-type-1', type: 'scanner:somethingLater', payload: {} }] } });
    expect(r.status, r.text).toBe(200);
    expect(r.json.rejected).toEqual([expect.objectContaining({ clientEventId: 'n11-later-type-1' })]);
  });
});
