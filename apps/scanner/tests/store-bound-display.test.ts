// LOCK store-bound-display (A&S PR57 M3, Web Boss 4:04 PM brief item 4a). Two stores with different time zones and locales:
// each session gets its own store's time_zone and text on card, card list, batch, batch expand and batch list. Store or zone
// values in the query or headers are ignored. Kills: zone ignores the principal (Z1), zone falls back to the default store
// (Z2, see the unknown-store lock in security.test), cards use a default zone (Z3).
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Principal } from '../src/platform/auth';
import { type DisplayCtx, timeText } from '../src/scanner/display';
import { DEFAULT_STORES, type StoreSettings, checkStores } from '../src/scanner/tenant';
import { type H, PEOPLE, addCard, batchWithDrawer, conforms, setup } from './helpers/harness';

const A: StoreSettings = { id: 'sto_storeaaaaaaaa', name: 'Store A', time_zone: 'America/New_York', currency: 'USD', locale: 'en-US' };
const B: StoreSettings = { id: 'sto_storebbbbbbbb', name: 'Store B', time_zone: 'Asia/Tokyo', currency: 'JPY', locale: 'de-DE' };
const NOW = new Date('2026-12-31T20:30:00.000Z'); // Dec 31 in New York, already Jan 1 in Tokyo
const ctx = (s: StoreSettings): DisplayCtx => ({ time_zone: s.time_zone, locale: s.locale, now: NOW });

let h: H; let batchId = ''; let cardId = '';
beforeAll(async () => {
  // Same user in both stores (so both can read the one batch); only the session's store differs.
  h = await setup({ now: () => NOW, stores: new Map([...DEFAULT_STORES, [A.id, A], [B.id, B]]),
    people: { atA: { ...PEOPLE.sorterA, store_id: A.id } as Principal, atB: { ...PEOPLE.sorterA, store_id: B.id } as Principal } });
  const b = await batchWithDrawer(h, 'sorterA'); batchId = b.batch.id;
  cardId = (await addCard(h, batchId)).json.id;
});
afterAll(async () => { await h.close(); });

const reads = async (who: string, q = '', headers: Record<string, string> = {}) => {
  const card = conforms(await h.call(who, 'GET', `/scanner/cards/${cardId}${q}`, { headers }), 'GET', '/scanner/cards/{card_id}').json;
  const list = conforms(await h.call(who, 'GET', `/scanner/batches/${batchId}/cards${q}`, { headers }), 'GET', '/scanner/batches/{batch_id}/cards').json.data[0];
  const batch = conforms(await h.call(who, 'GET', `/scanner/batches/${batchId}${q}`, { headers }), 'GET', '/scanner/batches/{batch_id}').json;
  const exp = conforms(await h.call(who, 'GET', `/scanner/batches/${batchId}?expand[]=cards${q ? `&${q.slice(1)}` : ''}`, { headers }), 'GET', '/scanner/batches/{batch_id}').json;
  const blist = conforms(await h.call(who, 'GET', `/scanner/batches${q}`, { headers }), 'GET', '/scanner/batches').json.data.find((x: any) => x.id === batchId);
  return { card, list, batch, exp, blist };
};
const expectStore = (r: Awaited<ReturnType<typeof reads>>, s: StoreSettings) => {
  const z = ctx(s);
  for (const c of [r.card, r.list, r.exp.cards[0]]) {
    expect(c.display.time_zone).toBe(s.time_zone);
    expect(c.display.created_at_text).toBe(timeText(c.created_at, z, false, NOW));
  }
  for (const b of [r.batch, r.exp, r.blist]) {
    expect(b.display.time_zone).toBe(s.time_zone);
    expect(b.display.created_at_text).toBe(timeText(b.created_at, z, true, NOW));
  }
};

describe('LOCK store-bound-display', () => {
  test("store A's session gets A's zone and text, store B's gets B's, on card, card list, batch, batch expand and batch list", async () => {
    const a = await reads('atA'); const b = await reads('atB');
    expectStore(a, A); expectStore(b, B);
    expect(a.card.display.created_at_text).not.toBe(b.card.display.created_at_text);
    expect(b.card.display.created_at_text).toMatch(/^1\. Jan/); // Tokyo, de-DE: already Jan 1 there
  });
  test('store or zone values in the query or headers are ignored', async () => {
    const q = `?store_id=${B.id}&store=${B.id}&time_zone=Asia/Tokyo&tz=Asia/Tokyo`;
    const hdr = { 'x-store-id': B.id, 'x-time-zone': 'Asia/Tokyo', 'accept-language': 'de-DE' };
    expectStore(await reads('atA', q, hdr), A);
    expectStore(await reads('atB', q.replaceAll(B.id, A.id).replaceAll('Asia/Tokyo', 'America/New_York'), { ...hdr, 'x-store-id': A.id }), B);
  });
});

describe('store registry check (A&S PR57 L1)', () => {
  test('valid stores pass; a bad time zone or locale is a clear config error', () => {
    expect(checkStores(new Map([[A.id, A], [B.id, B]])).size).toBe(2);
    for (const bad of [{ ...A, time_zone: 'Mars/Olympus' }, { ...A, time_zone: '' }, { ...A, locale: 'not a locale!' }])
      expect(() => checkStores(new Map([[A.id, bad]]))).toThrow(/invalid time_zone or locale/);
  });
});
