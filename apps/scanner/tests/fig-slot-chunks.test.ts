// A&S PR #46 review: proposed lock for the 50-id chunking in Store.batchesFillingFigsIn (chunk mutants M4a-c survive the suite).
// LOCK fig-slot-lookup-chunks - a filling batch is found wherever its fig batch id sits in a long list, never for another owner.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { Store } from '../src/scanner/store';
import { type H, addCard, batchWithDrawer, setup } from './helpers/harness';

let h: H;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });
const HEAD = { part_no: '3626', color_id: 3, qty: 1 };

describe('A&S #46 fig slot lookup chunk lock', () => {
  test('LOCK fig-slot-lookup-chunks: the filling batch is found at every chunk boundary, and never for another owner', async () => {
    const fb = await batchWithDrawer(h); const fig = (await addCard(h, fb.batch.id, 'fig')).json.id;
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${fig}/hold`, { body: { reason: 'missing_piece', missing: [HEAD] } })).status).toBe(200);
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${fb.batch.id}/finish`)).status).toBe(200);
    const b1 = await batchWithDrawer(h); const piece = (await addCard(h, b1.batch.id, 'part=3626')).json.id;
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${piece}/use-for-fig`, { body: { fig_card_id: fig, fig_batch_id: fb.batch.id } })).status).toBe(200);
    const owner = (await h.call('sorterA', 'GET', `/scanner/batches/${b1.batch.id}`)).json.owner.id;
    const store = new Store(h.db);
    for (const total of [1, 49, 50, 51, 100, 101, 150]) for (const pos of [0, 48, 49, 50, 51, 99, 100, total - 1].filter((x) => x < total)) {
      const ids = Array.from({ length: total }, (_, i) => `bat_none${i}`); ids[pos] = fb.batch.id;
      expect(await store.batchesFillingFigsIn(owner, ids), `${total}@${pos}`).toEqual([b1.batch.id]);
      expect(await store.batchesFillingFigsIn('usr_pat_test', ids), `other ${total}@${pos}`).toEqual([]);
    }
  });
});
