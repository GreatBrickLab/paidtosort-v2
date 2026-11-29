// A&S proposed lock for PR #39 / L-52 follow-ups (Nov 29 2026). Suggested home: apps/scanner/tests/fig-component-edges.test.ts,
// with the 5 titles added to L-52 in LOCKED.md. Each test kills mutants that survive the PR's own suite (see PR39-REVIEW-20261129.md).
import { test, expect } from 'vitest';
import { setup, batchWithDrawer, cardForm } from './helpers/harness';
import { componentFigChoice, fitsWholeFig } from '../src/scanner/fig-search';

const P = (score: number) => ({ status: 'ok' as const, candidates: [{ part_no: '973pb0001c01', name: '', item_type: 'P' as const, score }] });
const F = (...s: number[]) => ({ status: 'ok' as const, candidates: s.map((score, i) => ({ part_no: `cty000${i + 1}`, name: '', item_type: 'M' as const, score })) });
const slots = (h: any) => h.db.prepare('SELECT count(*) n FROM scan_identify_calls').first().then((x: any) => x.n as number);
const TORSO = (score: number, item_type: 'P' | 'M' = 'P') => ({ part_no: '973pb0001c01', name: 'Torso with print', item_type, score, category: 'Minifigure, Torso' });

/** A harness whose recognizer answers parts and fig searches from the two given functions, counting calls by kind. */
async function rig(part: () => any, fig: () => any) {
  const h: any = await setup(); const { batch } = await batchWithDrawer(h, 'sorterA');
  const kinds: string[] = [];
  h.recognizer.identify = async (_c: Blob, o: any) => { const k = o?.kind === 'fig' ? 'fig' : 'part'; kinds.push(k); h.recognizer.calls++; return k === 'fig' ? fig() : part(); };
  const send = (meta: Record<string, unknown> = {}, key?: string, batchId = batch.id) => h.call('sorterA', 'POST', `/scanner/batches/${batchId}/cards`, { form: cardForm(meta, ''), ...(key ? { key } : {}) });
  const added = async (batchId = batch.id) => (await h.call('sorterA', 'GET', `/scanner/batches/${batchId}/events`)).json.data.filter((e: any) => e.type === 'card.added').map((e: any) => e.payload);
  return { h, batch, kinds, send, added };
}

test('LOCK fig-component-aspect-bounds: a whole-fig box is 1.5 to 2.4 inclusive, both ways round, and nothing just outside', () => {
  for (const [w, h] of [[100, 150], [150, 100], [100, 240], [240, 100], [500, 1000]]) expect(fitsWholeFig({ w, h }), `${w}x${h}`).toBe(true);
  for (const [w, h] of [[1000, 1490], [1490, 1000], [1000, 2410], [2410, 1000], [300, 400], [100, 290]]) expect(fitsWholeFig({ w, h }), `${w}x${h}`).toBe(false);
  expect(componentFigChoice(P(0.95), F(0.8), { w: 100, h: 150 })).toBe('fig');
  expect(componentFigChoice(P(0.95), F(0.8), { w: 1000, h: 1490 })).toBe('part');
  expect(componentFigChoice(P(0.95), F(0.8), { w: 100, h: 240 })).toBe('fig');
  expect(componentFigChoice(P(0.95), F(0.8), { w: 1000, h: 2410 })).toBe('part');
});

test('LOCK fig-component-by-hand-edges: a part at exactly 0.70 is confident, and a fig never wins by hand without beating the part', () => {
  expect(componentFigChoice(P(0.7), F(0.75, 0.73))).toBe('part'); // 0.70 is not under 0.70
  expect(componentFigChoice(P(0.6), F(0.5))).toBe('part'); // weak part, weaker fig: the part stays
  expect(componentFigChoice(P(0.6), F(0.6))).toBe('part'); // equal: the part stays
  expect(componentFigChoice(P(0.5), { status: 'ok', candidates: [{ part_no: '3001', name: '', item_type: 'P', score: 0.6 }] })).toBe('part'); // a fig search whose top is a part is never a fig
});

