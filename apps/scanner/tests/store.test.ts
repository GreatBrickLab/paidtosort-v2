// Card-data v2 item 4 (BRIEF-card-data-v2-20261130 §5 and §10 step 4, API-RULES §5): the caller's store settings.
// The store is bound from the principal through the tenant-scoped helper, never from a request value.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createApp } from '../src/app';
import { FixtureCatalog } from '../src/scanner/adapters/catalog';
import type { Principal } from '../src/platform/auth';
import { DEFAULT_STORES, type StoreSettings, storeOf } from '../src/scanner/tenant';
import { FakeLocalVerifier } from './helpers/fake-auth';
import { SESSION_COOKIE } from '../src/platform/security';
import { ApiError } from '../src/platform/problem';
import { type H, PEOPLE, conforms, setup } from './helpers/harness';

const PATH = '/scanner/store';
let h: H;
beforeAll(async () => { h = await setup(); });
afterAll(async () => { await h.close(); });

describe('GET /scanner/store (single store, before phase 1)', () => {
  test('every scanner role gets the store: America/Chicago, USD, en-US', async () => {
    for (const who of ['sorterA', 'team', 'admin'] as const) {
      const r = conforms(await h.call(who, 'GET', PATH), 'GET', PATH);
      expect(r.json).toEqual({ object: 'store', id: 'sto_greatbricklab', name: 'Great Brick Lab', time_zone: 'America/Chicago', currency: 'USD', locale: 'en-US' });
      expect(r.headers.get('cache-control')).toBe('private, no-store');
    }
  });
  test('works with the session cookie too', async () => {
    const r = await h.call('sorterA', 'GET', PATH, { via: 'cookie' });
    expect(r.status).toBe(200); expect(r.json.time_zone).toBe('America/Chicago');
  });
  test('no credential → 403 (never 401, ruling C2); pending role → 403', async () => {
    const out = await h.callPublic(null, 'GET', `${PATH}/`);
    expect(out.status).toBe(403); expect(out.json).toEqual({ detail: 'Authentication credentials were not provided.' }); expect(out.headers.get('www-authenticate')).toBeNull();
    const pending = await h.callPublic('pending', 'GET', `${PATH}/`);
    expect(pending.status).toBe(403); expect(pending.json).toEqual({ detail: 'You do not have permission to perform this action.' });
  });
  test('a store_id sent in the query or a header is ignored (GET has no body; the handler reads no request values)', async () => {
    const other = 'sto_otherstore0001';
    const base = (await h.call('sorterA', 'GET', PATH)).json;
    for (const r of [
      await h.call('sorterA', 'GET', `${PATH}?store_id=${other}`),
      await h.call('sorterA', 'GET', `${PATH}?store=${other}&time_zone=Europe/Paris`),
      await h.call('sorterA', 'GET', PATH, { headers: { 'x-store-id': other, 'store-id': other } }),
    ]) { expect(r.status).toBe(200); expect(r.json).toEqual(base); }
  });
  test('a principal whose store_id the registry does not know fails closed (403, need store)', () => {
    const p = { ...PEOPLE.sorterA, store_id: 'sto_unknownstore01' } as Principal;
    let err: unknown;
    try { storeOf(p, DEFAULT_STORES); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403); expect((err as ApiError).extras.need).toBe('store');
  });
});

describe('two stores (phase 1 shape: store_id on the principal)', () => {
  const A: StoreSettings = { id: 'sto_storeaaaaaaaa', name: 'Store A', time_zone: 'America/Chicago', currency: 'USD', locale: 'en-US' };
  const B: StoreSettings = { id: 'sto_storebbbbbbbb', name: 'Store B', time_zone: 'Europe/Berlin', currency: 'EUR', locale: 'de-DE' };
  const tokA = 'pts_test_storeAsessionAAAAAAAA'; const tokB = 'pts_test_storeBsessionBBBBBBBB';
  const pA = { ...PEOPLE.team, store_id: A.id } as Principal; const pB = { ...PEOPLE.team, user_id: 'usr_b_test', store_id: B.id } as Principal;
  const app = createApp({ testDirect: true, verifier: new FakeLocalVerifier({ [tokA]: pA, [tokB]: pB }),
    deps: { catalog: new FixtureCatalog(), stores: new Map([[A.id, A], [B.id, B]]) } });
  const get = async (tok: string, path = `/api/v1${PATH}`, headers: Record<string, string> = {}) => {
    const r = await app.request(path, { headers: { cookie: `${SESSION_COOKIE}=${tok}`, ...headers } }, {});
    return { status: r.status, json: await r.json() as any };
  };

  test('LOCK store-from-session: store A\'s session cannot read store B\'s settings, whatever store id it sends', async () => {
    const a = await get(tokA); expect(a.status).toBe(200); expect(a.json.id).toBe(A.id);
    const tries = [
      await get(tokA, `/api/v1${PATH}?store_id=${B.id}`),
      await get(tokA, `/api/v1${PATH}?store=${B.id}`),
      await get(tokA, `/api/v1${PATH}`, { 'x-store-id': B.id }),
    ];
    for (const r of tries) { expect(r.status).toBe(200); expect(r.json.id).toBe(A.id); expect(JSON.stringify(r.json)).not.toContain('Store B'); }
    const b = await get(tokB); expect(b.json).toEqual({ object: 'store', ...B });
  });
});
