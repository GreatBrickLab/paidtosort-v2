// Every route, end to end, with every answer checked against contract/openapi.json. The last test asserts that every
// operation in the contract was exercised with its success status in this file.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { SPEC, type H, addCard, batchWithDrawer, cardForm, conforms, covered, crop, setup } from './helpers/harness';

let h: H;
beforeAll(async () => { h = await setup({ now: () => new Date('2026-11-24T17:31:00Z') }); });
afterAll(async () => { await h.close(); });

const ids: Record<string, string> = {};

describe('sorter flow', () => {
  test('me', async () => {
    const r = conforms(await h.call('sorterA', 'GET', '/scanner/me'), 'GET', '/scanner/me');
    expect(r.json).toMatchObject({ object: 'me', user: { id: 'usr_sam_test', role: 'sorter' }, key: { mode: 'test' } });
  });
  test('create batch: server-made name, bat_ id, no money for a sorter', async () => {
    const r = conforms(await h.call('sorterA', 'POST', '/scanner/batches', { body: { condition: 'U', note: 'Smith lot' } }), 'POST', '/scanner/batches');
    expect(r.status).toBe(201);
    expect(r.json.id).toMatch(/^bat_/);
    expect(r.json.name).toBe('Sam 11-24-26');
    expect(r.json).toMatchObject({ status: 'open', condition: 'U', note: 'Smith lot' });
    expect(r.json).not.toHaveProperty('estimated_value_cents'); expect(r.json).not.toHaveProperty('currency');
    ids.batch = r.json.id;
  });
  test('second open batch is refused with the open batch id', async () => {
    const r = conforms(await h.call('sorterA', 'POST', '/scanner/batches', { body: { condition: 'N' } }), 'POST', '/scanner/batches');
    expect(r.status).toBe(409);
    expect(r.headers.get('content-type')).toMatch(/application\/problem\+json/);
    expect(r.json).toMatchObject({ code: 'open_batch_exists', batch_id: ids.batch, status: 409 });
    expect(r.json.request_id).toBe(r.headers.get('x-request-id'));
  });
  test('rename + note', async () => {
    const r = conforms(await h.call('sorterA', 'PATCH', `/scanner/batches/${ids.batch}`, { body: { name: 'Sam 11-24-26 shelf 3' } }), 'PATCH', '/scanner/batches/{batch_id}');
    expect(r.json.name).toBe('Sam 11-24-26 shelf 3');
  });
  test('open drawer (any case → UPPER), reopen same drawer is 200', async () => {
    const a = conforms(await h.call('sorterA', 'POST', `/scanner/batches/${ids.batch}/drawers`, { body: { code: ' test-a1 ' } }), 'POST', '/scanner/batches/{batch_id}/drawers');
    expect(a.status).toBe(201); expect(a.json).toMatchObject({ code: 'TEST-A1', is_current: true });
    const b = conforms(await h.call('sorterA', 'POST', `/scanner/batches/${ids.batch}/drawers`, { body: { code: 'test-b2' } }), 'POST', '/scanner/batches/{batch_id}/drawers');
    expect(b.status).toBe(201);
    const c = conforms(await h.call('sorterA', 'POST', `/scanner/batches/${ids.batch}/drawers`, { body: { code: 'TEST-A1' } }), 'POST', '/scanner/batches/{batch_id}/drawers');
    expect(c.status).toBe(200); expect(c.json.is_current).toBe(true);
  });
  test('list drawers', async () => {
    const r = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${ids.batch}/drawers`), 'GET', '/scanner/batches/{batch_id}/drawers');
    expect(r.json.data.map((d: any) => d.code)).toEqual(['TEST-A1', 'TEST-B2']);
  });
  test('record photo (counts only)', async () => {
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/batches/${ids.batch}/photos`, { body: { boxes: 5 } }), 'POST', '/scanner/batches/{batch_id}/photos');
    expect(r.json).toMatchObject({ number: 1, drawer_code: 'TEST-A1', boxes: 5 }); ids.photo = r.json.id;
  });
  test('create card from a crop: named on the server, Photo 1 · box 4', async () => {
    const r = conforms(await addCard(h, ids.batch, '', { photo_id: ids.photo, box: 4 }), 'POST', '/scanner/batches/{batch_id}/cards');
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ state: 'pending', photo_number: 1, box: 4, drawer_code: 'TEST-A1', chosen: { part_no: '3023' }, color_id: 11, allowed_decisions: ['approved', 'dropped', 'set_aside', 'unknown'] });
    expect(r.json.colors.length).toBeLessThanOrEqual(3);
    expect(r.json).not.toHaveProperty('value_cents'); // per-part values are opt-in
    ids.card = r.json.id;
  });
  test('get card: values opt-in, and never for a sorter', async () => {
    const a = conforms(await h.call('sorterA', 'GET', `/scanner/cards/${ids.card}`), 'GET', '/scanner/cards/{card_id}');
    expect(a.json).not.toHaveProperty('value_cents');
    const b = conforms(await h.call('sorterA', 'GET', `/scanner/cards/${ids.card}?include[]=values`), 'GET', '/scanner/cards/{card_id}');
    expect(b.json).not.toHaveProperty('value_cents');
    const t = conforms(await h.call('team', 'GET', `/scanner/cards/${ids.card}?include[]=values`), 'GET', '/scanner/cards/{card_id}');
    expect(t.json).toMatchObject({ value_cents: 4, currency: 'USD' });
  });
  test('update card: qty, color from the valid list, note', async () => {
    const r = conforms(await h.call('sorterA', 'PATCH', `/scanner/cards/${ids.card}`, { body: { qty: 3, color_id: 86, note: 'scuffed' } }), 'PATCH', '/scanner/cards/{card_id}');
    expect(r.json).toMatchObject({ qty: 3, color_id: 86, note: 'scuffed' });
    expect(r.json.badges).not.toContain('check_color');
    const bad = conforms(await h.call('sorterA', 'PATCH', `/scanner/cards/${ids.card}`, { body: { color_id: 5 } }), 'PATCH', '/scanner/cards/{card_id}');
    expect(bad.status).toBe(400); expect(bad.json.code).toBe('invalid_request');
  });
  test('approve', async () => {
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${ids.card}/decision`, { body: { state: 'approved' } }), 'POST', '/scanner/cards/{card_id}/decision');
    expect(r.json.state).toBe('approved');
  });
  test('drop + undo (reopen)', async () => {
    const c = await addCard(h, ids.batch, 'part=3001,score=0.9');
    await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/decision`, { body: { state: 'dropped' } });
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/reopen`), 'POST', '/scanner/cards/{card_id}/reopen');
    expect(r.json.state).toBe('pending');
    await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/decision`, { body: { state: 'approved' } });
  });
  test('recognizer error → real error, card saved, retry works', async () => {
    const r = conforms(await addCard(h, ids.batch, 'error'), 'POST', '/scanner/batches/{batch_id}/cards');
    expect(r.status).toBe(502); expect(r.json.code).toBe('id_service_error');
    const retry = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${r.json.card_id}/identify`, { form: crop('part=3005,score=0.97') }), 'POST', '/scanner/cards/{card_id}/identify');
    expect(retry.status).toBe(200); expect(retry.json.state).toBe('pending');
    ids.wanted = retry.json.id; // 3005 in Yellow is a Parts We Need part in the fixture
  });
  test('Parts We Need find: only Set aside', async () => {
    const plain = conforms(await h.call('sorterA', 'GET', `/scanner/cards/${ids.wanted}`), 'GET', '/scanner/cards/{card_id}');
    expect(plain.json.badges).not.toContain('wanted'); // White 1x1 is not wanted
    const c = await h.call('sorterA', 'PATCH', `/scanner/cards/${ids.wanted}`, { body: { color_id: 3 } }); // Yellow is
    expect(c.json.badges).toEqual(['wanted']); expect(c.json.allowed_decisions).toEqual(['set_aside']); // which list wants it is team and admin only
    expect((await h.call('team', 'GET', `/scanner/cards/${ids.wanted}`)).json.badges).toEqual(['parts_we_need']);
    const no = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${ids.wanted}/decision`, { body: { state: 'approved' } }), 'POST', '/scanner/cards/{card_id}/decision');
    expect(no.status).toBe(409); expect(no.json.code).toBe('decision_not_allowed');
    const ok = await h.call('sorterA', 'POST', `/scanner/cards/${ids.wanted}/decision`, { body: { state: 'set_aside' } });
    expect(ok.json.state).toBe('set_aside');
  });
  test('minifig: part out → pieces right under the fig', async () => {
    const fig = await addCard(h, ids.batch, 'fig');
    expect(fig.json).toMatchObject({ item_type: 'M', fig_piece_count: 3, minifig: { fig_value_cents: 450 } });
    expect((await h.call('admin', 'GET', `/scanner/cards/${fig.json.id}`)).json.minifig).toMatchObject({ fig_value_cents: 450, part_out_value_cents: 830, currency: 'USD', suggestion: 'part_out', suggestion_reason: 'higher' });
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${fig.json.id}/part-out`, { body: {} }), 'POST', '/scanner/cards/{card_id}/part-out');
    expect(r.status).toBe(201); expect(r.json.fig.state).toBe('parted_out'); expect(r.json.pieces).toHaveLength(3);
    for (const p of r.json.pieces) {
      expect(p.parent_card_id).toBe(fig.json.id);
      const state = (p.allowed_decisions as string[]).includes('approved') ? 'approved' : 'set_aside';
      expect((await h.call('sorterA', 'POST', `/scanner/cards/${p.id}/decision`, { body: { state } })).status).toBe(200);
    }
    const list = await h.call('sorterA', 'GET', `/scanner/batches/${ids.batch}/cards`);
    const order = list.json.data.map((c: any) => c.id);
    expect(order.indexOf(r.json.pieces[0].id)).toBe(order.indexOf(fig.json.id) + 1);
  });
  test('minifig: undo part out → the fig is undecided again and its pieces are gone', async () => {
    const fig = await addCard(h, ids.batch, 'fig');
    const out = await h.call('sorterA', 'POST', `/scanner/cards/${fig.json.id}/part-out`, { body: {} });
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${fig.json.id}/undo-part-out`), 'POST', '/scanner/cards/{card_id}/undo-part-out');
    expect(r.status).toBe(200); expect(r.json.fig.state).toBe('pending');
    expect([...r.json.removed_card_ids].sort()).toEqual(out.json.pieces.map((p: any) => p.id).sort());
    await h.call('sorterA', 'POST', `/scanner/cards/${fig.json.id}/decision`, { body: { state: 'dropped' } });
  });
  test('minifig: hold (missing piece) → held, admin list', async () => {
    const fig = await addCard(h, ids.batch, 'fig');
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${fig.json.id}/hold`, { body: { reason: 'missing_piece' } }), 'POST', '/scanner/cards/{card_id}/hold');
    expect(r.json).toMatchObject({ state: 'set_aside', held: true, hold_reason: 'missing_piece' });
  });
  test('minifig: hold naming the missing piece, then use a found piece for that fig', async () => {
    const fig = await addCard(h, ids.batch, 'fig');
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${fig.json.id}/hold`, { body: { reason: 'missing_piece', missing: [{ part_no: '973', color_id: 1, qty: 1 }] } }), 'POST', '/scanner/cards/{card_id}/hold');
    expect(r.json.missing_pieces).toEqual([{ part_no: '973', name: 'Torso', display_name: 'Torso', color_id: 1, color_name: expect.any(String), color_display_name: expect.any(String), qty: 1 }]);
    const piece = await addCard(h, ids.batch, 'part=973,score=0.97');
    const c = conforms(await h.call('sorterA', 'PATCH', `/scanner/cards/${piece.json.id}`, { body: { color_id: 1 } }), 'PATCH', '/scanner/cards/{card_id}');
    expect(c.json.badges).toEqual(['held_fig']); expect(c.json.fig_match).toMatchObject({ fig_card_id: fig.json.id, fig_batch_id: ids.batch });
    const u = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${piece.json.id}/use-for-fig`, { body: { fig_card_id: fig.json.id, fig_batch_id: ids.batch } }), 'POST', '/scanner/cards/{card_id}/use-for-fig');
    expect(u.status).toBe(200); expect(u.json).toMatchObject({ state: 'set_aside', fig_match: null, completes: { fig_card_id: fig.json.id } });
  });
  test('name a no-match box as a minifig', async () => {
    const c = await addCard(h, ids.batch, 'parts-lowfig');
    expect(c.json.state).toBe('no_match');
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/as-fig`, { form: crop('fig') }), 'POST', '/scanner/cards/{card_id}/as-fig');
    expect(r.status).toBe(200); expect(r.json).toMatchObject({ item_type: 'M', chosen: { part_no: 'cty0001' } });
    await h.call('sorterA', 'POST', `/scanner/cards/${r.json.id}/decision`, { body: { state: 'approved' } });
  });
  test('unknown → need help', async () => {
    const c = await addCard(h, ids.batch, 'none');
    expect(c.json.state).toBe('no_match'); expect(c.json.allowed_decisions).toEqual(['dropped', 'unknown']);
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/need-help`, { body: { text: "Can't find this one" } }), 'POST', '/scanner/cards/{card_id}/need-help');
    expect(r.json).toMatchObject({ state: 'unknown', help_text: "Can't find this one" });
  });
  test('list cards with filters (drawer any case) and paging', async () => {
    const r = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${ids.batch}/cards?drawer=test-a1&limit=2`), 'GET', '/scanner/batches/{batch_id}/cards');
    expect(r.json.data).toHaveLength(2); expect(r.json.has_more).toBe(true);
    const r2 = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${ids.batch}/cards?drawer=TEST-A1&limit=2&cursor=${r.json.next_cursor}`), 'GET', '/scanner/batches/{batch_id}/cards');
    expect(r2.json.data[0].id).not.toBe(r.json.data[0].id);
  });
  test('get batch with expand', async () => {
    const r = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${ids.batch}?expand[]=drawers&expand[]=cards`), 'GET', '/scanner/batches/{batch_id}');
    expect(r.json.drawers).toHaveLength(2); expect(r.json.cards.length).toBeGreaterThan(5);
    expect(r.json.counts.undecided).toBe(0);
    expect(r.json).not.toHaveProperty('estimated_value_cents');
    expect(conforms(await h.call('admin', 'GET', `/scanner/batches/${ids.batch}`), 'GET', '/scanner/batches/{batch_id}').json.estimated_value_cents).toBeGreaterThan(0);
  });
  test('events: list and offline outbox append', async () => {
    const card = await addCard(h, ids.batch, 'part=3001,score=0.9');
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/batches/${ids.batch}/events`, { body: { events: [
      { client_event_id: 'dev1-0001-aaaa', type: 'card.edited', device_id: 'dev_ph1', payload: { card_id: card.json.id, field: 'qty', to: 2 } },
      { client_event_id: 'dev1-0002-aaaa', type: 'card.decided', payload: { card_id: card.json.id, state: 'approved' } },
      { client_event_id: 'dev1-0003-aaaa', type: 'batch.finished', payload: {} },
    ] } }), 'POST', '/scanner/batches/{batch_id}/events');
    expect(r.json.acks.map((a: any) => a.replayed)).toEqual([false, false]);
    expect(r.json.rejected).toEqual([{ client_event_id: 'dev1-0003-aaaa', reason: 'route_only' }]);
    const l = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${ids.batch}/events?after_seq=${r.json.last_seq - 2}`), 'GET', '/scanner/batches/{batch_id}/events');
    expect(l.json.data.map((e: any) => e.type)).toEqual(['card.edited', 'card.decided']);
    expect(l.json.data[0]).not.toHaveProperty('payload.request_hash');
    expect(l.json.data[0].key_id).toMatch(/^key_/); // audit: which key did it
  });
  test('list batches (mine)', async () => {
    const r = conforms(await h.call('sorterA', 'GET', '/scanner/batches'), 'GET', '/scanner/batches');
    expect(r.json.data.map((b: any) => b.id)).toEqual([ids.batch]);
  });
  test('finish → summary', async () => {
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/batches/${ids.batch}/finish`), 'POST', '/scanner/batches/{batch_id}/finish');
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ object: 'finish_summary', held_figs: 2, batch: { status: 'finished' } }); expect(r.json).not.toHaveProperty('estimated_value_cents');
  });
  test('reopen own finished batch, then finish again', async () => {
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/batches/${ids.batch}/reopen`), 'POST', '/scanner/batches/{batch_id}/reopen');
    expect(r.json.status).toBe('open');
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${ids.batch}/finish`)).status).toBe(200);
  });
});

describe('admin flow', () => {
  test('all batches + finds lists', async () => {
    const r = conforms(await h.call('admin', 'GET', '/scanner/batches?owner=all&status=finished'), 'GET', '/scanner/batches');
    expect(r.json.data.map((b: any) => b.id)).toContain(ids.batch);
    const held = conforms(await h.call('admin', 'GET', '/scanner/finds?type=held'), 'GET', '/scanner/finds');
    expect(held.json.data).toHaveLength(2);
    const done = conforms(await h.call('admin', 'GET', '/scanner/finds?type=fig_completion'), 'GET', '/scanner/finds');
    expect(done.json.data).toEqual([expect.objectContaining({ type: 'fig_completion', part_no: '973', color_id: 1, fig_batch_id: ids.batch, fig_name: 'Town Figure (test)' })]);
    const pwn = conforms(await h.call('admin', 'GET', '/scanner/finds?type=parts_we_need'), 'GET', '/scanner/finds');
    expect(pwn.json.data).toEqual(expect.arrayContaining([expect.objectContaining({ part_no: '3005', color_id: 3, drawer_code: 'TEST-A1', reason: 'parts_we_need', order_ref: null })]));
  });
  test('export → get → download (bsx, csv, json)', async () => {
    for (const format of ['bsx', 'csv', 'json'] as const) {
      const r = conforms(await h.call('admin', 'POST', `/scanner/batches/${ids.batch}/exports`, { body: { format } }), 'POST', '/scanner/batches/{batch_id}/exports');
      expect(r.status).toBe(201); expect(r.json.file_name).toMatch(new RegExp(`^scan-sam-11-24-26-shelf-3-20261124-1131\\.${format}$`));
      const g = conforms(await h.call('admin', 'GET', `/scanner/exports/${r.json.id}`), 'GET', '/scanner/exports/{export_id}');
      expect(g.json.id).toBe(r.json.id);
      const f = conforms(await h.call('admin', 'GET', `/scanner/exports/${r.json.id}/file`), 'GET', '/scanner/exports/{export_id}/file');
      expect(f.headers.get('content-disposition')).toContain(r.json.file_name);
      ids[`exp_${format}`] = r.json.id;
    }
  });
  test('a second export the same minute never overwrites the file name', async () => {
    const r = await h.call('admin', 'POST', `/scanner/batches/${ids.batch}/exports`, { body: { format: 'bsx' } });
    expect(r.json.file_name).toMatch(/-1131-2\.bsx$/);
  });
  test('mark processed', async () => {
    const r = conforms(await h.call('admin', 'POST', `/scanner/batches/${ids.batch}/processed`), 'POST', '/scanner/batches/{batch_id}/processed');
    expect(r.json.status).toBe('processed'); expect(r.json.processed_at).toBeTruthy();
  });
  test('badge catalog (card-data v2 step 3)', async () => {
    const r = conforms(await h.call('sorterA', 'GET', '/scanner/badges'), 'GET', '/scanner/badges');
    expect(r.json.object).toBe('list'); expect(r.headers.get('etag')).toBeTruthy();
  });
  test('store settings (card-data v2 step 4)', async () => {
    const r = conforms(await h.call('sorterA', 'GET', '/scanner/store'), 'GET', '/scanner/store');
    expect(r.json.time_zone).toBe('America/Chicago');
  });
  test('openapi.json is served from the generated contract', async () => {
    const r = conforms(await h.call('sorterA', 'GET', '/scanner/openapi.json'), 'GET', '/scanner/openapi.json');
    expect(r.json.info.version).toBe(SPEC.info.version);
  });
});

test('every operation in the contract was exercised with a success status', () => {
  const missing: string[] = [];
  for (const [, item] of Object.entries<any>(SPEC.paths)) for (const [, op] of Object.entries<any>(item)) {
    const ok = Object.keys(op.responses).filter((s) => s.startsWith('2'));
    if (!ok.some((s) => covered.has(`${op.operationId} ${s}`))) missing.push(op.operationId);
  }
  expect(missing).toEqual([]);
});
