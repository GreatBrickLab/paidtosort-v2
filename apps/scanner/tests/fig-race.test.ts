// "This is a minifig" under concurrency (A&S follow-ups on #34): one try per card, and a decision that lands first wins.
import { describe, test, expect } from 'vitest';
import { setup, batchWithDrawer, addCard, crop } from './helpers/harness';
const slots = (h: any) => h.db.prepare('SELECT count(*) n FROM scan_identify_calls').first().then((x: any) => x.n);
const until = async (ok: () => boolean) => { for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); expect(ok()).toBe(true); };

describe('as-fig races', () => {
  test('LOCK as-fig-parallel-one-try: parallel taps with different keys are one slot and one recognizer call, and the rest are 409', async () => {
    const h: any = await setup(); const { batch } = await batchWithDrawer(h, 'sorterA');
    const card = (await addCard(h, batch.id)).json;
    const c0 = h.recognizer.calls; const s0 = await slots(h);
    const release = h.recognizer.hold();
    const taps = [0, 1, 2, 3, 4].map((i) => h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: crop('none'), key: `tap-${i}-${crypto.randomUUID()}` }));
    await until(() => h.recognizer.calls - c0 >= 1);
    let settled = 0; taps.forEach((t) => t.then(() => { settled++; }));
    await until(() => settled >= 4); // the other four are refused while the first search is still out
    release();
    const done = await Promise.all(taps);
    expect(done.map((r: any) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(done.filter((r: any) => r.status === 409).every((r: any) => r.json.code === 'fig_in_flight')).toBe(true);
    expect(h.recognizer.calls - c0).toBe(1); expect(await slots(h) - s0).toBe(1);
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${card.id}`)).json).toMatchObject({ item_type: 'P', state: 'pending' });
    const late = await h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: crop('fig') });
    expect(late.status).toBe(409); expect(h.recognizer.calls - c0).toBe(1);
  });
  test('LOCK as-fig-approve-wins: an Approve that lands while the minifig search is out keeps an approved part, and the conversion is refused', async () => {
    const h: any = await setup(); const { batch } = await batchWithDrawer(h, 'sorterA');
    const card = (await addCard(h, batch.id)).json;
    expect(card).toMatchObject({ item_type: 'P', state: 'pending' });
    const c0 = h.recognizer.calls; const s0 = await slots(h);
    const release = h.recognizer.hold();
    const tap = h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: crop('fig') });
    await until(() => h.recognizer.calls - c0 >= 1);
    const approve = await h.call('sorterA', 'POST', `/scanner/cards/${card.id}/decision`, { body: { state: 'approved' } });
    expect(approve.status).toBe(200);
    release();
    const r = await tap;
    expect(r.status).toBe(409); expect(r.json.code).toBe('decision_not_allowed');
    const now = (await h.call('sorterA', 'GET', `/scanner/cards/${card.id}`)).json;
    expect(now).toMatchObject({ item_type: 'P', state: 'approved' });
    expect(now.identify.candidates[0].part_no).toBe('3023');
    expect(h.recognizer.calls - c0).toBe(1); expect(await slots(h) - s0).toBe(1);
  });
});
