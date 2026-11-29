// A&S proposed lock for PR #36 (not part of the PR): the fig guard is per user and per card, and the 409 carries a bounded Retry-After.
// Mutants that survive today: the guard without `user_id = ?1`, and 409 fig_in_flight without Retry-After.
import { describe, test, expect } from 'vitest';
import { setup, batchWithDrawer, addCard, crop } from './helpers/harness';
const until = async (ok: () => boolean) => { for (let i = 0; i < 600 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); expect(ok()).toBe(true); };

describe('as-fig guard scope', () => {
  test('LOCK as-fig-guard-scope: another user\'s row with a fig-looking key never blocks my card; the in-flight 409 has a short Retry-After', async () => {
    const h: any = await setup({ limit: 200, perMinute: 200 });
    const A = await batchWithDrawer(h, 'sorterA'); const B = await batchWithDrawer(h, 'sorterB');
    const card = (await addCard(h, A.batch.id)).json;
    // sorter B sends a naming request whose Idempotency-Key looks like A's fig key (':' is allowed in keys), left in flight
    const release = h.recognizer.hold(); const c0 = h.recognizer.calls;
    const f = crop('none'); f.append('meta', '{}');
    const crafted = h.call('sorterB', 'POST', `/scanner/batches/${B.batch.id}/cards`, { form: f, key: `fig:${card.id}:${'a'.repeat(32)}` });
    await until(() => h.recognizer.calls - c0 >= 1);
    release();
    expect((await crafted).status).toBe(201);
    // the owner's own tap is not blocked by B's row (a row with no answer for another user must not count)
    const release2 = h.recognizer.hold(); const c1 = h.recognizer.calls;
    const mineF = crop('none'); const f2 = crop('none');
    const crafted2 = h.call('sorterB', 'POST', `/scanner/batches/${B.batch.id}/cards`, { form: (() => { const x = crop('none'); x.append('meta', '{}'); return x; })(), key: `fig:${card.id}:${'b'.repeat(32)}` });
    await until(() => h.recognizer.calls - c1 >= 1);
    const mine = h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: mineF, key: `tap-${crypto.randomUUID()}` });
    await until(() => h.recognizer.calls - c1 >= 2);
    // a second owner tap while the first is out is refused with a short, fixed Retry-After
    const again = await h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: f2, key: `tap-${crypto.randomUUID()}` });
    expect(again.status).toBe(409); expect(again.json.code).toBe('fig_in_flight');
    const ra = Number(again.headers.get('retry-after')); expect(ra).toBeGreaterThanOrEqual(1); expect(ra).toBeLessThanOrEqual(10);
    release2();
    expect((await mine).status).toBe(200); await crafted2;
  });
});
