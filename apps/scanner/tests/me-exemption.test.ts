// A&S #61 NO-GO (5d3a29cb): pins the GET /scanner/me exemption from the role and store steps (API-O5-O6 C1). Only an exact
// `GET /api/v1/scanner/me` skips them; every near-miss path and every other method on /me still answers 403 with the
// right `need` (never 404, never the /me body). A pending account and an unknown-store sorter, by key and by cookie.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { DEFAULT_STORES } from '../src/scanner/tenant';
import { type H, conforms, setup } from './helpers/harness';

let h: H;
beforeAll(async () => { h = await setup(); });
afterAll(async () => { await h.close(); });
const SAME = { origin: 'http://localhost' };
const CASES = [{ who: 'pending', need: 'role' }, { who: 'nostore', need: 'store' }] as const;
const VIAS = ['key', 'cookie'] as const;

describe.each(CASES)('$who ($need)', ({ who, need }) => {
  describe.each(VIAS)('by %s', (via) => {
    test('near-miss paths are 403 with the right need, not 404', async () => {
      for (const p of ['/scanner/me/', '/scanner/ME', '/scanner/me/x', '/scanner//me', '/scanner/me.json']) {
        const r = await h.call(who, 'GET', p, { via, headers: SAME });
        expect(r.status, p).toBe(403); expect(r.json, p).toMatchObject({ code: 'forbidden', need }); expect(r.json.user, p).toBeUndefined();
      }
    });
    test('every other method on /scanner/me is 403 with the right need', async () => {
      for (const m of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
        const r = await h.call(who, m, '/scanner/me', { via, headers: SAME, body: {} });
        expect(r.status, m).toBe(403); expect(r.json, m).toMatchObject({ code: 'forbidden', need }); expect(r.json.user, m).toBeUndefined();
      }
      // HEAD has no body: a 403 (the /me handler would answer 200) proves it went through the gate.
      const head = await h.call(who, 'HEAD', '/scanner/me', { via, headers: SAME });
      expect(head.status).toBe(403); expect(head.text).toBe('');
    });
    test('GET /scanner/me answers 200 with exact key sets, no scopes and nothing about any store', async () => {
      const r = conforms(await h.call(who, 'GET', '/scanner/me', { via, headers: SAME }), 'GET', '/scanner/me');
      expect(r.status).toBe(200);
      expect(Object.keys(r.json).sort()).toEqual(['key', 'object', 'store_known', 'user']);
      expect(Object.keys(r.json.user).sort()).toEqual(['id', 'name', 'role']);
      expect(Object.keys(r.json.key).sort()).toEqual(['id', 'mode', 'scopes']);
      expect(r.json.key.scopes).toEqual([]);
      expect(r.json.store_known).toBe(who === 'pending' ? true : false);
      expect(r.json.user.role).toBe(who === 'pending' ? 'pending' : 'sorter');
      const leaks = [/sto_/i, /time_?zone/i, /America\//, /currency/i, /\bUSD\b/, /locale/i, /\ben-US\b/];
      for (const s of DEFAULT_STORES.values()) leaks.push(new RegExp(s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
      for (const re of leaks) expect(r.text, String(re)).not.toMatch(re);
    });
  });
});

test('a store-known sorter keeps its role scopes on /me; an unknown-store sorter with the same role gets [] (A&S item 2)', async () => {
  const ok = await h.call('sorterA', 'GET', '/scanner/me');
  expect(ok.json.store_known).toBe(true); expect(ok.json.key.scopes.length).toBeGreaterThan(0);
  const none = await h.call('nostore', 'GET', '/scanner/me');
  expect(none.json.user.role).toBe(ok.json.user.role); expect(none.json.store_known).toBe(false); expect(none.json.key.scopes).toEqual([]);
});
