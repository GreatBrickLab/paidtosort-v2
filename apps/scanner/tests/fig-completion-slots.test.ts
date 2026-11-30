// Slice 6c.5 (A&S #44 L1, Web Boss's missing-piece-found line): a filled slot is looked up directly, however many newer batches
// there are, and the held fig shows where its missing piece went.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Store } from '../src/scanner/store';
import { foundPieces } from '../src/scanner/fig-completion';
import { reduce } from '../src/scanner/reducer';
import { type H, addCard, batchWithDrawer, conforms, setup } from './helpers/harness';

let h: H;
beforeEach(async () => { h = await setup({ limit: 10000, perMinute: 10000, globalPerMinute: 10000, globalPerHour: 10000 }); });
afterEach(async () => { await h.close(); });
const HEAD = { part_no: '3626', color_id: 3, qty: 1 };
const hold = (fig: string) => h.call('sorterA', 'POST', `/scanner/cards/${fig}/hold`, { body: { reason: 'missing_piece', missing: [HEAD] } });
const use = (card: string, fig: string, figBatch: string) => h.call('sorterA', 'POST', `/scanner/cards/${card}/use-for-fig`, { body: { fig_card_id: fig, fig_batch_id: figBatch } });
const finish = (b: string) => h.call('sorterA', 'POST', `/scanner/batches/${b}/finish`);

