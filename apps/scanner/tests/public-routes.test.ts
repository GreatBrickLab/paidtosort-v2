// Every public route through the API edge (platform job P), each answer checked against contract/openapi.json
// (0.2.0-draft1). The last test asserts every public operation was exercised with a success status here.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { PUBLIC_SPEC, type H, conformsPublic as ok, crop, publicCovered, setup } from './helpers/harness';

let h: H;
beforeAll(async () => { h = await setup({ now: () => new Date('2026-11-24T17:31:00Z') }); });
afterAll(async () => { await h.close(); });
const ids: Record<string, string> = {};
const form = (directive = '', meta?: Record<string, unknown>) => { const fd = crop(directive); if (meta !== undefined) fd.append('meta', JSON.stringify(meta)); return fd; };
const cardForm = (directive = '', meta: Record<string, unknown> = {}) => form(directive, meta);
const addCard = (directive = '', meta?: Record<string, unknown>) => h.callPublic('sorterA', 'POST', `/scanner/batch/${ids.batch}/card/`, { form: cardForm(directive, meta) });
const decide = (id: string, state: string) => h.callPublic('sorterA', 'POST', `/scanner/card/${id}/decision/`, { body: { state } });

describe('sorter flow, public names', () => {
  test('app root lists the resources as absolute URLs', async () => {
    const r = ok(await h.callPublic('sorterA', 'GET', '/scanner/'), 'GET', '/scanner/');
    expect(r.json.batch).toBe('https://scanner.test/api/v1/scanner/batch/');
    expect(r.json.me).toBe('https://scanner.test/api/v1/scanner/me/');
  });
  test('me: camelCase, role UPPER, key.mode a token from the server record, storeKnown', async () => {
    const r = ok(await h.callPublic('sorterA', 'GET', '/scanner/me/'), 'GET', '/scanner/me/');
    expect(r.json).toMatchObject({ user: { id: 'usr_sam_test', role: 'SORTER' }, key: { mode: 'test' }, storeKnown: true });
    expect(r.json).not.toHaveProperty('object');
    expect(Object.keys(r.json.key).sort()).toEqual(['id', 'mode', 'scopes']);
  });
  test('create batch: 201, camelCase, condition kept as a domain code', async () => {
    const r = ok(await h.callPublic('sorterA', 'POST', '/scanner/batch/', { body: { condition: 'U', note: 'Smith lot' } }), 'POST', '/scanner/batch/');
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ status: 'OPEN', condition: 'U', note: 'Smith lot', name: 'Sam 11-24-26' });
    expect(r.json.createdAt).toMatch(/-06:00$/);
    ids.batch = r.json.id;
  });
  test('rename', async () => {
    const r = ok(await h.callPublic('sorterA', 'PATCH', `/scanner/batch/${ids.batch}/`, { body: { name: 'Sam 11-24-26 shelf 3' } }), 'PATCH', '/scanner/batch/{batch_id}/');
    expect(r.json.name).toBe('Sam 11-24-26 shelf 3');
  });
  test('drawers: open two, list as a page', async () => {
    const a = ok(await h.callPublic('sorterA', 'POST', `/scanner/batch/${ids.batch}/drawer/`, { body: { code: 'test-a1' } }), 'POST', '/scanner/batch/{batch_id}/drawer/');
    expect(a.status).toBe(201); expect(a.json).toMatchObject({ code: 'TEST-A1', isCurrent: true });
    await h.callPublic('sorterA', 'POST', `/scanner/batch/${ids.batch}/drawer/`, { body: { code: 'test-b2' } });
    expect(ok(await h.callPublic('sorterA', 'POST', `/scanner/batch/${ids.batch}/drawer/`, { body: { code: 'test-a1' } }), 'POST', '/scanner/batch/{batch_id}/drawer/').status).toBe(200);
    const l = ok(await h.callPublic('sorterA', 'GET', `/scanner/batch/${ids.batch}/drawer/`), 'GET', '/scanner/batch/{batch_id}/drawer/');
    expect(l.json.page).toEqual({ count: 2, number: 1, size: 100, links: { next: null, previous: null } });
    expect(l.json.results.map((d: any) => d.code)).toEqual(['TEST-A1', 'TEST-B2']);
  });
  test('photo', async () => {
    const r = ok(await h.callPublic('sorterA', 'POST', `/scanner/batch/${ids.batch}/photo/`, { body: { boxes: 5 } }), 'POST', '/scanner/batch/{batch_id}/photo/');
    expect(r.json).toMatchObject({ number: 1, drawerCode: 'TEST-A1', boxes: 5 }); ids.photo = r.json.id;
  });
  test('card from a crop (form meta in camelCase), get, update, decide UPPER', async () => {
    const r = ok(await addCard('', { photoId: ids.photo, box: 4 }), 'POST', '/scanner/batch/{batch_id}/card/');
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ state: 'PENDING', photoNumber: 1, box: 4, drawerCode: 'TEST-A1', allowedDecisions: ['APPROVED', 'DROPPED', 'SET_ASIDE', 'UNKNOWN'] });
    ids.card = r.json.id;
    ok(await h.callPublic('sorterA', 'GET', `/scanner/card/${ids.card}/`), 'GET', '/scanner/card/{card_id}/');
    const t = ok(await h.callPublic('team', 'GET', `/scanner/card/${ids.card}/?include[]=VALUES`), 'GET', '/scanner/card/{card_id}/');
    expect(t.json).toMatchObject({ value: '0.04', currency: 'USD' }); expect(t.json).not.toHaveProperty('valueCents');
    const u = ok(await h.callPublic('sorterA', 'PATCH', `/scanner/card/${ids.card}/`, { body: { qty: 3, colorId: 86, note: 'scuffed' } }), 'PATCH', '/scanner/card/{card_id}/');
    expect(u.json).toMatchObject({ qty: 3, colorId: 86, note: 'scuffed' });
    const d = ok(await decide(ids.card, 'APPROVED'), 'POST', '/scanner/card/{card_id}/decision/');
    expect(d.json.state).toBe('APPROVED');
  });
  test('reopen a dropped card', async () => {
    const c = await addCard('part=3001,score=0.9');
    await decide(c.json.id, 'DROPPED');
    const r = ok(await h.callPublic('sorterA', 'POST', `/scanner/card/${c.json.id}/reopen/`), 'POST', '/scanner/card/{card_id}/reopen/');
    expect(r.json.state).toBe('PENDING');
    await decide(c.json.id, 'APPROVED');
  });
  test('recognizer error, then identify again', async () => {
    const r = ok(await addCard('error'), 'POST', '/scanner/batch/{batch_id}/card/');
    expect(r.status).toBe(502); expect(Object.keys(r.json)).toEqual(['detail']);
    const list = await h.callPublic('sorterA', 'GET', `/scanner/batch/${ids.batch}/card/?state=ERROR`);
    const errCard = list.json.results[0].id;
    const retry = ok(await h.callPublic('sorterA', 'POST', `/scanner/card/${errCard}/identify/`, { form: form('part=3005,score=0.97') }), 'POST', '/scanner/card/{card_id}/identify/');
    expect(retry.json.state).toBe('PENDING');
    await decide(errCard, 'APPROVED');
  });
  test('minifig: part out, undo part out, hold, use a piece for the fig', async () => {
    const fig = await addCard('fig');
    expect(fig.json).toMatchObject({ itemType: 'M', minifig: { figValue: '4.50' } });
    const p = ok(await h.callPublic('sorterA', 'POST', `/scanner/card/${fig.json.id}/part-out/`, { body: {} }), 'POST', '/scanner/card/{card_id}/part-out/');
    expect(p.status).toBe(201); expect(p.json.fig.state).toBe('PARTED_OUT');
    const u = ok(await h.callPublic('sorterA', 'POST', `/scanner/card/${fig.json.id}/undo-part-out/`), 'POST', '/scanner/card/{card_id}/undo-part-out/');
    expect(u.json.fig.state).toBe('PENDING');
    const held = ok(await h.callPublic('sorterA', 'POST', `/scanner/card/${fig.json.id}/hold/`, { body: { reason: 'MISSING_PIECE', missing: [{ partNo: '973', colorId: 1, qty: 1 }] } }), 'POST', '/scanner/card/{card_id}/hold/');
    expect(held.json).toMatchObject({ state: 'SET_ASIDE', held: true, holdReason: 'MISSING_PIECE' });
    const piece = await addCard('part=973,score=0.97');
    const c = await h.callPublic('sorterA', 'PATCH', `/scanner/card/${piece.json.id}/`, { body: { colorId: 1 } });
    expect(c.json.badges).toEqual(['HELD_FIG']);
    const use = ok(await h.callPublic('sorterA', 'POST', `/scanner/card/${piece.json.id}/use-for-fig/`, { body: { figCardId: fig.json.id, figBatchId: ids.batch } }), 'POST', '/scanner/card/{card_id}/use-for-fig/');
    expect(use.json).toMatchObject({ state: 'SET_ASIDE', completes: { figCardId: fig.json.id } });
  });
  test('name a no-match box as a minifig; unknown → need help', async () => {
    const c = await addCard('parts-lowfig');
    const r = ok(await h.callPublic('sorterA', 'POST', `/scanner/card/${c.json.id}/as-fig/`, { form: form('fig') }), 'POST', '/scanner/card/{card_id}/as-fig/');
    expect(r.json.itemType).toBe('M');
    await decide(r.json.id, 'APPROVED');
    const n = await addCard('none');
    const help = ok(await h.callPublic('sorterA', 'POST', `/scanner/card/${n.json.id}/need-help/`, { body: { text: "Can't find this one" } }), 'POST', '/scanner/card/{card_id}/need-help/');
    expect(help.json).toMatchObject({ state: 'UNKNOWN', helpText: "Can't find this one" });
  });
  test('card list: page envelope with a count, UPPER filter, no folding of a lowercase choice', async () => {
    const r = ok(await h.callPublic('sorterA', 'GET', `/scanner/batch/${ids.batch}/card/?drawer=test-a1`), 'GET', '/scanner/batch/{batch_id}/card/');
    expect(r.json.page.count).toBe(r.json.results.length); expect(r.json.page.number).toBe(1);
    const up = ok(await h.callPublic('sorterA', 'GET', `/scanner/batch/${ids.batch}/card/?state=UNDECIDED`), 'GET', '/scanner/batch/{batch_id}/card/');
    expect(up.json.results).toEqual([]);
    const low = ok(await h.callPublic('sorterA', 'GET', `/scanner/batch/${ids.batch}/card/?state=undecided`), 'GET', '/scanner/batch/{batch_id}/card/');
    expect(low.status).toBe(400); expect(low.json).toEqual({ state: ['Select a valid choice. undecided is not one of the available choices.'] });
  });
  test('get batch with expand[]=DRAWERS', async () => {
    const r = ok(await h.callPublic('sorterA', 'GET', `/scanner/batch/${ids.batch}/?expand[]=DRAWERS&expand[]=CARDS`), 'GET', '/scanner/batch/{batch_id}/');
    expect(r.json.drawers).toHaveLength(2); expect(r.json.counts.undecided).toBe(0);
  });
  test('events: scanner:camel types in and out, seq__gt', async () => {
    const card = await addCard('part=3001,score=0.9');
    const r = ok(await h.callPublic('sorterA', 'POST', `/scanner/batch/${ids.batch}/event/`, { body: { events: [
      { clientEventId: 'dev1-0001-aaaa', type: 'scanner:cardEdited', deviceId: 'dev_ph1', payload: { cardId: card.json.id, field: 'qty', to: 2 } },
      { clientEventId: 'dev1-0002-aaaa', type: 'scanner:cardDecided', payload: { cardId: card.json.id, state: 'APPROVED' } },
      { clientEventId: 'dev1-0003-aaaa', type: 'scanner:batchFinished', payload: {} },
    ] } }), 'POST', '/scanner/batch/{batch_id}/event/');
    expect(r.json.rejected).toEqual([{ clientEventId: 'dev1-0003-aaaa', reason: 'ROUTE_ONLY' }]);
    const l = ok(await h.callPublic('sorterA', 'GET', `/scanner/batch/${ids.batch}/event/?seq__gt=${r.json.lastSeq - 2}`), 'GET', '/scanner/batch/{batch_id}/event/');
    expect(l.json.results.map((e: any) => e.type)).toEqual(['scanner:cardEdited', 'scanner:cardDecided']);
    expect(l.json.results[1].payload).toMatchObject({ cardId: card.json.id, state: 'APPROVED' });
    expect(l.json.results[0].payload).toMatchObject({ cardId: card.json.id, field: 'qty', to: 2 });
    expect(l.json.results[0].at).toMatch(/[+-]\d{2}:\d{2}$/);
  });
  test('batch list, finish, reopen, finish', async () => {
    const r = ok(await h.callPublic('sorterA', 'GET', '/scanner/batch/'), 'GET', '/scanner/batch/');
    expect(r.json.results.map((b: any) => b.id)).toEqual([ids.batch]); expect(r.json.page.count).toBe(1);
    const f = ok(await h.callPublic('sorterA', 'POST', `/scanner/batch/${ids.batch}/finish/`), 'POST', '/scanner/batch/{batch_id}/finish/');
    expect(f.json.batch.status).toBe('FINISHED');
    const o = ok(await h.callPublic('sorterA', 'POST', `/scanner/batch/${ids.batch}/reopen/`), 'POST', '/scanner/batch/{batch_id}/reopen/');
    expect(o.json.status).toBe('OPEN');
    expect((await h.callPublic('sorterA', 'POST', `/scanner/batch/${ids.batch}/finish/`)).status).toBe(200);
  });
});

