// A&S PR #45 review: proposed lock for the owner bound in Store.batchesFillingFigsIn (mutation M1 survives the suite).
// LOCK fig-slot-lookup-owner-only - another owner's set-aside piece never fills, or names its batch on, this owner's held fig, even if its stored completes points here.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type H, addCard, batchWithDrawer, setup } from './helpers/harness';

let h: H;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });
const HEAD = { part_no: '3626', color_id: 3, qty: 1 };
const hold = (who: 'sorterA' | 'sorterB', fig: string) => h.call(who, 'POST', `/scanner/cards/${fig}/hold`, { body: { reason: 'missing_piece', missing: [HEAD] } });

describe('A&S #45 fig slot lookup locks', () => {
  test('LOCK fig-slot-lookup-owner-only: another owner\'s piece never fills this owner\'s held fig slot', async () => {
    const a = await batchWithDrawer(h); const fig = (await addCard(h, a.batch.id, 'fig')).json.id;
    expect((await hold('sorterA', fig)).status).toBe(200);
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${a.batch.id}/finish`)).status).toBe(200);
    const b = await batchWithDrawer(h, 'sorterB'); const g = (await addCard(h, b.batch.id, 'fig', {}, 'sorterB')).json.id;
    expect((await hold('sorterB', g)).status).toBe(200);
    const piece = (await addCard(h, b.batch.id, 'part=3626', {}, 'sorterB')).json.id;
    expect((await h.call('sorterB', 'POST', `/scanner/cards/${piece}/use-for-fig`, { body: { fig_card_id: g, fig_batch_id: b.batch.id } })).status).toBe(200);
    // No route can write this; stand in for a bad row so the SQL owner bound is what's tested.
    const ev = await h.db.prepare("SELECT seq, payload_json FROM scan_events WHERE batch_id = ? AND type = 'card.decided' AND json_extract(payload_json, '$.completes.card_id') = ?").bind(b.batch.id, g).first<{ seq: number; payload_json: string }>();
    const p = JSON.parse(ev!.payload_json); p.completes = { ...p.completes, batch_id: a.batch.id, card_id: fig };
    await h.db.prepare('UPDATE scan_events SET payload_json = ? WHERE batch_id = ? AND seq = ?').bind(JSON.stringify(p), b.batch.id, ev!.seq).run();
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${fig}`)).json.missing_found).toBeNull();
    expect((await h.call('admin', 'GET', '/scanner/finds?type=held')).json.data.find((x: { card_id: string }) => x.card_id === fig).missing_found).toBeNull();
    const later = await batchWithDrawer(h);
    expect((await addCard(h, later.batch.id, 'part=3626')).json.fig_match).toMatchObject({ fig_card_id: fig });
  });
});
