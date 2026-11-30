// Drawer-code widening (API-RULES §9.9): validation at every input point, no silent drop, exact export, first spelling, spec.
// Plain literals only; no real store codes.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type H, SPEC, addCard, batchWithDrawer, conforms, setup } from './helpers/harness';
import { Store } from '../src/scanner/store';

let h: H;
beforeEach(async () => { h = await setup({ now: () => new Date('2026-11-24T17:31:00Z') }); });
afterEach(async () => { await h.close(); });

const ASTRAL = '𝒜'; // one code point, two UTF-16 units
const LONG_OK = ASTRAL + 'x'.repeat(127); // 128 code points
const TOO_LONG = 'x'.repeat(129);
// Controls, plus (A&S PR52 M1) characters that reorder or hide text, an invisible-only code, a noncharacter and a lone surrogate.
const BAD_CHARS = ['a\tb', 'a\u0000b', 'a\u007fb', 'a\rb', 'a\u0085b', 'a\u202eb', 'a\u200bb', '\u200b', 'a\ufffeb', 'a\ud800b'];
const PUNCT = [',', '/', '.', '$', '+', ':', '!', '@', '*', '(', '[', ']', '-', '_', '&', ')'];

async function newBatch() {
  const { batch } = await batchWithDrawer(h); // current drawer TEST-A1
  return batch.id as string;
}
const openDrawer = (id: string, code: unknown) => h.call('sorterA', 'POST', `/scanner/batches/${id}/drawers`, { body: { code } });
const photo = (id: string, drawer_code: unknown) => h.call('sorterA', 'POST', `/scanner/batches/${id}/photos`, { body: { boxes: 1, drawer_code } });
const sync = (id: string, events: unknown[]) => h.call('sorterA', 'POST', `/scanner/batches/${id}/events`, { body: { events } });
const batch = async (id: string) => (await h.call('sorterA', 'GET', `/scanner/batches/${id}`)).json;
const drawersOf = async (id: string) => (await h.call('sorterA', 'GET', `/scanner/batches/${id}/drawers`)).json.data as { code: string; drawer_code_entered: string }[];
let n = 0;
const ceid = () => `dw-${String(++n).padStart(4, '0')}-test`;

function refused(r: { status: number; json: any }, field: string, code: string) {
  expect(r.status, JSON.stringify(r.json)).toBe(400);
  expect(r.json.code).toBe('invalid_request');
  expect(r.json.errors).toEqual([expect.objectContaining({ field, code })]);
}

