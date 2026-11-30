// Card-data v2 step 1 (API-RULES §18, BRIEF-card-data-v2 §6): display-safe names. Every §6.4 vector, the QA F12 string, names
// without a term unchanged byte for byte, never empty, a sweep over the stand-in catalog (no listed term survives, color display
// names unique), and the new fields on the card, card list, batch and finds answers. The full BrickStore catalog sweep runs
// locally only (counts in the PR); no catalog rows are in this public repo.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import fixture from '../fixtures/catalog.json';
import { NAME_RULES_VERSION, REMOVED_TERMS, REPLACED_TERMS, displayName, type NameKind } from '../src/scanner/display-names';
import { type H, addCard, batchWithDrawer, conforms, setup } from './helpers/harness';

const V: [string, NameKind, string, string?][] = [
  ["Tile 1 x 8 with White 'LEGO FABULAND Tribute' Pattern", 'part', "Tile 1 x 8 with White 'Tribute' Pattern"],
  ['Minifigure, Headgear Mask Batman Cowl (Angular Ears, Pronounced Brow)', 'part', 'Figure, Headgear Mask Cowl (Angular Ears, Pronounced Brow)'],
  ['Kaadu / Gungan Beast, Star Wars', 'part', 'Kaadu / Gungan Beast'],
  ['Dragon Head (Ninjago) Jaw with Spikes', 'part', 'Dragon Head Jaw with Spikes'],
  ['Technic, Axle and Pin Connector Hub with 2 Perpendicular Axles', 'part', 'Axle and Pin Connector Hub with 2 Perpendicular Axles'],
  ['Duplo Container Box 2 x 4 x 2 Door with Handle (Reinforced)', 'part', 'Large-scale Container Box 2 x 4 x 2 Door with Handle (Reinforced)'],
  ['Tile, Round 1 x 2 Oval with Circle, Dots and Curved Lines on Gold Background Pattern (BrickHeadz Batman (1989))', 'part',
    'Tile, Round 1 x 2 Oval with Circle, Dots and Curved Lines on Gold Background Pattern (1989)'],
  ['Arm Mechanical, Exo-Force, Thin Support', 'part', 'Arm Mechanical, Thin Support'],
  ['Figure Cape Cloth with Copyright Symbol (©) Pattern', 'part', 'Figure Cape Cloth with Copyright Symbol Pattern'],
  ['Dog, Mini Doll Style, Dachshund (Friends)', 'part', 'Dog, Mini Doll Style, Dachshund (Friends)'],
  ["Tile, Modified 2 x 3 with 2 Clips with Iron Man's Mask, Outrider, 'SYSTEM ERROR' and 'INTRUDER ALERT' Pattern (Sticker) - Set 76125", 'part',
    "Tile, Modified 2 x 3 with 2 Clips with Iron Man's Mask, Outrider, 'SYSTEM ERROR' and 'INTRUDER ALERT' Pattern (Sticker) - Set 76125"],
  ['', 'part', 'Part 3049', '3049'],
  ['LEGO®', 'part', 'Part 3001', '3001'],
  ['Fabuland Brown', 'color', 'Brown (1979–91)'],
  ['Bionicle Gold', 'color', 'Gold'],
  ['Minifigure, Headgear', 'category', 'Figure, Headgear'],
  ['DUPLO, Cloth', 'category', 'Large-scale, Cloth'],
  ['BIONICLE', 'category', 'Other'],
];

/** A listed term or a replaced word still in a display name (whole words, any case), or ''. */
const TERMS = [...REMOVED_TERMS, ...REPLACED_TERMS];
const leftover = (s: string) => TERMS.find((t) => new RegExp(`(^|[^A-Za-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}($|[^A-Za-z0-9])`, 'i').test(s)) ?? '';

describe('name rules (§6.4)', () => {
  test('name_rules_version is names-YYYY-MM-DD.N, first names-2026-11-30.1', () => expect(NAME_RULES_VERSION).toBe('names-2026-11-30.1'));
  for (const [raw, kind, want, no] of V) test(`${kind}: ${JSON.stringify(raw)} → ${JSON.stringify(want)}`, () => expect(displayName(raw, kind, no)).toBe(want));
  test("QA F12: the catalog string gives exactly Tile 1 x 8 with White 'Tribute' Pattern", () => {
    expect(displayName("Tile 1 x 8 with White 'LEGO FABULAND Tribute' Pattern", 'part', '4162pb')).toBe("Tile 1 x 8 with White 'Tribute' Pattern");
  });
  test('a name with no listed term or symbol comes back byte for byte', () => {
    for (const s of ['Brick 2 x 4', 'Plate, Modified 1 x 2 with 1 Stud (Jumper)', '  Odd  spacing  kept ', 'Tile 2 x 2 with Groove', 'Trans-Clear', 'Brick 1 x 1 (Friends)'])
      expect(displayName(s, 'part', '1')).toBe(s);
  });
  test('never empty: nothing left gives Part / Figure / Set {no}, Color or Other', () => {
    for (const [raw, kind, no, want] of [[null, 'part', '3001', 'Part 3001'], ['™', 'fig', 'cty0001', 'Figure cty0001'], ['Star Wars', 'set', '75192-1', 'Set 75192-1'],
      ['LEGO', 'color', undefined, 'Color'], ['Technic', 'category', undefined, 'Other'], ['BrickLink', 'part', undefined, 'Part']] as const)
      expect(displayName(raw, kind, no)).toBe(want);
  });
  test('vendors and data sources never survive', () => {
    for (const v of ['BrickLink', 'BrickStore', 'Bricqer', 'Brickognize', 'Rebrickable']) expect(leftover(displayName(`Tile 1 x 2 from ${v} Pattern`, 'part', '3069'))).toBe('');
  });
  test('colors that collide once cleaned keep apart by year range, and CI fails on any duplicate color display name', () => {
    const colors = ['Brown', 'Fabuland Brown', 'Orange', 'Fabuland Orange', 'Lime', 'Fabuland Lime', 'Copper', 'Bionicle Copper', 'Lavender', 'Clikits Lavender', 'Bionicle Gold', 'Gold'];
    const shown = colors.map((c) => displayName(c, 'color'));
    expect(shown).toEqual(['Brown', 'Brown (1979–91)', 'Orange', 'Orange (1983–87)', 'Lime', 'Lime (1982–86)', 'Copper', 'Copper (2001)', 'Lavender', 'Lavender (2005)', 'Gold', 'Gold']);
    // Gold and Bionicle Gold are the brief's own vector ("Bionicle Gold" → "Gold"); the real color table has no plain "Gold" beside it.
    const real = shown.slice(0, 10);
    expect(new Set(real).size).toBe(real.length);
  });
});