describe('Held fig completion slots (slice 6c.5)', () => {
  test('LOCK fig-slot-lookup-unlimited: a slot filled for a held fig stays filled when more than 20 newer batches hold completions and the fig batch is reopened', async () => {
    const first = await batchWithDrawer(h);
    const fig = (await addCard(h, first.batch.id, 'fig')).json.id;
    expect((await hold(fig)).status).toBe(200);
    expect((await finish(first.batch.id)).status).toBe(200);
    const b1 = await batchWithDrawer(h);
    const p1 = (await addCard(h, b1.batch.id, 'part=3626')).json.id;
    expect((await use(p1, fig, first.batch.id)).status).toBe(200);
    expect((await finish(b1.batch.id)).status).toBe(200);
    for (let i = 0; i < 21; i++) { // other figs, each completed inside its own batch: newer than the fill above, each with a completion find
      const b = await batchWithDrawer(h);
      const f = (await addCard(h, b.batch.id, 'fig')).json.id;
      expect((await hold(f)).status).toBe(200);
      const p = (await addCard(h, b.batch.id, 'part=3626')).json;
      expect(p.fig_match, `filler ${i}`).toMatchObject({ fig_card_id: f });
      expect((await use(p.id, f, b.batch.id)).status).toBe(200);
      expect((await finish(b.batch.id)).status).toBe(200);
    }
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${first.batch.id}/reopen`)).status).toBe(200);
    await h.call('sorterA', 'POST', `/scanner/batches/${first.batch.id}/drawers`, { body: { code: 'test-z9' } });
    const again = (await addCard(h, first.batch.id, 'part=3626')).json;
    expect(again.fig_match).toBeNull();
    expect(again.badges).not.toContain('held_fig');
    expect((await use(again.id, fig, first.batch.id)).json.code).toBe('no_fig_match');
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${fig}`)).json.missing_found).toEqual([expect.objectContaining({ part_no: '3626', batch_name: b1.batch.name })]);
  }, 120_000);

  test('LOCK held-fig-missing-found: a held fig shows where its missing piece was set aside, to the owner and to team and admin, never to another sorter, and with no money', async () => {
    const first = await batchWithDrawer(h);
    const fig = (await addCard(h, first.batch.id, 'fig')).json.id;
    await hold(fig);
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${fig}`)).json.missing_found).toBeNull();
    expect((await finish(first.batch.id)).status).toBe(200);
    const b1 = await batchWithDrawer(h);
    const piece = (await addCard(h, b1.batch.id, 'part=3626')).json.id;
    expect((await use(piece, fig, first.batch.id)).status).toBe(200);
    const want = [{ part_no: '3626', name: 'Minifigure, Head', color_id: 3, color_name: 'Yellow', batch_name: b1.batch.name, drawer_code: 'TEST-A1' }];
    for (const who of ['sorterA', 'team', 'admin'] as const) {
      const card = conforms(await h.call(who, 'GET', `/scanner/cards/${fig}?include[]=values`), 'GET', '/scanner/cards/{card_id}').json;
      expect(card, who).toMatchObject({ state: 'set_aside', held: true, missing_found: want });
      expect(JSON.stringify(card.missing_found), who).not.toMatch(/cents|currency|value/);
    }
    expect((await h.call('sorterB', 'GET', `/scanner/cards/${fig}`)).status).toBe(404);
    expect((await h.call('sorterB', 'GET', `/scanner/batches/${first.batch.id}/cards`)).status).toBe(404);
    for (const who of ['team', 'admin'] as const) {
      const row = conforms(await h.call(who, 'GET', '/scanner/finds?type=held'), 'GET', '/scanner/finds').json.data.find((x: { card_id: string }) => x.card_id === fig);
      expect(row, who).toMatchObject({ type: 'held', missing_found: want });
    }
    expect((await h.call('sorterA', 'GET', '/scanner/finds?type=held')).status).toBe(403);
    expect((await h.call('admin', 'GET', '/scanner/finds?type=parts_we_need')).json.data.every((x: { missing_found: unknown }) => x.missing_found === null)).toBe(true);
    // Undoing the piece takes the line away; the fig stays held throughout.
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${piece}/reopen`)).status).toBe(200);
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${fig}`)).json).toMatchObject({ held: true, missing_found: null });
    expect((await h.call('team', 'GET', '/scanner/finds?type=held')).json.data[0].missing_found).toBeNull();
  });

  test('LOCK fig-completion-count-reliable: a batch\'s fig_completion count in its summary follows every write path, so the slot lookup can filter on it', async () => {
    const count = async (b: string) => JSON.parse((await h.db.prepare('SELECT summary_json FROM scan_batches WHERE id = ?').bind(b).first<{ summary_json: string }>())!.summary_json).finds_count.fig_completion;
    const first = await batchWithDrawer(h);
    const fig = (await addCard(h, first.batch.id, 'fig')).json.id;
    await hold(fig);
    expect((await finish(first.batch.id)).status).toBe(200);
    const b1 = await batchWithDrawer(h);
    const piece = (await addCard(h, b1.batch.id, 'part=3626')).json.id;
    expect(await count(b1.batch.id)).toBe(0);
    expect((await use(piece, fig, first.batch.id)).status).toBe(200); // the route path
    expect(await count(b1.batch.id)).toBe(1);
    const store = new Store(h.db);
    const owner = (await h.call('sorterA', 'GET', `/scanner/batches/${b1.batch.id}`)).json.owner.id;
    expect(await store.batchesFillingFigsIn(owner, [first.batch.id])).toEqual([b1.batch.id]);
    const sync = (type: string, payload: Record<string, unknown>, key: string) => h.call('sorterA', 'POST', `/scanner/batches/${b1.batch.id}/events`, { body: { events: [{ client_event_id: key, type, payload }] } });
    expect((await sync('card.reopened', { card_id: piece }, 'cnt-sync-0001')).json.rejected).toEqual([]); // the device sync path
    expect(await count(b1.batch.id)).toBe(0);
    expect(await store.batchesFillingFigsIn(owner, [first.batch.id])).toEqual([]);
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${piece}`)).json.fig_match).toMatchObject({ fig_card_id: fig });
    expect((await use(piece, fig, first.batch.id)).status).toBe(200);
    expect((await finish(b1.batch.id)).status).toBe(200);
    expect(await count(b1.batch.id)).toBe(1);
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${b1.batch.id}/reopen`)).status).toBe(200);
    expect(await count(b1.batch.id)).toBe(1);
  });

  test('the Held figs list asks for filled slots once per owner, not once per batch', async () => {
    for (let i = 0; i < 3; i++) { const b = await batchWithDrawer(h); await hold((await addCard(h, b.batch.id, 'fig')).json.id); await finish(b.batch.id); }
    const spy = vi.spyOn(Store.prototype, 'batchesFillingFigsIn');
    const rows = (await h.call('admin', 'GET', '/scanner/finds?type=held')).json.data;
    expect(rows).toHaveLength(3);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  test('a held find names the missing pieces the sorter picked (no money), and none when the sorter was not sure', async () => {
    const b = await batchWithDrawer(h);
    const named = (await addCard(h, b.batch.id, 'fig')).json.id; const unsure = (await addCard(h, b.batch.id, 'fig')).json.id;
    expect((await hold(named)).status).toBe(200);
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${unsure}/hold`, { body: { reason: 'missing_piece' } })).status).toBe(200);
    const rows = (await h.call('admin', 'GET', '/scanner/finds?type=held')).json.data;
    const by = (id: string) => rows.find((x: { card_id: string }) => x.card_id === id);
    expect(by(named).missing_pieces).toEqual([expect.objectContaining({ part_no: '3626', color_id: 3, qty: 1, name: expect.any(String), color_name: expect.any(String) })]);
    expect(JSON.stringify(by(named))).not.toMatch(/cents|value|\$/);
    expect(by(unsure).missing_pieces).toBeNull();
  });

  test('a held card with completes on it is not counted as a found piece (A&S #47 I2)', () => {
    const at = '2026-11-30T12:00:00.000Z';
    const ev = (seq: number, type: string, payload: Record<string, unknown>) => ({ seq, type, payload, user_id: 'usr_sam_test', device_id: null, at });
    const completes = { batch_id: 'bat_fig', card_id: 'crd_fig', part_no: '3626', color_id: 3, fig_name: 'Fig', batch_name: 'Other', drawer_code: 'A1' };
    const base = [ev(1, 'batch.created', { name: 'Sam', condition: 'U' }), ev(2, 'drawer.opened', { code: 'A1' }),
      ev(3, 'card.added', { card_id: 'crd_a', identify: { status: 'ok', candidates: [{ part_no: '3626', name: '', item_type: 'P', score: 0.95 }] } })];
    const state = (decided: Record<string, unknown>) => reduce('bat_test', [...base, ev(4, 'card.decided', { card_id: 'crd_a', state: 'set_aside', ...decided })]);
    expect(foundPieces(state({ completes })).map(([k]) => k)).toEqual(['crd_fig|3626|3']);
    expect(foundPieces(state({ completes, held: true, hold_reason: 'other' }))).toEqual([]);
  });
});

