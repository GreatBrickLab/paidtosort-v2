// A&S PR #44 review: proposed locks for L-56 gaps found by mutation (M3, M4b, M12, M14).
// LOCK fig-completion-order-first - a part that an open order needs is never offered for, or used for, a held fig (server, not only the view).
// LOCK fig-completion-one-slot-across-batches: a piece found for a held fig in an earlier batch keeps that slot filled in the owner's later batches.
// LOCK fig-completion-not-processed - a held fig in a processed batch is never offered or used.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type H, addCard, batchWithDrawer, setup } from './helpers/harness';
import { FixtureCatalog } from '../src/scanner/adapters/catalog';

let h: H;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { vi.restoreAllMocks(); await h.close(); });
const HEAD = { part_no: '3626', color_id: 3, qty: 1 };

async function heldFig() {
  const first = await batchWithDrawer(h);
  const fig = (await addCard(h, first.batch.id, 'fig')).json.id;
  expect((await h.call('sorterA', 'POST', `/scanner/cards/${fig}/hold`, { body: { reason: 'missing_piece', missing: [HEAD] } })).status).toBe(200);
  expect((await h.call('sorterA', 'POST', `/scanner/batches/${first.batch.id}/finish`)).status).toBe(200);
  return { fig, figBatch: first.batch.id };
}
const use = (card: string, f: { fig: string; figBatch: string }) => h.call('sorterA', 'POST', `/scanner/cards/${card}/use-for-fig`, { body: { fig_card_id: f.fig, fig_batch_id: f.figBatch } });

describe('A&S #44 fig completion locks', () => {
  test('LOCK fig-completion-order-first: a part that an open order needs is never offered for, or used for, a held fig', async () => {
    const orders = FixtureCatalog.prototype.openOrdersNeeding;
    vi.spyOn(FixtureCatalog.prototype, 'openOrdersNeeding').mockImplementation(function (this: FixtureCatalog, p: string, c: number | null) {
      return p === '3626' && c === 3 ? [{ order_ref: 'ORD-TEST-9', qty: 1 }] : orders.call(this, p, c);
    });
    const f = await heldFig();
    const later = await batchWithDrawer(h);
    const head = (await addCard(h, later.batch.id, 'part=3626')).json;
    expect(head).toMatchObject({ badges: ['wanted'], fig_match: null, allowed_decisions: ['set_aside'] });
    expect((await h.call('team', 'GET', `/scanner/cards/${head.id}`)).json).toMatchObject({ badges: ['order_needs'], fig_match: null });
    const r = await use(head.id, f);
    expect(r.status).toBe(409);
    expect(r.json.code).toBe('decision_not_allowed');
    expect(r.text).not.toMatch(/ORD-|order/i);
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${head.id}`)).json).toMatchObject({ state: 'pending', completes: null });
    expect((await h.call('admin', 'GET', '/scanner/finds?type=fig_completion')).json.data).toEqual([]);
  });

  test('LOCK fig-completion-one-slot-across-batches: a piece found in an earlier batch keeps that slot filled in later batches', async () => {
    const f = await heldFig();
    const b1 = await batchWithDrawer(h);
    const p1 = (await addCard(h, b1.batch.id, 'part=3626')).json.id;
    expect((await use(p1, f)).status).toBe(200);
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${b1.batch.id}/finish`)).status).toBe(200);
    const b2 = await batchWithDrawer(h);
    const p2 = (await addCard(h, b2.batch.id, 'part=3626')).json;
    expect(p2.fig_match).toBeNull();
    expect(p2.badges).not.toContain('held_fig');
    expect((await use(p2.id, f)).json.code).toBe('no_fig_match');
    expect((await h.call('admin', 'GET', '/scanner/finds?type=fig_completion')).json.data).toHaveLength(1);
  });

  test('LOCK fig-completion-not-processed: a held fig in a processed batch is never offered or used', async () => {
    const f = await heldFig();
    expect((await h.call('admin', 'POST', `/scanner/batches/${f.figBatch}/processed`)).status).toBe(200);
    const later = await batchWithDrawer(h);
    const p = (await addCard(h, later.batch.id, 'part=3626')).json;
    expect(p.fig_match).toBeNull();
    expect((await use(p.id, f)).json.code).toBe('no_fig_match');
  });
});