describe('stand-in catalog sweep (CI)', () => {
  const parts = Object.entries(fixture.parts as Record<string, { name: string; pieces?: unknown[] }>);
  test('every part and fig display name has no listed term, is never empty, and unchanged names stay byte for byte', () => {
    for (const [no, p] of parts) {
      const kind = no.startsWith('cty') ? 'fig' : 'part';
      const d = displayName(p.name, kind, no);
      expect(d.length, no).toBeGreaterThan(0);
      expect(leftover(d), `${no}: ${d}`).toBe('');
      if (!leftover(p.name)) expect(d, no).toBe(p.name);
    }
    expect(displayName(fixture.parts['32566'].name, 'part', '32566')).toBe('Mask Pakari');
    expect(displayName(fixture.parts['3626'].name, 'part', '3626')).toBe('Figure, Head');
  });
  test('color display names are unique and never empty', () => {
    const shown = Object.values(fixture.colors as Record<string, string>).map((c) => displayName(c, 'color'));
    for (const s of shown) { expect(s.length).toBeGreaterThan(0); expect(leftover(s), s).toBe(''); }
    expect(shown.filter((s, i) => shown.indexOf(s) !== i)).toEqual([]);
  });
});

describe('display names in API answers', () => {
  let h: H;
  beforeAll(async () => { h = await setup({ now: () => new Date('2026-11-30T15:00:00Z') }); });
  afterAll(async () => { await h.close(); });

  test('card, card list and batch carry display names and name_rules_version; raw names stay beside them', async () => {
    const { batch } = await batchWithDrawer(h);
    const added = conforms(await addCard(h, batch.id, 'part=32566,score=0.97'), 'POST', '/scanner/batches/{batch_id}/cards'); expect(added.status, added.text).toBe(201); const card = added.json;
    expect(card.name_rules_version).toBe(NAME_RULES_VERSION);
    expect(card.chosen).toMatchObject({ part_no: '32566', name: 'Bionicle Mask Pakari', display_name: 'Mask Pakari' });
    for (const c of card.identify.candidates) expect(c.display_name).toBe(displayName(c.name, c.item_type === 'M' ? 'fig' : 'part', c.part_no));
    for (const x of [...card.colors, ...card.valid_colors]) expect(x.display_name).toBe(displayName(x.name, 'color'));
    const list = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards`), 'GET', '/scanner/batches/{batch_id}/cards').json;
    expect(list.name_rules_version).toBe(NAME_RULES_VERSION);
    expect(list.data[0]).toMatchObject({ name_rules_version: NAME_RULES_VERSION, chosen: { display_name: 'Mask Pakari' } });
    const b = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}?expand[]=cards`), 'GET', '/scanner/batches/{batch_id}').json;
    expect(b.name_rules_version).toBe(NAME_RULES_VERSION);
    expect(b.cards[0].chosen.display_name).toBe('Mask Pakari');
  });

  test('a minifig card lists its pieces with display names; a held fig and the finds list carry them too', async () => {
    const { batch } = await batchWithDrawer(h, 'sorterB');
    const fig = conforms(await addCard(h, batch.id, 'fig', {}, 'sorterB'), 'POST', '/scanner/batches/{batch_id}/cards').json;
    expect(fig.chosen.display_name).toBe('Town Figure (test)');
    expect(fig.fig_pieces.find((x: any) => x.part_no === '3626')).toMatchObject({ name: 'Minifigure, Head', display_name: 'Figure, Head', color_display_name: 'Yellow' });
    const held = conforms(await h.call('sorterB', 'POST', `/scanner/cards/${fig.id}/hold`, { body: { reason: 'missing_piece', missing: [{ part_no: '3626', color_id: 3, qty: 1 }] } }),
      'POST', '/scanner/cards/{card_id}/hold').json;
    expect(held.missing_pieces).toEqual([expect.objectContaining({ part_no: '3626', display_name: 'Figure, Head', color_display_name: 'Yellow' })]);
    const finds = conforms(await h.call('admin', 'GET', '/scanner/finds?type=held'), 'GET', '/scanner/finds').json;
    expect(finds.name_rules_version).toBe(NAME_RULES_VERSION);
    const f = finds.data.find((x: any) => x.card_id === fig.id);
    expect(f).toMatchObject({ name: 'Town Figure (test)', display_name: 'Town Figure (test)', fig_display_name: null });
    expect(f.missing_pieces).toEqual([expect.objectContaining({ display_name: 'Figure, Head', color_display_name: 'Yellow' })]);
  });
});
