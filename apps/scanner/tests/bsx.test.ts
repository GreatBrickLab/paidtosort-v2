// BrickStore BSX format (same shape v1 wrote and Bricqer imports): snapshot-locked.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { toBSX, toCSV, toJSON } from '../src/scanner/bsx';
import type { Lot } from '../src/scanner/reducer';
import { exportFileName } from '../src/scanner/names';
import { FixtureCatalog } from '../src/scanner/adapters/catalog';
import { type H, addCard, batchWithDrawer, setup } from './helpers/harness';

const lot = (o: Partial<Lot>): Lot => ({ key: 'k', drawer: 'TEST-A1', drawer_entered: o.drawer ?? 'TEST-A1', item_type: 'P', part_no: '3001', name: 'Brick 2 x 4', color_id: 5, color_name: 'Red', condition: 'U', qty: 3, note: '', card_ids: [], color_source: 'sorter', ...o });

test('LOCK bsx-format snapshot: BrickStoreXML, Remarks = drawer, Comments = note, fig ColorID 0, no Price/Cost', () => {
  const out = toBSX([
    lot({}),
    lot({ part_no: '15573', name: 'Plate, Modified 1 x 2 with 1 Stud (Jumper)', color_id: 86, color_name: 'Light Bluish Gray', qty: 1, note: 'tan & "scuffed" <x>' }),
    lot({ drawer: 'TEST-B2', item_type: 'M', part_no: 'cty0001', name: 'Town Figure (test)', color_id: 0, color_name: '', qty: 1 }),
    lot({ part_no: '3005', color_id: null, color_name: '' }), // no color → left out
  ]);
  expect(out).toMatchSnapshot();
  expect(out).not.toMatch(/<Price>|<Cost>/);
  expect(out).toContain('<Remarks>TEST-A1</Remarks>');
  expect(out).toContain('<Comments>tan &amp; &quot;scuffed&quot; &lt;x&gt;</Comments>');
  expect(out).not.toContain('<ItemID>3005</ItemID>');
});

test('LOCK csv-formula-guard and JSON shape', () => {
  const csv = toCSV([lot({ note: '=HYPERLINK("x")' })]);
  expect(csv.split('\r\n')[0]).toBe('Drawer,Type,Part,Name,Color ID,Color,Condition,Quantity,Note,Color source');
  expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  expect(toJSON({ id: 'bat_x', name: 'n', condition: 'U' }, [lot({})]).lots[0]).toEqual({ part_no: '3001', item_type: 'P', color_id: 5, color_name: 'Red', name: 'Brick 2 x 4', qty: 3, condition: 'U', drawer_code: 'TEST-A1', drawer_code_entered: 'TEST-A1', note: '', color_source: 'sorter' });
});

test('A&S PR52 L2: the CSV formula guard also catches a formula sign after leading spaces or quotes, and the fullwidth signs', () => {
  for (const v of [' =1+1', '  +SUM(A1)', '"=1', "'-2", '\u3000@x', '＝SUM(A1)', '＋1', '－1', '＠x', ' \t=1']) {
    const row = toCSV([lot({ drawer: v, note: v })]).split('\r\n')[1];
    const quoted = `"'${v.replace(/"/g, '""')}"`;
    expect(row.startsWith(`${quoted},`), JSON.stringify(v)).toBe(true); // Drawer (as typed)
    expect(row, JSON.stringify(v)).toContain(`,${quoted},`); // Note
  }
  for (const v of ['Shelf -1', 'A=1', 'Bin @2']) expect(toCSV([lot({ drawer: v })]).split('\r\n')[1].startsWith(`${v},`), v).toBe(true);
});

test('file names: Chicago time, slugged batch name', () => {
  expect(exportFileName('Sam 11-24-26 B', '2026-11-24T17:31:00Z', 'bsx')).toBe('scan-sam-11-24-26-b-20261124-1131.bsx');
  expect(exportFileName('Sam', '2026-12-01T05:59:00Z', 'csv')).toBe('scan-sam-20261130-2359.csv');
});

