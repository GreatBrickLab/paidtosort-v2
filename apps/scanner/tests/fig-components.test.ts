// Slice 6a.2 (L-52): a drawn box around a whole minifig often comes back from the parts search as a confident minifig PART (torso, legs,
// head ...). That answer triggers one bounded minifig search on the same crop; the fig card needs the L-10 cutoff or a by-hand beat (L-41).
import { describe, test, expect } from 'vitest';
import { setup, batchWithDrawer, addCard, crop } from './helpers/harness';
import { isMinifigComponent, topIsMinifigComponent, componentFigChoice, fitsWholeFig } from '../src/scanner/fig-search';
import { mapBrickognize } from '../src/scanner/adapters/recognizer';

const slots = (h: any) => h.db.prepare('SELECT count(*) n FROM scan_identify_calls').first().then((x: any) => x.n as number);
async function named(directive: string, opts: Parameters<typeof setup>[0] = {}) {
  const h: any = await setup(opts); const { batch } = await batchWithDrawer(h, 'sorterA');
  const c0 = h.recognizer.calls; const s0 = await slots(h);
  const r = await addCard(h, batch.id, directive);
  return { h, batch, r, calls: h.recognizer.calls - c0, kinds: h.recognizer.kinds.slice(c0) as string[], used: (await slots(h)) - s0 };
}