describe('admin flow, public names', () => {
  test('all finished batches; finds lists', async () => {
    const r = ok(await h.callPublic('admin', 'GET', '/scanner/batch/?owner=ALL&status=FINISHED'), 'GET', '/scanner/batch/');
    expect(r.json.results.map((b: any) => b.id)).toContain(ids.batch);
    for (const type of ['HELD', 'FIG_COMPLETION', 'PARTS_WE_NEED']) ok(await h.callPublic('admin', 'GET', `/scanner/find/?type=${type}`), 'GET', '/scanner/find/');
  });
  test('export, get, download', async () => {
    const r = ok(await h.callPublic('admin', 'POST', `/scanner/batch/${ids.batch}/export/`, { body: { format: 'csv' } }), 'POST', '/scanner/batch/{batch_id}/export/');
    expect(r.status).toBe(201);
    ok(await h.callPublic('admin', 'GET', `/scanner/export/${r.json.id}/`), 'GET', '/scanner/export/{export_id}/');
    expect(r.json.downloadUrl).toBe(`/api/v1/scanner/export/${r.json.id}/file/`); // the public path, never the internal one
    expect((await h.callPublic('admin', 'GET', `/scanner/export/${r.json.id}/`)).json.downloadUrl).toBe(r.json.downloadUrl);
    const f = ok(await h.callPublic('admin', 'GET', `/scanner/export/${r.json.id}/file/`), 'GET', '/scanner/export/{export_id}/file/');
    expect(f.headers.get('content-disposition')).toContain(r.json.fileName);
  });
  test('mark processed; badges; store; openapi.json', async () => {
    const r = ok(await h.callPublic('admin', 'POST', `/scanner/batch/${ids.batch}/processed/`), 'POST', '/scanner/batch/{batch_id}/processed/');
    expect(r.json.status).toBe('PROCESSED');
    const b = ok(await h.callPublic('sorterA', 'GET', '/scanner/badge/'), 'GET', '/scanner/badge/');
    expect(b.headers.get('etag')).toBeTruthy();
    const s = ok(await h.callPublic('sorterA', 'GET', '/scanner/store/'), 'GET', '/scanner/store/');
    expect(s.json.timeZone).toBe('America/Chicago');
    // F2: the served document is contract/openapi.json exactly (not the internal layer, not reshaped), and the
    // response schema it is checked against is a real one (openapi 3.1.x, info, paths, components), not `{}`.
    const op = PUBLIC_SPEC.paths['/scanner/openapi.json'].get;
    expect(Object.keys(op.responses['200'].content['application/json'].schema.properties ?? {})).toEqual(expect.arrayContaining(['openapi', 'info', 'paths', 'components']));
    const sp = ok(await h.callPublic('sorterA', 'GET', '/scanner/openapi.json'), 'GET', '/scanner/openapi.json');
    expect(sp.json).toEqual(PUBLIC_SPEC);
    expect(sp.json.info.version).toBe('0.2.0-draft1');
    expect(Object.keys(sp.json.paths)).toContain('/scanner/batch/{batch_id}/card/'); // path templates keep snake_case params
  });
});

test('every public operation was exercised with a success status', () => {
  const missing: string[] = [];
  for (const item of Object.values<any>(PUBLIC_SPEC.paths)) for (const op of Object.values<any>(item)) {
    const okStatus = Object.keys(op.responses).find((s) => s.startsWith('2'));
    if (!publicCovered.has(`${op.operationId} ${okStatus}`)) missing.push(`${op.operationId} ${okStatus}`);
  }
  expect(missing).toEqual([]);
});