describe('T5 validation at each input point', () => {
  test('open drawer: 128 code points (one astral) ok, 129 too long, control characters refused, LF/CRLF ok, blank refused, punctuation round-trips', async () => {
    const id = await newBatch();
    const ok = conforms(await openDrawer(id, LONG_OK), 'POST', '/scanner/batches/{batch_id}/drawers');
    expect(ok.status, ok.text).toBe(201);
    expect(ok.json.drawer_code_entered).toBe(LONG_OK);
    refused(await openDrawer(id, TOO_LONG), 'json.code', 'drawer_code_too_long');
    for (const bad of BAD_CHARS) refused(await openDrawer(id, bad), 'json.code', 'drawer_code_invalid_character');
    for (const good of ['Bin\nfour', 'Bin\r\nfive']) expect((await openDrawer(id, good)).status).toBe(201);
    refused(await openDrawer(id, '   '), 'json.code', 'drawer_code_blank');
    for (const p of PUNCT) {
      const code = `Test bin ${p} 9 long enough to be new`;
      const r = await openDrawer(id, code);
      expect(r.status, p).toBe(201);
      expect(r.json.drawer_code_entered, p).toBe(code);
    }
    const ds = await drawersOf(id);
    expect(ds.find((d) => d.drawer_code_entered === 'Bin\r\nfive')?.code).toBe('BIN FIVE');
  });

  test('photo drawer_code and card meta.drawer_code: same limits', async () => {
    const id = await newBatch();
    expect((await openDrawer(id, LONG_OK)).status).toBe(201);
    expect((await photo(id, LONG_OK)).status).toBe(201);
    refused(await photo(id, TOO_LONG), 'json.drawer_code', 'drawer_code_too_long');
    for (const bad of BAD_CHARS) refused(await photo(id, bad), 'json.drawer_code', 'drawer_code_invalid_character');
    refused(await photo(id, '  '), 'json.drawer_code', 'drawer_code_blank');
    const c = await addCard(h, id, 'part=3001,score=0.9', { drawer_code: LONG_OK });
    expect(c.status, c.text).toBe(201);
    refused(await addCard(h, id, '', { drawer_code: TOO_LONG }), 'form.meta.drawer_code', 'drawer_code_too_long');
    for (const bad of BAD_CHARS) refused(await addCard(h, id, '', { drawer_code: bad }), 'form.meta.drawer_code', 'drawer_code_invalid_character');
    refused(await addCard(h, id, '', { drawer_code: ' ' }), 'form.meta.drawer_code', 'drawer_code_blank');
  });

  test('synced drawer.opened: same limits; good codes acked and stored as sent', async () => {
    const id = await newBatch();
    const good = [LONG_OK, 'Bin\nsix', ...PUNCT.map((p) => `Synced bin ${p} 7 long enough to be new`)];
    const bad: [string, string][] = [[TOO_LONG, 'bad_drawer_code'], ...BAD_CHARS.map((b) => [b, 'bad_drawer_code'] as [string, string]), ['   ', 'bad_drawer_code']];
    const goodIds = good.map(() => ceid()); const badIds = bad.map(() => ceid());
    const r = conforms(await sync(id, [...good.map((code, i) => ({ client_event_id: goodIds[i], type: 'drawer.opened', payload: { code } })),
      ...bad.map(([code], i) => ({ client_event_id: badIds[i], type: 'drawer.opened', payload: { code } }))]), 'POST', '/scanner/batches/{batch_id}/events');
    expect(r.json.acks.map((a: any) => a.client_event_id)).toEqual(goodIds);
    expect(r.json.rejected).toEqual(badIds.map((client_event_id, i) => ({ client_event_id, reason: bad[i][1] })));
    const entered = (await drawersOf(id)).map((d) => d.drawer_code_entered);
    for (const code of good) expect(entered).toContain(code);
  });

  test('clients may not send the drawer_key marker', async () => {
    const id = await newBatch();
    const r = await sync(id, [{ client_event_id: ceid(), type: 'drawer.opened', payload: { code: 'Q1', drawer_key: 'a1' } }]);
    expect(r.json.rejected[0].reason).toBe('unknown_payload_key');
  });
});

