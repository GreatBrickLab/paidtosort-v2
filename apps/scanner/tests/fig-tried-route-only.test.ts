// A&S proposed lock for PR #34 (not part of the PR). The fig_tried marker is a card.updated event. A device can neither post it
// (to block "This is a minifig" on a card) nor smuggle it in another event type. Today nothing fails if card.updated becomes a client type.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { setup, batchWithDrawer, addCard, crop, type H } from './helpers/harness';
let h: H;
beforeAll(async () => { h = await setup({ limit: 100 }); });
afterAll(async () => { await h.close(); });
describe('fig_tried is route-only', () => {
  test('LOCK fig-tried-route-only: card.updated is never accepted from a device, and no other event type can carry fig_tried', async () => {
    const { batch } = await batchWithDrawer(h);
    const c = (await addCard(h, batch.id, 'low')).json;
    const post = async (events: unknown[]) => (await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/events`, { body: { events } })).json;
    const r = await post([
      { client_event_id: 'forge-0001-aaaa', type: 'card.updated', payload: { card_id: c.id, fig_tried: true } },
      { client_event_id: 'forge-0002-aaaa', type: 'card.updated', payload: { card_id: c.id, identify: { status: 'none' }, kind: 'fig' } },
      { client_event_id: 'forge-0003-aaaa', type: 'card.edited', payload: { card_id: c.id, field: 'qty', to: 2, fig_tried: true } },
      { client_event_id: 'forge-0004-aaaa', type: 'card.decided', payload: { card_id: c.id, state: 'dropped', fig_tried: true } },
    ]);
    expect(r.rejected.map((x: any) => [x.client_event_id, x.reason])).toEqual([
      ['forge-0001-aaaa', 'route_only'], ['forge-0002-aaaa', 'route_only'], ['forge-0003-aaaa', 'unknown_payload_key'], ['forge-0004-aaaa', 'unknown_payload_key']]);
    expect(r.acks).toEqual([]);
    const ev = (await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/events`)).json.data;
    expect(ev.some((e: any) => e.payload?.fig_tried)).toBe(false);
    const ok = await h.call('sorterA', 'POST', `/scanner/cards/${c.id}/as-fig`, { form: crop('none') });
    expect(ok.status).toBe(200); // the forged markers did not block the one real try
  });
});
