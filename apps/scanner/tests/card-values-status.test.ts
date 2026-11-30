// Card-data v2 item 2 (BRIEF-card-data-v2-20261130 §7a and §10 step 2, API-RULES §8.3): include[]=values is a request the
// server may refuse. Every card and the card list say whether values were requested, granted, and why not.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type H, addCard, batchWithDrawer, conforms, setup } from './helpers/harness';

let h: H;
let batchId: string;
let cardId: string;
beforeAll(async () => {
  h = await setup();
  const { batch } = await batchWithDrawer(h, 'sorterA');
  batchId = batch.id;
  const c = await addCard(h, batchId, 'part=3001,score=0.9');
  expect(c.status, c.text).toBe(201);
  cardId = c.json.id;
});
afterAll(async () => { await h.close(); });

const LIST = '/scanner/batches/{batch_id}/cards';
const ONE = '/scanner/cards/{card_id}';
const list = (who: 'sorterA' | 'team' | 'admin', q = '') => h.call(who, 'GET', `/scanner/batches/${batchId}/cards${q}`);
const one = (who: 'sorterA' | 'team' | 'admin', q = '') => h.call(who, 'GET', `/scanner/cards/${cardId}${q}`);
const hasKey = (x: unknown, key: string): boolean =>
  Array.isArray(x) ? x.some((v) => hasKey(v, key)) : !!x && typeof x === 'object' && Object.entries(x).some(([k, v]) => k === key || hasKey(v, key));

describe('values status per role', () => {
  test('sorter asks for values: refused with reason "role", and no value_cents anywhere in the card or the list', async () => {
    const l = conforms(await list('sorterA', '?include[]=values'), 'GET', LIST);
    expect(l.status).toBe(200);
    expect(l.json.values).toEqual({ requested: true, granted: false, reason: 'role' });
    expect(l.json.data.map((c: any) => c.values)).toEqual([{ requested: true, granted: false, reason: 'role' }]);
    const c = conforms(await one('sorterA', '?include[]=values'), 'GET', ONE);
    expect(c.json.values).toEqual({ requested: true, granted: false, reason: 'role' });
    for (const body of [l.json, c.json]) { expect(hasKey(body, 'value_cents')).toBe(false); expect(hasKey(body, 'currency')).toBe(false); }
  });

  for (const who of ['team', 'admin'] as const) {
    test(`${who} asks for values: granted, reason null, value_cents and currency on the card`, async () => {
      const l = conforms(await list(who, '?include[]=values'), 'GET', LIST);
      expect(l.json.values).toEqual({ requested: true, granted: true, reason: null });
      expect(l.json.data[0].values).toEqual({ requested: true, granted: true, reason: null });
      expect(l.json.data[0]).toHaveProperty('value_cents');
      expect(l.json.data[0].currency).toBe('USD');
      const c = conforms(await one(who, '?include[]=values'), 'GET', ONE);
      expect(c.json.values).toEqual({ requested: true, granted: true, reason: null });
      expect(c.json).toHaveProperty('value_cents');
    });
  }

  for (const who of ['sorterA', 'team', 'admin'] as const) {
    test(`${who} does not ask: requested false, reason "not_requested", no value_cents`, async () => {
      const l = conforms(await list(who), 'GET', LIST);
      expect(l.json.values).toEqual({ requested: false, granted: false, reason: 'not_requested' });
      expect(l.json.data[0].values).toEqual({ requested: false, granted: false, reason: 'not_requested' });
      const c = conforms(await one(who), 'GET', ONE);
      expect(c.json.values).toEqual({ requested: false, granted: false, reason: 'not_requested' });
      for (const body of [l.json, c.json]) expect(hasKey(body, 'value_cents')).toBe(false);
    });
  }
});

describe('unknown include', () => {
  test('include[]=bogus is 400 invalid_request with errors[] on the list, the card and the batch', async () => {
    for (const [path, tpl] of [[`/scanner/batches/${batchId}/cards`, LIST], [`/scanner/cards/${cardId}`, ONE], [`/scanner/batches/${batchId}`, '/scanner/batches/{batch_id}']]) {
      for (const q of ['?include[]=bogus', '?include[]=values&include[]=bogus']) {
        const r = conforms(await h.call('team', 'GET', `${path}${q}`), 'GET', tpl);
        expect(r.status, `${path}${q}`).toBe(400);
        expect(r.json.code).toBe('invalid_request');
        expect(r.json.errors).toEqual([expect.objectContaining({ field: expect.stringMatching(/include/) })]);
      }
    }
  });
});

describe('other card responses', () => {
  test('batch expand[]=cards carries the same status per card', async () => {
    const s = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${batchId}?expand[]=cards&include[]=values`), 'GET', '/scanner/batches/{batch_id}');
    expect(s.json.cards[0].values).toEqual({ requested: true, granted: false, reason: 'role' });
    const t = conforms(await h.call('team', 'GET', `/scanner/batches/${batchId}?expand[]=cards&include[]=values`), 'GET', '/scanner/batches/{batch_id}');
    expect(t.json.cards[0].values).toEqual({ requested: true, granted: true, reason: null });
  });
  test('a write route (no include[]) answers not_requested', async () => {
    const r = conforms(await h.call('sorterA', 'PATCH', `/scanner/cards/${cardId}`, { body: { note: 'checked' } }), 'PATCH', ONE);
    expect(r.status, r.text).toBe(200);
    expect(r.json.values).toEqual({ requested: false, granted: false, reason: 'not_requested' });
  });
});