describe('LOCK drawer-code-no-silent-drop (T6)', () => {
  test('an invalid code is refused with a reason; nothing is written and the current drawer stays', async () => {
    const id = await newBatch();
    const store = new Store(h.db);
    const before = (await store.events(id)).length;
    refused(await openDrawer(id, TOO_LONG), 'json.code', 'drawer_code_too_long');
    expect((await batch(id)).current_drawer).toBe('TEST-A1');
    refused(await photo(id, 'a\tb'), 'json.drawer_code', 'drawer_code_invalid_character');
    refused(await addCard(h, id, '', { drawer_code: TOO_LONG }), 'form.meta.drawer_code', 'drawer_code_too_long');
    expect((await store.events(id)).length).toBe(before);
    const cards = await h.call('sorterA', 'GET', `/scanner/batches/${id}/cards`);
    expect(cards.json.data).toHaveLength(0);
    // Synced: rejected with bad_drawer_code, never acked; a later good event in the same request is handled as usual.
    const [a, b, c] = [ceid(), ceid(), ceid()];
    const r = await sync(id, [
      { client_event_id: a, type: 'drawer.opened', payload: { code: TOO_LONG } },
      { client_event_id: b, type: 'photo.taken', payload: { photo_id: 'pho_dwtest1', boxes: 1, drawer_code: 'a\u0000b' } },
      { client_event_id: c, type: 'batch.noted', payload: { note: 'still handled' } },
    ]);
    expect(r.json.rejected).toEqual([{ client_event_id: a, reason: 'bad_drawer_code' }, { client_event_id: b, reason: 'bad_drawer_code' }]);
    expect(r.json.acks.map((x: any) => x.client_event_id)).toEqual([c]);
    const s = await batch(id);
    expect(s.current_drawer).toBe('TEST-A1');
    expect((await drawersOf(id)).map((d) => d.code)).toEqual(['TEST-A1']);
  });

  test('a missing drawer_code still means the current drawer', async () => {
    const id = await newBatch();
    const p = await photo(id, undefined);
    expect(p.status).toBe(201);
    expect(p.json.drawer_code).toBe('TEST-A1');
  });

  test('new drawer events carry the server marker; card and photo use the long code key', async () => {
    const id = await newBatch();
    const code = 'Test shelf 3/row (a) & b+c, x:1 long';
    expect((await openDrawer(id, code)).status).toBe(201);
    const p = await photo(id, code);
    expect(p.json.drawer_code).toBe('TEST SHELF 3/ROW (A) & B+C, X:1 LONG');
    const c = await addCard(h, id, 'part=3001,score=0.9', { photo_id: p.json.id, box: 1 });
    expect(c.status, c.text).toBe(201);
    expect(c.json.drawer_code).toBe('TEST SHELF 3/ROW (A) & B+C, X:1 LONG');
    const evs = await new Store(h.db).events(id);
    for (const e of evs.filter((x) => ['drawer.opened', 'photo.taken', 'card.added'].includes(x.type))) expect(e.payload.drawer_key, e.type).toBe('a1');
    expect(evs.find((e) => e.type === 'drawer.opened' && e.payload.code === code)).toBeTruthy();
  });
});

