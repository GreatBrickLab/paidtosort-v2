// A&S PR41 proposal. Two locks.
// 1) LOCK owner-write-matrix: every write on a sorter's batch is owner-only. Team and admin can read
// anyone's batch but get 403 need owner on every write route, and a new write route must be put in this table
// (or in NOT_OWNER_WRITES with a reason) before the suite passes.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { SPEC, type H, addCard, batchWithDrawer, cardForm, crop, setup } from './helpers/harness';
// 2) LOCK part-out-undo-order: Undo part out leaves the other cards in the order they were made (kills the order: s.cards.length mutant).

let h: H;
const f: Record<string, string> = {};
beforeAll(async () => {
  h = await setup();
  const done = await batchWithDrawer(h, 'sorterA');
  const c1 = await addCard(h, done.batch.id);
  await h.call('sorterA', 'POST', `/scanner/cards/${c1.json.id}/decision`, { body: { state: 'approved' } });
  await h.call('sorterA', 'POST', `/scanner/batches/${done.batch.id}/finish`);
  f.finished = done.batch.id;
  const open = await batchWithDrawer(h, 'sorterA');
  f.open = open.batch.id;
  f.card = (await addCard(h, open.batch.id)).json.id;
  f.fig = (await addCard(h, open.batch.id, 'fig')).json.id;
  f.parted = (await addCard(h, open.batch.id, 'fig')).json.id;
  await h.call('sorterA', 'POST', `/scanner/cards/${f.parted}/part-out`, { body: {} });
});
afterAll(async () => { await h.close(); });

type W = { path: () => string; body?: () => unknown; form?: () => FormData };
const OWNER_WRITES: Record<string, W> = {
  scannerUpdateBatch: { path: () => `/scanner/batches/${f.open}`, body: () => ({ note: 'x' }) },
  scannerFinishBatch: { path: () => `/scanner/batches/${f.open}/finish` },
  scannerReopenBatch: { path: () => `/scanner/batches/${f.finished}/reopen` },
  scannerAppendBatchEvents: { path: () => `/scanner/batches/${f.open}/events`, body: () => ({ events: [{ client_event_id: 'own-0001-xxxx', type: 'batch.noted', payload: { note: 'x' } }] }) },
  scannerOpenDrawer: { path: () => `/scanner/batches/${f.open}/drawers`, body: () => ({ code: 'test-c3' }) },
  scannerRecordPhoto: { path: () => `/scanner/batches/${f.open}/photos`, body: () => ({ boxes: 2 }) },
  scannerCreateCard: { path: () => `/scanner/batches/${f.open}/cards`, form: () => cardForm({}) },
  scannerUpdateCard: { path: () => `/scanner/cards/${f.card}`, body: () => ({ qty: 2 }) },
  scannerRetryIdentify: { path: () => `/scanner/cards/${f.card}/identify`, form: () => crop() },
  scannerNameAsFig: { path: () => `/scanner/cards/${f.card}/as-fig`, form: () => crop('fig') },
  scannerDecideCard: { path: () => `/scanner/cards/${f.card}/decision`, body: () => ({ state: 'dropped' }) },
  scannerReopenCard: { path: () => `/scanner/cards/${f.card}/reopen` },
  scannerPartOutFig: { path: () => `/scanner/cards/${f.fig}/part-out`, body: () => ({}) },
  scannerUndoPartOut: { path: () => `/scanner/cards/${f.parted}/undo-part-out` },
  scannerHoldFig: { path: () => `/scanner/cards/${f.fig}/hold`, body: () => ({ reason: 'other' }) },
  scannerNeedHelp: { path: () => `/scanner/cards/${f.card}/need-help`, body: () => ({ text: 'help' }) },
  scannerUseForFig: { path: () => `/scanner/cards/${f.card}/use-for-fig`, body: () => ({ fig_card_id: f.fig, fig_batch_id: f.open }) },
};
// Writes that are not "change your own batch": making a batch, and the admin-scoped export and processed routes.
const NOT_OWNER_WRITES = ['scannerCreateBatch', 'scannerCreateExport', 'scannerMarkBatchProcessed'];

describe('owner-only writes', () => {
  test('LOCK owner-write-matrix-covers: every POST and PATCH in the contract is classified', () => {
    const writes = Object.values<any>(SPEC.paths).flatMap((item) => Object.entries<any>(item).filter(([m]) => ['post', 'patch', 'put', 'delete'].includes(m)).map(([, op]) => op.operationId));
    expect([...Object.keys(OWNER_WRITES), ...NOT_OWNER_WRITES].sort()).toEqual(writes.sort());
  });
  test('LOCK owner-write-matrix: team and admin get 403 need owner on every owner write route, and nothing changes', async () => {
    for (const [op, w] of Object.entries(OWNER_WRITES)) {
      const method = Object.values<any>(SPEC.paths).flatMap((item) => Object.entries<any>(item)).find(([, o]) => o.operationId === op)![0].toUpperCase();
      for (const who of ['team', 'admin'] as const) {
        const before = (await h.call('sorterA', 'GET', `/scanner/batches/${f.open}`)).json.last_seq;
        const res = await h.call(who, method, w.path(), { body: w.body?.(), form: w.form?.() });
        expect(res.status, `${who} ${op}`).toBe(403);
        expect(res.json.need, `${who} ${op}`).toBe('owner');
        expect((await h.call('sorterA', 'GET', `/scanner/batches/${f.open}`)).json.last_seq, `${who} ${op}`).toBe(before);
      }
    }
  });
});

test('LOCK part-out-undo-order: after Undo part out, cards made later still list after cards made earlier', async () => {
  const h2 = await setup();
  try {
    const { batch } = await batchWithDrawer(h2);
    const fig = (await addCard(h2, batch.id, 'fig')).json.id;
    expect((await h2.call('sorterA', 'POST', `/scanner/cards/${fig}/part-out`, { body: {} })).status).toBe(201);
    const made: string[] = [];
    for (let i = 0; i < 4; i++) made.push((await addCard(h2, batch.id)).json.id);
    expect((await h2.call('sorterA', 'POST', `/scanner/cards/${fig}/undo-part-out`)).status).toBe(200);
    for (let i = 0; i < 4; i++) made.push((await addCard(h2, batch.id)).json.id);
    const listed = ((await h2.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards?limit=100`)).json.data as any[]).map((x) => x.id);
    expect(listed).toEqual([fig, ...made]);
    const expanded = ((await h2.call('sorterA', 'GET', `/scanner/batches/${batch.id}?expand[]=cards`)).json.cards as any[]).map((x) => x.id);
    expect(expanded).toEqual([fig, ...made]);
  } finally { await h2.close(); }
});