test('LOCK fig-component-hidden-parts-shape: the hidden parts answer is at most 3 entries with only part_no, name, item_type and score', async () => {
  const five = { status: 'ok', candidates: [0.93, 0.5, 0.45, 0.4, 0.35].map((s, i) => ({ ...TORSO(s), part_no: `973pb000${i}c01` })) };
  const r = await rig(() => five, () => ({ status: 'ok', candidates: [{ part_no: 'cty0001', name: 'Town Figure (test)', item_type: 'M', score: 0.97 }] }));
  const res = await r.send();
  expect(res.status).toBe(201); expect(r.kinds).toEqual(['part', 'fig']);
  expect(res.json.identify.parts).toBeUndefined();
  const [p] = await r.added();
  expect(p.kind).toBe('fig');
  expect(p.identify.parts).toHaveLength(3);
  for (const x of p.identify.parts) expect(Object.keys(x).sort()).toEqual(['item_type', 'name', 'part_no', 'score']);
  expect(JSON.stringify(p)).not.toMatch(/cents|price|value|currency|category/i);
});

test('LOCK fig-component-only-on-part-requests: a fig request, a parts top that is a minifig, and a fig search that answers with a part never start or make a fig card from the component rule', async () => {
  const a = await rig(() => ({ status: 'ok', candidates: [TORSO(0.91)] }), () => ({ status: 'ok', candidates: [TORSO(0.91)] }));
  expect((await a.send({ kind: 'fig' })).status).toBe(201); expect(a.kinds).toEqual(['fig']); // kind=fig answered with a torso: one call, no component search
  const b = await rig(() => ({ status: 'ok', candidates: [TORSO(0.91, 'M')] }), () => ({ status: 'ok', candidates: [{ part_no: 'cty0001', name: 'F', item_type: 'M', score: 0.97 }] }));
  expect((await b.send()).status).toBe(201); expect(b.kinds).toEqual(['part']); // a minifig on top of the parts search is not a component
  const c = await rig(() => ({ status: 'ok', candidates: [TORSO(0.5)] }), () => ({ status: 'ok', candidates: [{ part_no: '3001', name: 'Brick 2 x 4', item_type: 'P', score: 0.6 }] }));
  expect((await c.send()).status).toBe(201); expect(c.kinds).toEqual(['part', 'fig']);
  expect((await c.added())[0]).toMatchObject({ kind: 'part', identify: { candidates: [{ part_no: '973pb0001c01' }] } });
});

test('LOCK fig-component-naming-replay: the same key and crop in a later batch replays both namings with no call and no slot, and the same card type', async () => {
  const r = await rig(() => ({ status: 'ok', candidates: [TORSO(0.91)] }), () => ({ status: 'ok', candidates: [{ part_no: 'cty0001', name: 'Town Figure (test)', item_type: 'M', score: 0.97 }] }));
  const K = 'a-s-component-replay-0001:x';
  const first = await r.send({}, K); expect(first.status).toBe(201); expect(first.json.item_type).toBe('M');
  expect((await r.h.call('sorterA', 'POST', `/scanner/cards/${first.json.id}/decision`, { body: { state: 'dropped' } })).status).toBe(200);
  expect((await r.h.call('sorterA', 'POST', `/scanner/batches/${r.batch.id}/finish`, { body: {} })).status).toBe(200);
  const { batch: b2 } = await batchWithDrawer(r.h, 'sorterA');
  const c0 = r.kinds.length; const s0 = await slots(r.h);
  const again = await r.send({}, K, b2.id);
  expect(again.status).toBe(201); expect(again.json.item_type).toBe('M');
  expect(r.kinds.length - c0).toBe(0); expect((await slots(r.h)) - s0).toBe(0);
  expect((await r.added(b2.id))[0].identify.parts.map((x: any) => x.part_no)).toEqual(['973pb0001c01']);
});
