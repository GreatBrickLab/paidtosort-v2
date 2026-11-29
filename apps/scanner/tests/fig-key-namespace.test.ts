// A client Idempotency-Key can contain ':'. A part-naming request must never leave a row that the minifig guard reads as a fig slot.
import { describe, test, expect } from 'vitest';
import { setup, batchWithDrawer, addCard, crop } from './helpers/harness';
const until = async (ok: () => boolean) => { for (let i = 0; i < 600 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); expect(ok()).toBe(true); };
const keys = (h: any) => h.db.prepare('SELECT idempotency_key k FROM scan_identify_calls ORDER BY id').all().then((r: any) => r.results.map((x: any) => x.k as string));

describe('slot key namespaces', () => {
  test('LOCK slot-key-namespaces: a part-naming key shaped like a fig key never blocks the sender\'s own card, and only As-fig writes fig: rows', async () => {
    const h: any = await setup({ limit: 200, perMinute: 200 });
    const { batch } = await batchWithDrawer(h, 'sorterA');
    const card = (await addCard(h, batch.id)).json;
    const crafted = `fig:${card.id}:${'c'.repeat(32)}`; // 'fig:' + id + ':' + 32 hex, the exact shape of a fig slot key
    const release = h.recognizer.hold(); const c0 = h.recognizer.calls;
    const f = crop('none'); f.append('meta', '{}');
    const sent = h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: f, key: crafted });
    await until(() => h.recognizer.calls - c0 >= 1);
    const mine = h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: crop('none'), key: `tap-${crypto.randomUUID()}` });
    await until(() => h.recognizer.calls - c0 >= 2); // not refused: the sender's own crafted row is not a fig row
    release();
    expect((await sent).status).toBe(201); expect((await mine).status).toBe(200);
    const stored: string[] = await keys(h);
    expect(stored.filter((k) => k.startsWith('fig:'))).toHaveLength(1); // only the real as-fig
    expect(stored.filter((k) => k.startsWith('fig:') && k.includes(crafted.slice(4, 20)) && k.endsWith('c'.repeat(32)))).toEqual([]);
    expect(stored.every((k) => k.length <= 128)).toBe(true);
  });
  test('LOCK slot-key-replay: a part-naming retry with a ":" key and a 128-character key still replays with no second call', async () => {
    const h: any = await setup();
    const { batch } = await batchWithDrawer(h, 'sorterA');
    for (const key of ['a:b:c:d:e:f:g:h', `k:${'x'.repeat(126)}`]) {
      const send = () => { const f = crop('sure'); f.append('meta', '{}'); return h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: f, key }); };
      const c0 = h.recognizer.calls;
      const first = await send(); const again = await send();
      expect(first.status).toBe(201); expect(again.status).toBe(201); expect(again.json).toEqual(first.json);
      expect(h.recognizer.calls - c0).toBe(1);
    }
  });
  test('LOCK fig-guard-user-scope: a fig-shaped row left by another user, in flight or answered, never blocks my card', async () => {
    const h: any = await setup();
    const { batch } = await batchWithDrawer(h, 'sorterA');
    const card = (await addCard(h, batch.id)).json;
    // Part-naming keys are now stored under nm:, so a fig-shaped row can only be planted straight in the table. The guard must still read user_id.
    for (const [i, result] of [null, JSON.stringify({ status: 'none' })].entries()) {
      await h.db.prepare('INSERT INTO scan_identify_calls (user_id, at, request_id, idempotency_key, crop_sha256, result_json) VALUES (?, ?, ?, ?, ?, ?)')
        .bind('usr_pat_test', new Date(Date.now() - 1_000).toISOString(), 'req-plant', `fig:${card.id}:${String(i).repeat(32)}`, 'b'.repeat(64), result).run();
    }
    const c0 = h.recognizer.calls;
    const r = await h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: crop('none') });
    expect(r.status).toBe(200); expect(h.recognizer.calls - c0).toBe(1);
  });
});