describe('minifig component trigger', () => {
  test('LOCK fig-component-trigger: a confident minifig component (by id or by category) makes one fig search on the same crop; a part that is not a component makes none', async () => {
    for (const d of ['comp-fig', 'comp-cat']) {
      const x = await named(d);
      expect(x.r.status, d).toBe(201); expect(x.kinds, d).toEqual(['part', 'fig']); expect(x.used, d).toBe(2);
    }
    for (const d of ['comp-plate', 'sure', 'close']) {
      const x = await named(d);
      expect(x.r.status, d).toBe(201); expect(x.kinds, d).toEqual(['part']); expect(x.used, d).toBe(1);
      expect(x.r.json.item_type, d).toBe('P');
    }
  });
  test('LOCK fig-component-above-cutoff: a fig that clears the cutoff makes the fig card, and the part answer rides along hidden', async () => {
    const { h, batch, r } = await named('comp-fig');
    expect(r.json).toMatchObject({ item_type: 'M', state: 'pending', identify: { status: 'ok' } });
    expect(r.json.identify.candidates[0]).toMatchObject({ part_no: 'cty0001', item_type: 'M' });
    expect(r.json.identify.candidates[0].category).toBeUndefined();
    expect(r.json.identify.parts).toBeUndefined(); // hidden: not part of the card the sorter gets
    const ev = (await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/events`)).json.data.find((e: any) => e.type === 'card.added');
    expect(ev.payload.identify.parts.map((x: any) => x.part_no)).toEqual(['973pb0001c01']);
    expect(ev.payload.identify.parts[0].category).toBeUndefined();
    expect(JSON.stringify(ev.payload).length).toBeLessThan(7000);
  });
  test('LOCK fig-component-below-cutoff: a fig under the cutoff, a close pair, a part answer, no fig, or a fig error leaves the part card as the parts search made it; a fig that beats a weak part goes to check by hand', async () => {
    for (const d of ['comp-lowfig', 'comp-closefig', 'comp-nofig', 'comp-figerr', 'comp-partfig']) {
      const x = await named(d);
      expect(x.r.status, d).toBe(201); expect(x.kinds, d).toEqual(['part', 'fig']);
      expect(x.r.json, d).toMatchObject({ item_type: 'P', state: 'pending', identify: { status: 'ok', candidates: [{ part_no: '973pb0001c01', item_type: 'P', score: 0.91 }] } });
      expect(x.r.json.identify.parts, d).toBeUndefined();
    }
    const weak = await named('comp-weak');
    expect(weak.r.json).toMatchObject({ item_type: 'M', state: 'check_by_hand', chosen: null });
    expect(weak.r.json.identify.candidates[0]).toMatchObject({ part_no: 'cty0001', score: 0.6 });
  });
  test('LOCK fig-component-loose-torso: a loose torso with a confident part and a weaker or equal fig stays a part card, even when the fig clears the cutoff, unless the crop is shaped like a whole figure', async () => {
    const send = async (directive: string, px: [number, number]) => {
      const h: any = await setup(); const { batch } = await batchWithDrawer(h, 'sorterA');
      const form = crop(directive, 0, px); form.append('meta', '{}');
      const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form });
      return { r, kinds: h.recognizer.kinds as string[] };
    };
    for (const d of ['comp-loose', 'comp-equal', 'comp-closehigh', 'comp-lowfig']) { // fig .72 under part .95; fig = part; close figs over a confident .72 part; fig .5
      const { r, kinds } = await send(d, [320, 240]);
      expect(r.status, d).toBe(201); expect(kinds, d).toEqual(['part', 'fig']);
      expect(r.json, d).toMatchObject({ item_type: 'P', state: expect.stringMatching(/^(pending|check_by_hand)$/), identify: { candidates: [{ part_no: '973pb0001c01' }] } });
    }
    const loose = await send('comp-loose', [240, 320]); // 1.33: a torso with arms is not a long box
    expect(loose.r.json.item_type).toBe('P');
    const whole = await send('comp-loose', [200, 400]); // 2.0: a whole figure's shape, and the fig clears the cutoff
    expect(whole.r.json).toMatchObject({ item_type: 'M', identify: { candidates: [{ part_no: 'cty0001' }] } });
    const wholeWeak = await send('comp-closehigh', [200, 400]); // shape alone never converts a fig that does not clear the cutoff
    expect(wholeWeak.r.json.item_type).toBe('P');
    expect(fitsWholeFig({ w: 200, h: 400 })).toBe(true); expect(fitsWholeFig({ w: 400, h: 200 })).toBe(true);
    for (const wh of [{ w: 320, h: 240 }, { w: 100, h: 100 }, { w: 100, h: 300 }, { w: 0, h: 0 }, null, undefined]) expect(fitsWholeFig(wh), JSON.stringify(wh)).toBe(false);
  });
  test('LOCK fig-component-never-after-error: a parts error never makes a fig call, and a fig error never fails the card', async () => {
    const e = await named('error');
    expect(e.r.status).toBe(502); expect(e.kinds).toEqual(['part']);
    const f = await named('comp-figerr');
    expect(f.r.status).toBe(201); expect(f.r.json.state).toBe('pending');
  });
  test('LOCK fig-component-caps: the component fig search takes its own slot from the per-person cap and is skipped when the cap is full, and a replay makes no call', async () => {
    const full = await named('comp-fig', { limit: 1 });
    expect(full.r.status).toBe(201); expect(full.r.json).toMatchObject({ item_type: 'P', state: 'pending' });
    expect(full.kinds).toEqual(['part']); expect(full.used).toBe(1);
    const per = await named('comp-fig', { limit: 200, perMinute: 1 });
    expect(per.r.json.item_type).toBe('P'); expect(per.kinds).toEqual(['part']);
    const two = await named('comp-fig', { limit: 2 });
    expect(two.r.json.item_type).toBe('M'); expect(two.used).toBe(2);
    const h: any = await setup(); const { batch } = await batchWithDrawer(h, 'sorterA');
    const { cardForm } = await import('./helpers/harness');
    const send = () => h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}, 'comp-fig'), key: 'comp-replay-key-0001' });
    const first = await send(); const c0 = h.recognizer.calls; const s0 = await slots(h);
    const again = await send();
    expect(again.status).toBe(201); expect(again.json).toEqual(first.json);
    expect(h.recognizer.calls - c0).toBe(0); expect(await slots(h) - s0).toBe(0);
  });
  test('LOCK fig-component-rule: the component rule reads the namer category or a small vetted id list, and the category never reaches a stored card', () => {
    for (const id of ['973', '973pb0123c01', '973c01', '970', '970c00', '970d01', '970x26', '971', '3626', '3626bpx12', '3626cpb0123', '3815c01', '3816', '3817c01', '981', '982', '983', '3625', '3901'])
      expect(isMinifigComponent({ part_no: id }), id).toBe(true);
    for (const id of ['3001', '3023', '9730', '9700', '97', '30362', 'cty0001', '3627', '9811', '2431'])
      expect(isMinifigComponent({ part_no: id }), id).toBe(false);
    for (const cat of ['Minifigure, Torso', 'Minifigure, Legs', 'minifigure, hair', 'Minifigure, Headgear', 'Minifigure, Head', 'Minifigure, Hips', 'Minifigures, Arm', 'Minifigure, Body Wear'])
      expect(isMinifigComponent({ part_no: '99999', category: cat }), cat).toBe(true);
    for (const cat of ['Minifigure, Utensil', 'Minifigure, Weapon', 'Minifigure, Cape', 'Minifigure', 'Plate', 'Brick, Modified', 'Not a minifigure, torso'])
      expect(isMinifigComponent({ part_no: '99999', category: cat }), cat).toBe(false);
    const ok = (part_no: string, score: number, category?: string) => ({ status: 'ok', candidates: [{ part_no, name: '', item_type: 'P' as const, score, category }] });
    expect(topIsMinifigComponent(ok('973c01', 0.9))).toBe(true);
    expect(topIsMinifigComponent(ok('973c01', 0.2))).toBe(false); // weak answers use the L-49 fallback instead
    expect(topIsMinifigComponent({ status: 'none' })).toBe(false);
    expect(topIsMinifigComponent({ status: 'error' })).toBe(false);
    const m = mapBrickognize({ items: [{ id: '3626', name: 'Head', type: 'part', category: 'Minifigure, Head', score: 0.9 }, { id: '3001', name: 'Brick', type: 'part', category: 42, score: 0.5 }, { id: '3023', name: 'Plate', type: 'part', category: `Plate\u202e${'x'.repeat(200)}`, score: 0.4 }] }) as any;
    expect(m.candidates.map((c: any) => c.category)).toEqual(['Minifigure, Head', undefined, expect.stringMatching(/^Plate x+$/)]);
    expect(m.candidates[2].category.length).toBeLessThanOrEqual(64);
    expect(componentFigChoice({ status: 'ok', candidates: [{ part_no: 'p', name: '', item_type: 'P', score: 0.9 }] }, { status: 'ok', candidates: [{ part_no: 'f', name: '', item_type: 'M', score: 0.95 }] })).toBe('fig');
    expect(componentFigChoice({ status: 'ok', candidates: [{ part_no: 'p', name: '', item_type: 'P', score: 0.9 }] }, { status: 'ok', candidates: [{ part_no: 'f', name: '', item_type: 'M', score: 0.65 }] })).toBe('part');
    const P = (score: number) => ({ status: 'ok' as const, candidates: [{ part_no: 'p', name: '', item_type: 'P' as const, score }] });
    const F = (...scores: number[]) => ({ status: 'ok' as const, candidates: scores.map((score, i) => ({ part_no: `f${i}`, name: '', item_type: 'M' as const, score })) });
    expect(componentFigChoice(P(0.9), F(0.9))).toBe('part'); // equal: a loose piece stays a part
    expect(componentFigChoice(P(0.95), F(0.72))).toBe('part'); // clears the cutoff but is not better
    expect(componentFigChoice(P(0.95), F(0.72), { w: 200, h: 400 })).toBe('fig'); // or the crop fits a whole figure
    expect(componentFigChoice(P(0.72), F(0.82, 0.8))).toBe('part'); // by-hand fig never beats a confident part
    expect(componentFigChoice(P(0.72), F(0.82, 0.8), { w: 200, h: 400 })).toBe('part'); // and shape alone never makes it
    expect(componentFigChoice(P(0.69), F(0.7, 0.68))).toBe('fig'); // part under 0.70 too: by hand
    expect(componentFigChoice({ status: 'ok', candidates: [{ part_no: 'p', name: '', item_type: 'P', score: 0.5 }] }, { status: 'ok', candidates: [{ part_no: 'f', name: '', item_type: 'M', score: 0.55 }] })).toBe('fig');
  });
  test('LOCK fig-component-exact-ids: a component part number is the exact base number plus letter-led print and variant suffixes, so 36260, 39010 and 9730 never trigger', () => {
    for (const id of ['3626', '3626a', '3626b', '3626bpb0123', '3626bp01', '3626cpb0123', '3626bpx12', '3625', '3625a', '3901', '3901a', '973', '973pb0001c01', '973c01', '973p01', '970', '970c00', '970d01', '970x26', '971', '971x1', '3815', '3815c01', '3816c01', '3817', '981', '981c01', '982p01', '983', '983c01', '3626B', '973PB0001C01', '3815pr0001', '3816pr0002', '3817pr0003', '973bpr1234c01', '970bpr0001', '28621', '28621pb01', '76382', '76382pb001', '88585', '88585pr0001', '41879', '41879pr0001', '37364', '37364pr0001', '16709', '16709pb01', '62810', '62810pb01', '6093', '6093a', '92081', '92081pb01'])
      expect(isMinifigComponent({ part_no: id }), id).toBe(true);
    for (const id of ['36260', '36261', '3626000', '3626-1', '3625000', '36250', '39010', '39011', '3901000', '9730', '97300', '9700', '9701', '97', '9710', '9711', '38150', '3814', '3818', '9810', '9811', '9830', '3627', '3900', '3902', '973.1', '970_a', '13626', 'x973', '3819', '3820', '286210', '763820', '885850', '418790', '373640', '167090', '628100', '60930', '920810'])
      expect(isMinifigComponent({ part_no: id }), id).toBe(false);
  });
  test('LOCK fig-component-trigger-edge: the component trigger starts at exactly 0.30 and not below (below is the weak-result path)', () => {
    const at = (score: number) => topIsMinifigComponent({ status: 'ok', candidates: [{ part_no: '973pb0001c01', name: 'Torso', item_type: 'P', score } as any] });
    expect(at(0.3)).toBe(true); expect(at(0.29)).toBe(false);
  });
});
