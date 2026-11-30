// Slice 6d.1: the starting color and the three chips come from the browser's color guess, limited to the part's valid colors; More colors lists
// exactly the valid ones; a color outside them is still refused by the server.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { CLOSE_RATIO, SURE_FIT, colorChoices, cleanGuess } from '../src/scanner/color-guess';
import { type H, addCard, batchWithDrawer, conforms, setup } from './helpers/harness';

let h: H;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });
// 3001 (a brick) exists in Red, Black, White and Blue, in that catalog order; 3626 only in Yellow.
const BRICK = [5, 11, 1, 7];
const g = (...r: [number, number][]) => ({ ranked: r.map(([color_id, fit]) => ({ color_id, fit })) });
let open: Awaited<ReturnType<typeof batchWithDrawer>> | null = null;
beforeEach(() => { open = null; });
const card = async (guess?: unknown, part = '3001') => {
  const b = open ??= await batchWithDrawer(h);
  const r = await addCard(h, b.batch.id, `part=${part}`, guess ? { color_guess: guess } : {});
  expect(r.status).toBe(201);
  return { b, id: r.json.id as string, view: r.json };
};
const get = async (id: string) => (await h.call('sorterA', 'GET', `/scanner/cards/${id}`)).json;

describe('color guess (slice 6d.1)', () => {
  test('LOCK color-prepick-from-guess: the starting color is the guess for this part, not the first catalog color, and Approve keeps it', async () => {
    const { view, id } = await card(g([7, 0.9], [5, 0.1]));
    expect(view.color_id).toBe(7);
    expect(view.colors.map((x: { color_id: number }) => x.color_id)).toEqual([7, 5, 11]);
    expect(view.badges).not.toContain('check_color');
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${id}/decision`, { body: { state: 'approved' } })).status).toBe(200);
    expect((await get(id)).color_id).toBe(7);
    const bare = await card();
    expect(bare.view.color_id).toBe(5);
    expect(bare.view.colors.map((x: { color_id: number }) => x.color_id)).toEqual(BRICK.slice(0, 3));
    expect(bare.view.badges).toContain('check_color');
  });

  test('a guess for colors the part does not come in is ignored: catalog order, and the card still says Check color', async () => {
    const { view } = await card(g([3, 0.99], [156, 0.9]));
    expect(view.color_id).toBe(5);
    expect(view.badges).toContain('check_color');
    expect(view.valid_colors.map((x: { color_id: number }) => x.color_id).sort((a: number, b: number) => a - b)).toEqual([...BRICK].sort((a, b) => a - b));
  });

  test('Check color shows only when the guess is unsure: a weak top, or a runner-up that is close; one valid color is never in doubt', async () => {
    expect((await card(g([7, 0.9], [5, 0.2]))).view.badges).not.toContain('check_color');
    expect((await card(g([7, SURE_FIT - 0.01], [5, 0]))).view.badges).toContain('check_color');
    expect((await card(g([7, 0.9], [5, 0.9 * CLOSE_RATIO + 0.01]))).view.badges).toContain('check_color');
    expect((await card(g([7, 0.5], [5, 0.5 * CLOSE_RATIO - 0.01]))).view.badges).not.toContain('check_color');
    expect((await card(g([5, 0.1]), '3626')).view.color_id).toBe(3);
    expect(colorChoices(g([5, 0.1]), '3626', [3]).sure).toBe(true);
    expect(colorChoices(null, '3626', [3]).sure).toBe(false);
    expect(colorChoices(g([5, 0.9]), '3001', []).sure).toBe(false);
  });

  test('LOCK color-more-lists-valid: More colors has exactly the colors that exist for the part, each named, and the chips are among them', async () => {
    const { view } = await card(g([7, 0.9]));
    const all = view.valid_colors as { color_id: number; name: string }[];
    expect(all.map((x) => x.color_id).sort((a, b) => a - b)).toEqual([...BRICK].sort((a, b) => a - b));
    expect(all.every((x) => x.name.length > 0)).toBe(true);
    expect(all.map((x) => x.name)).toEqual([...all.map((x) => x.name)].sort((a, b) => a.localeCompare(b)));
    for (const c of view.colors as { color_id: number }[]) expect(all.some((x) => x.color_id === c.color_id)).toBe(true);
    const big = await card(g([156, 0.8]), '3063b');
    expect(big.view.valid_colors).toHaveLength(5);
    expect(big.view.colors).toHaveLength(3);
    conforms(await h.call('sorterA', 'GET', `/scanner/cards/${big.id}`), 'GET', '/scanner/cards/{card_id}');
  });

  test('LOCK color-outside-valid-rejected: a color the part does not come in is refused on the route and in the event log; one from More colors is taken and shown first', async () => {
    const { b, id } = await card(g([5, 0.9]));
    const bad = await h.call('sorterA', 'PATCH', `/scanner/cards/${id}`, { body: { color_id: 3 } });
    expect(bad.status).toBe(400);
    const sync = (key: string, to: number) => h.call('sorterA', 'POST', `/scanner/batches/${b.batch.id}/events`, { body: { events: [{ client_event_id: key, type: 'card.edited', payload: { card_id: id, field: 'color_id', to } }] } });
    const refused = await sync('color-sync-0001', 3);
    expect(JSON.stringify(refused.json.rejected)).toContain('bad_color');
    expect((await get(id)).color_id).toBe(5);
    expect((await h.call('sorterA', 'PATCH', `/scanner/cards/${id}`, { body: { color_id: 7 } })).status).toBe(200);
    const after = await get(id);
    expect(after.color_id).toBe(7);
    expect(after.colors.map((x: { color_id: number }) => x.color_id)).toEqual([7, 5, 11]);
    expect(after.badges).not.toContain('check_color');
  });

  test('the guess is stored on the card event, kept small, and a malformed one is a 400', async () => {
    const { b } = await card(g([7, 0.9], [5, 0.1]));
    const row = await h.db.prepare("SELECT payload_json FROM scan_events WHERE batch_id = ? AND type = 'card.added'").bind(b.batch.id).first<{ payload_json: string }>();
    expect(JSON.parse(row!.payload_json).color_guess).toEqual(g([7, 0.9], [5, 0.1]));
    const bb = b;
    for (const bad of [{ ranked: [] }, { ranked: [{ color_id: 1, fit: 2 }] }, { ranked: Array.from({ length: 13 }, (_, i) => ({ color_id: i, fit: 0.5 })) }, { ranked: [{ color_id: 1, fit: 0.5, extra: 1 }] }, { printed: [] }])
      expect((await addCard(h, bb.batch.id, 'part=3001', { color_guess: bad })).status, JSON.stringify(bad)).toBe(400);
  });

  test('a printed part is judged by the printed ranking when the crop sent one', () => {
    const guess = { ranked: [{ color_id: 7, fit: 0.9 }], printed: [{ color_id: 1, fit: 0.9 }] };
    expect(colorChoices(guess, '3626bpb0001', [7, 1]).ordered[0].color_id).toBe(1);
    expect(colorChoices(guess, '3001', [7, 1]).ordered[0].color_id).toBe(7);
    expect(colorChoices({ ranked: guess.ranked }, '3626bpb0001', [7, 1]).ordered[0].color_id).toBe(7);
  });

  test('a stored guess is re-read defensively', () => {
    expect(cleanGuess({ ranked: [{ color_id: 1.5, fit: 0.5 }, { color_id: 2, fit: 3 }, { color_id: 3, fit: 0.5 }] })).toEqual({ ranked: [{ color_id: 3, fit: 0.5 }] });
    expect(cleanGuess({ ranked: 'x' })).toBeNull();
    expect(cleanGuess(null)).toBeNull();
  });
});
