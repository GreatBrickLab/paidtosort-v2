// A&S proposed lock tests for slice 6a.1 (not committed by A&S). Each one fails when its control is removed.
import { describe, test, expect } from 'vitest';
import { setup, batchWithDrawer, addCard, cardForm, crop } from './helpers/harness';
const slots = (h: any) => h.db.prepare('SELECT count(*) n FROM scan_identify_calls').first().then((x: any) => x.n);

describe('fig-search A&S locks', () => {
  test('a parts error never starts a fig search', async () => {
    const h: any = await setup(); const { batch } = await batchWithDrawer(h, 'sorterA'); const c0 = h.recognizer.calls;
    const r = await addCard(h, batch.id, 'error');
    expect(r.status).toBe(502); expect(h.recognizer.kinds.slice(c0)).toEqual(['part']);
  });
  test('the fallback takes its own slot from the per-person cap', async () => {
    const h: any = await setup({ limit: 3 }); const { batch } = await batchWithDrawer(h, 'sorterA'); const c0 = h.recognizer.calls;
    await addCard(h, batch.id, 'parts-none'); expect(await slots(h)).toBe(2);
    const y = await addCard(h, batch.id, 'parts-none'); // third slot is the parts call; the fallback is refused by the cap
    expect(y.status).toBe(201); expect(y.json.state).toBe('no_match');
    expect(h.recognizer.calls - c0).toBe(3); expect(await slots(h)).toBe(3);
    expect((await addCard(h, batch.id, 'parts-none')).status).toBe(429);
  });
  test('as-fig: owner only, once, never on a decided card or a fig, always behind a slot', async () => {
    const h: any = await setup({ limit: 4 }); const { batch } = await batchWithDrawer(h, 'sorterA');
    const nm = await addCard(h, batch.id, 'parts-lowfig'); const id = nm.json.id; // 2 slots
    const as = (who: any, card: string, o: any = {}) => h.call(who, 'POST', `/scanner/cards/${card}/as-fig`, { form: crop('fig'), ...o });
    expect((await as('sorterB', id)).status).toBe(404);
    expect((await as('team', id)).status).toBe(403);
    expect((await as('admin', id)).status).toBe(403);
    expect((await as('pending', id)).status).toBe(403);
    const c0 = h.recognizer.calls; const s0 = await slots(h);
    const ok = await as('sorterA', id); expect(ok.status).toBe(200);
    expect(h.recognizer.calls - c0).toBe(1); expect(await slots(h) - s0).toBe(1);
    const again = await as('sorterA', id); expect(again.status).toBe(409); expect(h.recognizer.calls - c0).toBe(1);
    const part = await addCard(h, batch.id, ''); await h.call('sorterA', 'POST', `/scanner/cards/${part.json.id}/decision`, { body: { state: 'approved' } });
    const c1 = h.recognizer.calls; const dec = await as('sorterA', part.json.id); expect(dec.status).toBe(409); expect(h.recognizer.calls - c1).toBe(0);
  });
});