let h: H;
beforeAll(async () => { h = await setup({ now: () => new Date('2026-11-24T17:31:00Z') }); });
afterAll(async () => { await h.close(); });
test('LOCK bsx-end-to-end snapshot from a real batch', async () => {
  const { batch } = await batchWithDrawer(h, 'sorterA', 'N');
  for (const d of ['part=3001,score=0.9', 'part=3001,score=0.9', '']) {
    const c = await addCard(h, batch.id, d);
    await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/decision`, { body: { state: 'approved' } });
  }
  await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/drawers`, { body: { code: 'test-b2' } });
  const fig = await addCard(h, batch.id, 'fig');
  await h.call('sorterA', 'POST', `/scanner/cards/${fig.json.id}/decision`, { body: { state: 'approved' } });
  await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/finish`);
  const ex = await h.call('admin', 'POST', `/scanner/batches/${batch.id}/exports`, { body: { format: 'bsx' } });
  const file = await h.call('admin', 'GET', `/scanner/exports/${ex.json.id}/file`);
  expect(file.headers.get('content-type')).toMatch(/application\/xml/);
  expect(file.text).toMatchSnapshot();
});

test('LOCK csv-formula-guard-end-to-end: a part name starting with "=" comes out of the real CSV export quoted and defused', async () => {
  const { batch } = await batchWithDrawer(h);
  const c = await addCard(h, batch.id, 'formula');
  expect(c.json.chosen.name.startsWith('=')).toBe(true);
  await h.call('sorterA', 'PATCH', `/scanner/cards/${c.json.id}`, { body: { note: '@SUM(A1)' } });
  const ok = await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/decision`, { body: { state: 'approved' } });
  expect(ok.status, ok.text).toBe(200);
  expect((await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/finish`)).status).toBe(200);
  const ex = await h.call('admin', 'POST', `/scanner/batches/${batch.id}/exports`, { body: { format: 'csv' } });
  expect(ex.status, ex.text).toBe(201);
  const file = await h.call('admin', 'GET', `/scanner/exports/${ex.json.id}/file`);
  const row = file.text.split('\r\n')[1];
  expect(row).toContain(`"'=HYPERLINK(""http://example.invalid"",""Plate 2 x 2"")"`);
  expect(row).toContain(`"'@SUM(A1)"`);
  for (const cell of row.match(/("([^"]|"")*"|[^,]*)/g) ?? []) expect(cell, row).not.toMatch(/^[=+\-@]/);
});

test('stand-in catalog: Chris\'s mat parts have named public colors and no values, so their cards can be approved and exported', async () => {
  const cat = new FixtureCatalog();
  const mat: Record<string, number[]> = { '3063b': [156, 153], '85080': [], '32566': [11], '60581': [12], '3022': [], '3003': [] };
  for (const [part, must] of Object.entries(mat)) {
    expect(cat.part(part)?.name, part).toBeTruthy();
    expect(cat.validColors(part).length, part).toBeGreaterThanOrEqual(3);
    for (const id of must) expect(cat.validColors(part), part).toContain(id);
    for (const id of cat.validColors(part)) { expect(cat.colorName(id), `${part} color ${id}`).not.toBe(''); expect(cat.value(part, id)).toBeNull(); }
  }
  expect(cat.colorName(156)).toBe('Medium Azure'); expect(cat.colorName(12)).toBe('Trans-Clear');
  const { batch } = await batchWithDrawer(h);
  const card = await addCard(h, batch.id, 'part=3063b,score=0.9');
  for (const c of card.json.colors as { color_id: number }[]) expect(cat.validColors('3063b')).toContain(c.color_id);
  expect(card.json.allowed_decisions).toContain('approved');
});

test('stand-in catalog: the test minifig lists color 0, its pieces, a fig value and a part-out value', () => {
  const cat = new FixtureCatalog();
  const pieces = cat.figPieces('cty0001');
  expect(cat.part('cty0001')?.name).toBe('Town Figure (test)');
  expect(cat.validColors('cty0001')).toEqual([0]);
  expect(cat.colorName(0)).toBe('(Not Applicable)');
  expect(cat.value('cty0001', 0)).toBe(4.5);
  expect(pieces).toEqual([{ part_no: '973', color_id: 1, qty: 1 }, { part_no: '970c00', color_id: 11, qty: 1 }, { part_no: '3626', color_id: 3, qty: 1 }]);
  expect(pieces.reduce((n, p) => n + p.qty * (cat.value(p.part_no, p.color_id) ?? NaN), 0)).toBe(8.3);
});