describe('T7 export exactly as stored, T9 first spelling wins', () => {
  async function exportOf(id: string, format: 'bsx' | 'csv' | 'json') {
    const ex = await h.call('admin', 'POST', `/scanner/batches/${id}/exports`, { body: { format } });
    expect(ex.status, ex.text).toBe(201);
    return (await h.call('admin', 'GET', `/scanner/exports/${ex.json.id}/file`)).text;
  }
  const SPACED = ' Shelf 3 / Row (A) ';
  const WITH_LF = 'Bin "7",\nlower';
  let id: string;
  beforeEach(async () => {
    const b = await h.call('sorterA', 'POST', '/scanner/batches', { body: { condition: 'U' } });
    id = b.json.id;
    for (const [code, dup, part] of [[SPACED, ' shelf  3 / row (a)', '3001'], [WITH_LF, 'BIN "7", LOWER', '3003']]) {
      expect((await openDrawer(id, code)).status).toBe(201);
      const one = await addCard(h, id, `part=${part},score=0.9`);
      expect((await openDrawer(id, dup)).status).toBe(200); // same key → same drawer, spelling kept
      const two = await addCard(h, id, `part=${part},score=0.9`);
      for (const c of [one, two]) expect((await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/decision`, { body: { state: 'approved' } })).status).toBe(200);
    }
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${id}/finish`)).status).toBe(200);
  });

  test('T9: one drawer per key, drawer_code_entered is the first spelling', async () => {
    const ds = await drawersOf(id);
    expect(ds.map((d) => d.drawer_code_entered)).toEqual([SPACED, WITH_LF]);
  });

  test('BSX Remarks: XML-escaped, LF as &#10;, parses back to the same bytes; one lot per drawer', async () => {
    const xml = await exportOf(id, 'bsx');
    expect(xml).toContain('<Remarks> Shelf 3 / Row (A) </Remarks>');
    expect(xml).toContain('<Remarks>Bin &quot;7&quot;,&#10;lower</Remarks>');
    const remarks = [...xml.matchAll(/<Remarks>([^<]*)<\/Remarks>/g)].map((m) => m[1]
      .replace(/&#10;/g, '\n').replace(/&#13;/g, '\r').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
    expect(remarks).toEqual([SPACED, WITH_LF]);
    expect(xml.match(/<Qty>2<\/Qty>/g)).toHaveLength(2);
  });

  test('CSV Drawer: RFC 4180 quoting, parses back to the same bytes', async () => {
    const csv = await exportOf(id, 'csv');
    const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false;
    for (let i = 0; i < csv.length; i++) {
      const ch = csv[i];
      if (q) { if (ch === '"' && csv[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
      if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\r' && csv[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; } else cell += ch;
    }
    expect(rows.slice(1).map((r) => r[0])).toEqual([SPACED, WITH_LF]);
    expect(csv).toContain('"Bin ""7"",\nlower"');
  });

  test('JSON: the string as stored', async () => {
    const j = JSON.parse(await exportOf(id, 'json'));
    expect(j.lots.map((l: any) => l.drawer_code_entered)).toEqual([SPACED, WITH_LF]);
    expect(j.lots.map((l: any) => l.drawer_code)).toEqual(['SHELF 3 / ROW (A)', 'BIN "7", LOWER']);
  });
});

test('T10 spec: drawer_code_entered max 128 with the input pattern; input code fields max 128', () => {
  const s = SPEC.components.schemas;
  const entered = s.ScannerDrawer.properties.drawer_code_entered;
  const PATTERN = entered.pattern as string;
  // The documented pattern matches the §3 rule narrowed by A&S PR52 M1 (no invisible or reordering characters).
  const re = new RegExp(PATTERN);
  for (const ok of ['A1', 'Shelf 3 / Row (A)', 'A\nB', 'A\r\nB', 'Étagère 2', '😀 bin', 'A\u00a0B']) expect(re.test(ok), JSON.stringify(ok)).toBe(true);
  for (const bad of ['', '   ', 'A\tB', 'A\rB', 'A\u0085B', 'A\u202eB', 'A\u200bB', '\u200b', 'A\ufeffB', 'A\u00adB', 'A\ufffeB', 'A\ud800B', 'A\u{e0041}B', '\u3164'])
    expect(re.test(bad), JSON.stringify(bad)).toBe(false);
  expect(entered).toMatchObject({ type: 'string', minLength: 1, maxLength: 128, pattern: PATTERN });
  expect(s.ScannerExportFile ? JSON.stringify(s.ScannerExportFile) : JSON.stringify(SPEC)).toContain('drawer_code_entered');
  const body = (path: string, ct = 'application/json') => SPEC.paths[path].post.requestBody.content[ct].schema;
  const ref = (x: any) => (x.$ref ? s[x.$ref.split('/').pop()] : x);
  expect(ref(body('/scanner/batches/{batch_id}/drawers')).properties.code).toMatchObject({ maxLength: 128, pattern: PATTERN });
  expect(ref(body('/scanner/batches/{batch_id}/photos')).properties.drawer_code).toMatchObject({ maxLength: 128, pattern: PATTERN });
  expect(s.ScannerDrawerCode).toMatchObject({ maxLength: 128 });
});

test('A&S PR52 L1: the card list drawer filter refuses an invalid code with 400 naming the problem; a long valid code filters', async () => {
  const id = await newBatch();
  const code = 'Test shelf 3/row (a) & b+c, x:1 long enough';
  expect((await openDrawer(id, code)).status).toBe(201);
  expect((await addCard(h, id, 'part=3001,score=0.9')).status).toBe(201);
  const ok = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${id}/cards?drawer=${encodeURIComponent(code.toUpperCase())}`), 'GET', '/scanner/batches/{batch_id}/cards');
  expect(ok.json.data).toHaveLength(1);
  for (const [bad, why] of [[TOO_LONG, 'drawer_code_too_long'], ['a\u202eb', 'drawer_code_invalid_character'], ['   ', 'drawer_code_blank']] as const) {
    const r = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${id}/cards?drawer=${encodeURIComponent(bad)}`), 'GET', '/scanner/batches/{batch_id}/cards');
    refused(r, 'query.drawer', why);
  }
});
