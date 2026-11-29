// The as-fig slot is a row in scan_identify_calls (fig:<card>:<hash of the client key>), reserved by the same atomic INSERT as every slot,
// so it holds across isolates (two app instances on one D1) and a row from a dead isolate stops mattering after 30 s.
import { describe, test, expect } from 'vitest';
import { setup, batchWithDrawer, addCard, crop } from './helpers/harness';
const slots = (h: any) => h.db.prepare('SELECT count(*) n FROM scan_identify_calls').first().then((x: any) => x.n);
const until = async (ok: () => boolean) => { for (let i = 0; i < 600 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); expect(ok()).toBe(true); };
const asFig = (h: any, id: string, o: { key?: string; app?: 1 | 2; directive?: string } = {}) =>
  h.call('sorterA', 'POST', `/scanner/cards/${id}/as-fig`, { form: crop(o.directive ?? 'none'), key: o.key ?? `tap-${crypto.randomUUID()}`, app: o.app });
const leave = (h: any, card: string, ageMs: number, result: object | null) => h.db.prepare('INSERT INTO scan_identify_calls (user_id, at, request_id, idempotency_key, crop_sha256, result_json) VALUES (?, ?, ?, ?, ?, ?)')
  .bind('usr_sam_test', new Date(Date.now() - ageMs).toISOString(), 'req-test', `fig:${card}:${'a'.repeat(32)}`, 'b'.repeat(64), result ? JSON.stringify(result) : null).run();
async function fresh(opts = {}) {
  const h: any = await setup(opts); const { batch } = await batchWithDrawer(h, 'sorterA');
  const card = (await addCard(h, batch.id)).json;
  return { h, card };
}

describe('as-fig slot reservation', () => {
  test('LOCK as-fig-two-isolates-one-slot: taps across two app instances on one D1 make one recognizer call and use one slot', async () => {
    const { h, card } = await fresh(); const c0 = h.recognizer.calls; const s0 = await slots(h);
    const release = h.recognizer.hold();
    const taps = [1, 2, 1, 2, 1, 2].map((app) => asFig(h, card.id, { app: app as 1 | 2 }));
    let settled = 0; taps.forEach((t) => t.then(() => { settled++; }));
    await until(() => h.recognizer.calls - c0 >= 1 && settled >= 5);
    release();
    const done = await Promise.all(taps);
    expect(done.map((r: any) => r.status).sort()).toEqual([200, 409, 409, 409, 409, 409]);
    expect(done.filter((r: any) => r.status === 409).every((r: any) => r.json.code === 'fig_in_flight')).toBe(true);
    expect(h.recognizer.calls - c0).toBe(1); expect(await slots(h) - s0).toBe(1);
  });
  test('LOCK as-fig-same-key-in-flight: a retry with the same key while the first is out uses no second slot, and after it lands the retry replays', async () => {
    const { h, card } = await fresh(); const c0 = h.recognizer.calls; const s0 = await slots(h);
    const key = `same-${crypto.randomUUID()}`;
    const release = h.recognizer.hold();
    const first = asFig(h, card.id, { key, directive: 'fig', app: 1 });
    await until(() => h.recognizer.calls - c0 >= 1);
    const retry = await asFig(h, card.id, { key, directive: 'fig', app: 2 });
    expect(retry.status).toBe(409); expect(retry.json.code).toBe('fig_in_flight');
    expect(await slots(h) - s0).toBe(1); expect(h.recognizer.calls - c0).toBe(1);
    release();
    const landed = await first;
    expect(landed.status).toBe(200); expect(landed.json).toMatchObject({ item_type: 'M' });
    const replay = await asFig(h, card.id, { key, directive: 'fig', app: 2 });
    expect(replay.status).toBe(200); expect(replay.json).toEqual(landed.json);
    expect(await slots(h) - s0).toBe(1); expect(h.recognizer.calls - c0).toBe(1);
  });
  test('LOCK as-fig-stale-row-expires: an in-flight row under 30 s blocks the card; one older than 30 s lets a new tap through', async () => {
    const a = await fresh();
    await leave(a.h, a.card.id, 31_000, null);
    const c0 = a.h.recognizer.calls;
    const through = await asFig(a.h, a.card.id);
    expect(through.status).toBe(200); expect(a.h.recognizer.calls - c0).toBe(1);

    const b = await fresh();
    await leave(b.h, b.card.id, 5_000, null);
    const s0 = await slots(b.h); const c1 = b.h.recognizer.calls;
    const held = await asFig(b.h, b.card.id);
    expect(held.status).toBe(409); expect(held.json.code).toBe('fig_in_flight');
    expect(b.h.recognizer.calls - c1).toBe(0); expect(await slots(b.h) - s0).toBe(0);
  });
  test('LOCK as-fig-error-row-never-blocks: a fig row that ended in an error does not hold the card, and a recognizer that throws leaves an answer behind', async () => {
    const { h, card } = await fresh();
    await leave(h, card.id, 2_000, { status: 'error', kind: 'error' });
    const thrown = await asFig(h, card.id, { directive: 'throw' });
    expect(thrown.status).toBe(500);
    const after = await asFig(h, card.id, { directive: 'fig' });
    expect(after.status).toBe(200); expect(after.json).toMatchObject({ item_type: 'M' });
    const other = (await fresh());
    await leave(other.h, other.card.id, 2_000, { status: 'none' });
    const answered = await asFig(other.h, other.card.id);
    expect(answered.status).toBe(409); expect(answered.json.code).toBe('decision_not_allowed');
  });
});
