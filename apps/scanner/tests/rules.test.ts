// Guarded behaviors (see LOCKED.md). Each test names the rule it locks.
import { ID_LIMITS } from '../src/scanner/limits';
import { SESSION_COOKIE } from '../src/platform/security';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type H, addCard, batchWithDrawer, cardForm, conforms, crop, setup } from './helpers/harness';
import { FIG_VALUE_ROLES, figSuggestion, seesFigValues } from '../src/scanner/fig-value';
import { cardView } from '../src/scanner/views';
import { reduce, wantedKind, type Card } from '../src/scanner/reducer';
import { FixtureCatalog, NotConfiguredCatalog, type Catalog } from '../src/scanner/adapters/catalog';
import { Store } from '../src/scanner/store';

let h: H;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });
const T = '/scanner/batches/{batch_id}/cards';

describe('Finish', () => {
  test('LOCK finish-refused-while-undecided: 409 cards_undecided with count + first_card_id, nothing auto-dropped', async () => {
    const { batch } = await batchWithDrawer(h);
    const a = await addCard(h, batch.id); const b = await addCard(h, batch.id, 'low');
    await h.call('sorterA', 'POST', `/scanner/cards/${a.json.id}/decision`, { body: { state: 'approved' } });
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/finish`), 'POST', '/scanner/batches/{batch_id}/finish');
    expect(r.status).toBe(409);
    expect(r.json).toMatchObject({ code: 'cards_undecided', count: 1, first_card_id: b.json.id });
    const after = await h.call('sorterA', 'GET', `/scanner/cards/${b.json.id}`);
    expect(after.json.state).toBe('check_by_hand');
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}`)).json.status).toBe('open');
  });
  test('LOCK finish-no-cards: empty batch → 409 no_cards', async () => {
    const { batch } = await batchWithDrawer(h);
    const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/finish`);
    expect(r.status).toBe(409); expect(r.json.code).toBe('no_cards');
  });
  test('LOCK finished-batch-is-read-only: card writes → 409 batch_finished; rename allowed until processed', async () => {
    const { batch } = await batchWithDrawer(h);
    const a = await addCard(h, batch.id);
    await h.call('sorterA', 'POST', `/scanner/cards/${a.json.id}/decision`, { body: { state: 'approved' } });
    await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/finish`);
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${a.json.id}/reopen`)).json.code).toBe('batch_finished');
    expect((await addCard(h, batch.id)).json.code).toBe('batch_finished');
    expect((await h.call('sorterA', 'PATCH', `/scanner/batches/${batch.id}`, { body: { name: 'renamed' } })).status).toBe(200);
    await h.call('admin', 'POST', `/scanner/batches/${batch.id}/processed`);
    expect((await h.call('sorterA', 'PATCH', `/scanner/batches/${batch.id}`, { body: { name: 'again' } })).json.code).toBe('batch_processed');
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/reopen`)).json.code).toBe('batch_processed');
  });
  test('LOCK reopen-needs-no-other-open-batch', async () => {
    const { batch } = await batchWithDrawer(h);
    const a = await addCard(h, batch.id);
    await h.call('sorterA', 'POST', `/scanner/cards/${a.json.id}/decision`, { body: { state: 'dropped' } });
    await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/finish`);
    const b2 = await h.call('sorterA', 'POST', '/scanner/batches', { body: { condition: 'U' } });
    expect(b2.json.name).toMatch(/ B$/); // second batch the same day gets " B"
    const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/reopen`);
    expect(r.status).toBe(409); expect(r.json).toMatchObject({ code: 'open_batch_exists', batch_id: b2.json.id });
  });
});

describe('Idempotency (stored in D1 with the event rows)', () => {
  test('LOCK idempotent-retry: same key + same body → same result, one write, Idempotent-Replayed', async () => {
    const { batch } = await batchWithDrawer(h);
    const calls0 = h.recognizer.calls;
    const fd = () => cardForm({}, 'part=3001,score=0.9');
    const a = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: fd(), key: 'retry-key-0001' });
    const b = conforms(await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: fd(), key: 'retry-key-0001' }), 'POST', T);
    expect(b.status).toBe(201); expect(b.json.id).toBe(a.json.id); expect(b.headers.get('idempotent-replayed')).toBe('true');
    expect(h.recognizer.calls - calls0).toBe(1); // the namer is not called again on a retry
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards`)).json.data).toHaveLength(1);
  });
  test('LOCK idempotency-mismatch: same key + different body → 422', async () => {
    const { batch } = await batchWithDrawer(h);
    await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/drawers`, { body: { code: 'test-x1' }, key: 'mismatch-0001' });
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/drawers`, { body: { code: 'test-x2' }, key: 'mismatch-0001' }), 'POST', '/scanner/batches/{batch_id}/drawers');
    expect(r.status).toBe(422); expect(r.json.code).toBe('idempotency_mismatch');
  });
  test('LOCK idempotent-create-batch: retrying the create returns the same batch, not 409', async () => {
    const a = await h.call('sorterA', 'POST', '/scanner/batches', { body: { condition: 'U' }, key: 'create-0001' });
    const b = await h.call('sorterA', 'POST', '/scanner/batches', { body: { condition: 'U' }, key: 'create-0001' });
    expect(b.status).toBe(201); expect(b.json.id).toBe(a.json.id); expect(b.headers.get('idempotent-replayed')).toBe('true');
  });
  test('LOCK idempotency-key-required on every write: 400 idempotency_key_missing', async () => {
    const r = conforms(await h.call('sorterA', 'POST', '/scanner/batches', { body: { condition: 'U' }, key: null }), 'POST', '/scanner/batches');
    expect(r.status).toBe(400); expect(r.json.code).toBe('idempotency_key_missing');
  });
  test('LOCK outbox-replay: a resent event is acked with its first seq, never written twice', async () => {
    const { batch } = await batchWithDrawer(h);
    const c = await addCard(h, batch.id);
    const body = { events: [{ client_event_id: 'outbox-0001-aa', type: 'card.decided', payload: { card_id: c.json.id, state: 'dropped' } }] };
    const a = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/events`, { body });
    const b = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/events`, { body });
    expect(b.json.acks[0]).toEqual({ client_event_id: 'outbox-0001-aa', seq: a.json.acks[0].seq, replayed: true });
    expect(b.json.last_seq).toBe(a.json.last_seq);
  });
  test('LOCK outbox-validates-like-the-routes: a not-allowed decision is rejected', async () => {
    const { batch } = await batchWithDrawer(h);
    const c = await addCard(h, batch.id, 'none');
    const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/events`, { body: { events: [{ client_event_id: 'outbox-0002-aa', type: 'card.decided', payload: { card_id: c.json.id, state: 'approved' } }] } });
    expect(r.json.rejected[0].reason).toBe('decision_not_allowed');
  });
});

describe('Drawers', () => {
  test('LOCK drawers-case-insensitive-shown-upper: test-a1, TEST-A1 and " Test-A1 " are one drawer', async () => {
    const { batch } = await batchWithDrawer(h); // opened as "test-a1"
    for (const code of ['TEST-A1', ' Test-A1 ']) {
      const r = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/drawers`, { body: { code } });
      expect(r.status).toBe(200); expect(r.json.code).toBe('TEST-A1');
    }
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/drawers`)).json.data).toHaveLength(1);
    await addCard(h, batch.id);
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards?drawer=test-A1`)).json.data).toHaveLength(1);
    // Drawer-code widening: '***' is a valid code now; a code over 128 characters is still refused.
    const bad = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/drawers`, { body: { code: 'x'.repeat(129) } });
    expect(bad.status).toBe(400); expect(bad.json.code).toBe('invalid_request');
  });
  test('LOCK label-first: no photos or cards before a drawer is open (409 no_drawer_open)', async () => {
    const b = await h.call('sorterA', 'POST', '/scanner/batches', { body: { condition: 'U' } });
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${b.json.id}/photos`, { body: { boxes: 1 } })).json.code).toBe('no_drawer_open');
    const c = await addCard(h, b.json.id);
    expect(c.json.code).toBe('no_drawer_open'); expect(h.recognizer.calls).toBe(0);
  });
});

describe('Naming (server side, stub recognizer)', () => {
  test('LOCK check-by-hand-below-0.70: no pre-pick, Approve blocked until a pick', async () => {
    const { batch } = await batchWithDrawer(h);
    const r = await addCard(h, batch.id, 'low');
    expect(r.json).toMatchObject({ state: 'check_by_hand', chosen: null, allowed_decisions: ['dropped', 'unknown'] });
    const close = await addCard(h, batch.id, 'close');
    expect(close.json.state).toBe('check_by_hand'); // top two within 0.05
    const picked = await h.call('sorterA', 'PATCH', `/scanner/cards/${r.json.id}`, { body: { pick: 1 } });
    expect(picked.json).toMatchObject({ state: 'pending', chosen: { part_no: '3005' } });
  });
  test('LOCK id-service-429-is-a-real-error: 429 + Retry-After + card_id; card saved as error', async () => {
    const { batch } = await batchWithDrawer(h);
    const r = conforms(await addCard(h, batch.id, 'busy=42'), 'POST', T);
    expect(r.status).toBe(429); expect(r.headers.get('retry-after')).toBe('42');
    expect(r.json).toMatchObject({ code: 'id_service_busy', retry_after_s: 42 });
    const card = await h.call('sorterA', 'GET', `/scanner/cards/${r.json.card_id}`);
    expect(card.json).toMatchObject({ state: 'error', identify: { status: 'error', error_code: 'id_service_busy' }, allowed_decisions: ['dropped', 'unknown'] });
  });
  test('LOCK id-service-502-504-are-real-errors, never "no match"', async () => {
    const { batch } = await batchWithDrawer(h);
    const a = conforms(await addCard(h, batch.id, 'error'), 'POST', T);
    expect(a.status).toBe(502); expect(a.json.code).toBe('id_service_error');
    const b = conforms(await addCard(h, batch.id, 'timeout'), 'POST', T);
    expect(b.status).toBe(504); expect(b.json.code).toBe('id_service_timeout');
    const card = await h.call('sorterA', 'GET', `/scanner/cards/${b.json.card_id}`);
    expect(card.json.state).toBe('error'); expect(card.json.state).not.toBe('no_match');
    const again = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}, 'timeout'), key: 'k-same-0001' });
    const replay = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}, 'timeout'), key: 'k-same-0001' });
    expect(replay.status).toBe(again.status); expect(replay.json.card_id).toBe(again.json.card_id);
  });
  test('LOCK fig-search-once: no match or a top score under 0.30 tries the minifig search once; only a fig that clears L-10 is kept', async () => {
    const { batch } = await batchWithDrawer(h);
    const before = h.recognizer.calls;
    const hit = await addCard(h, batch.id, 'parts-none');
    expect(hit.status).toBe(201);
    expect(hit.json).toMatchObject({ item_type: 'M', state: 'pending', chosen: { part_no: 'cty0001' } });
    expect(hit.json.minifig).toMatchObject({ fig_value_cents: 450, suggestion: 'part_out' });
    expect(h.recognizer.kinds.slice(before)).toEqual(['part', 'fig']);
    const again = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}, 'parts-none'), key: 'fig-retry-0001' });
    const replay = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}, 'parts-none'), key: 'fig-retry-0001' });
    expect(replay.json.id).toBe(again.json.id);
    expect(h.recognizer.calls).toBe(before + 4); // the replay does not search again
    const weak = await addCard(h, batch.id, 'parts-weak');
    expect(weak.json).toMatchObject({ item_type: 'M', chosen: { part_no: 'cty0001' } });
    const low = await addCard(h, batch.id, 'parts-lowfig');
    expect(low.json).toMatchObject({ state: 'no_match', item_type: 'P' });
    const close = await addCard(h, batch.id, 'parts-closefig');
    expect(close.json.state).toBe('no_match');
    const stood = await addCard(h, batch.id, 'part=3001,score=0.4');
    expect(stood.json.state).toBe('check_by_hand');
    expect(h.recognizer.kinds.at(-1)).toBe('part'); // 0.40 is not under 0.30, so no fig search
    const err = await addCard(h, batch.id, 'parts-figerr');
    expect(err.status).toBe(502); expect(err.json.code).toBe('id_service_error');
    const saved = await h.call('sorterA', 'GET', `/scanner/cards/${err.json.card_id}`);
    expect(saved.json.state).toBe('error');
    const hand = await addCard(h, batch.id);
    const named = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${hand.json.id}/as-fig`, { form: crop('fig') }), 'POST', '/scanner/cards/{card_id}/as-fig');
    expect(named.status).toBe(200);
    expect(named.json).toMatchObject({ item_type: 'M', state: 'pending', chosen: { part_no: 'cty0001' }, minifig: { fig_value_cents: 450 } });
  });
  test('LOCK as-fig-empty-keeps-part: no minifig found leaves the part card as it was, uses the one slot, and a second tap is 409 with no second call', async () => {
    const { batch } = await batchWithDrawer(h);
    const AF = '/scanner/cards/{card_id}/as-fig';
    const slots = async () => (await h.db.prepare('SELECT count(*) n FROM scan_identify_calls').first<{ n: number }>())!.n;
    const card = (await addCard(h, batch.id, 'low')).json;
    expect(card).toMatchObject({ item_type: 'P', state: 'check_by_hand' });
    expect(card.identify.candidates.map((x: { part_no: string }) => x.part_no)).toEqual(['3001', '3005', '3023']);
    const get = async () => (await h.call('sorterA', 'GET', `/scanner/cards/${card.id}`)).json;
    expect(await get()).toEqual(card);
    const calls = h.recognizer.calls; const used = await slots(); const tap = `tap-${crypto.randomUUID()}`;
    const empty = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: crop('none'), key: tap }), 'POST', AF);
    expect(empty.status).toBe(200);
    expect(empty.json).toEqual(card); // the whole card row: candidates, state, kind, even updated_at
    expect(await get()).toEqual(card);
    expect(h.recognizer.calls - calls).toBe(1); expect(h.recognizer.kinds.at(-1)).toBe('fig'); expect(await slots() - used).toBe(1);
    const replay = await h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: crop('none'), key: tap });
    expect(replay.status).toBe(200); expect(h.recognizer.calls - calls).toBe(1);
    const again = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: crop('fig') }), 'POST', AF);
    expect(again.status).toBe(409); expect(again.json.code).toBe('decision_not_allowed');
    expect(h.recognizer.calls - calls).toBe(1); expect(await slots() - used).toBe(1);
    expect(await get()).toEqual(card);
  });
  test('LOCK as-fig-only-a-minifig-converts: a part-only answer or an error leaves the card alone; a fig match, even one to check by hand, converts', async () => {
    const { batch } = await batchWithDrawer(h);
    const AF = '/scanner/cards/{card_id}/as-fig';
    const card = (await addCard(h, batch.id, 'low')).json;
    const get = async () => (await h.call('sorterA', 'GET', `/scanner/cards/${card.id}`)).json;
    const parts = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: crop('close') }), 'POST', AF);
    expect(parts.status).toBe(200); expect(parts.json).toEqual(card);
    const other = (await addCard(h, batch.id, 'low')).json;
    const failed = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${other.id}/as-fig`, { form: crop('error') }), 'POST', AF);
    expect(failed.status).toBe(502); expect(failed.json.code).toBe('id_service_error');
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${other.id}`)).json).toEqual(other);
    const weakFig = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${other.id}/as-fig`, { form: crop('parts-lowfig') }), 'POST', AF);
    expect(weakFig.status).toBe(200);
    expect(weakFig.json).toMatchObject({ item_type: 'M', state: 'check_by_hand' });
    expect(weakFig.json.identify.candidates[0].part_no).toBe('cty0001');
    expect(await get()).toEqual(card);
  });
  test('LOCK fig-error-keeps-weak-part: a failed minifig search keeps the weak parts answer to check by hand', async () => {
    const { batch } = await batchWithDrawer(h);
    const before = h.recognizer.calls;
    const r = conforms(await addCard(h, batch.id, 'parts-weakfigerr'), 'POST', T);
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ item_type: 'P', state: 'check_by_hand', chosen: null });
    expect(r.json.identify.candidates[0]).toMatchObject({ part_no: '3001', score: 0.22 });
    expect(h.recognizer.kinds.slice(before)).toEqual(['part', 'fig']);
  });
  test('LOCK naming-form-only: a JSON body to a naming route is 415, never 500, and spends nothing', async () => {
    const { batch } = await batchWithDrawer(h);
    const card = (await addCard(h, batch.id, 'error')).json.card_id;
    const before = h.recognizer.calls;
    for (const [path, template] of [[`/scanner/batches/${batch.id}/cards`, T], [`/scanner/cards/${card}/identify`, '/scanner/cards/{card_id}/identify'], [`/scanner/cards/${card}/as-fig`, '/scanner/cards/{card_id}/as-fig']]) {
      const r = conforms(await h.call('sorterA', 'POST', path, { body: { crop: 'x', meta: '{}' } }), 'POST', template);
      expect(r.status, path).toBe(415); expect(r.json.code).toBe('unsupported_media_type');
    }
    expect(h.recognizer.calls).toBe(before);
  });
  test('LOCK retry-only-for-errors: 409 retry_not_needed on a named card', async () => {
    const { batch } = await batchWithDrawer(h);
    const c = await addCard(h, batch.id);
    const r = await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/identify`, { form: crop() });
    expect(r.status).toBe(409); expect(r.json.code).toBe('retry_not_needed');
  });
  test('LOCK own-hourly-cap: over the cap → 429 rate_limited, no card made, namer not called', async () => {
    await h.close(); h = await setup({ limit: 2 });
    const { batch } = await batchWithDrawer(h);
    await addCard(h, batch.id); await addCard(h, batch.id);
    const r = conforms(await addCard(h, batch.id), 'POST', T);
    expect(r.status).toBe(429); expect(r.json).toMatchObject({ code: 'rate_limited', limit: 'hourly' }); expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(h.recognizer.calls).toBe(2);
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards`)).json.data).toHaveLength(2);
  });
  test('LOCK per-caller-rate-limit-hook: a denying hook blocks naming before the namer is called', async () => {
    await h.close(); h = await setup({ rateLimit: { async check() { return { ok: false, retry_after_s: 7 }; } } });
    const { batch } = await batchWithDrawer(h);
    const r = await addCard(h, batch.id);
    expect(r.status).toBe(429); expect(r.headers.get('retry-after')).toBe('7'); expect(h.recognizer.calls).toBe(0);
  });
  describe('A&S ID-route rules (12:01 PM CT)', () => {
    const ID = (b: string) => `/scanner/batches/${b}/cards`;
    test('LOCK id-auth-required: no credentials → 401 problem+json, namer not called', async () => {
      const { batch } = await batchWithDrawer(h); const before = h.recognizer.calls;
      for (const path of [ID(batch.id), `/scanner/cards/crd_doesnotexist0000/identify`]) {
        const r = await h.call(null, 'POST', path, { form: cardForm({}) });
        expect(r.status).toBe(401); expect(r.headers.get('content-type')).toBe('application/problem+json');
      }
      expect(h.recognizer.calls).toBe(before);
    });
    test('LOCK id-one-credential: cookie AND API key together → 400 ambiguous_credentials, namer not called', async () => {
      const { batch } = await batchWithDrawer(h); const before = h.recognizer.calls;
      const r = conforms(await h.call('sorterA', 'POST', ID(batch.id), { form: cardForm({}), headers: { cookie: `${SESSION_COOKIE}=sess-test-value` } }), 'POST', T);
      expect(r.status).toBe(400); expect(r.json.code).toBe('ambiguous_credentials'); expect(h.recognizer.calls).toBe(before);
      const c = await addCard(h, batch.id);
      const r2 = await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/identify`, { form: crop(), headers: { cookie: `${SESSION_COOKIE}=sess-test-value` } });
      expect(r2.status).toBe(400); expect(r2.json.code).toBe('ambiguous_credentials');
    });
    test('LOCK id-per-minute-cap: over the per-minute cap → 429 rate_limited limit=minute + Retry-After ≤ 60', async () => {
      await h.close(); h = await setup({ perMinute: 3 });
      const { batch } = await batchWithDrawer(h);
      for (let i = 0; i < 3; i++) expect((await addCard(h, batch.id)).status).toBe(201);
      const r = conforms(await addCard(h, batch.id), 'POST', T);
      expect(r.status).toBe(429); expect(r.json).toMatchObject({ code: 'rate_limited', limit: 'minute' });
      const ra = Number(r.headers.get('retry-after')); expect(ra).toBeGreaterThan(0); expect(ra).toBeLessThanOrEqual(60);
      expect(h.recognizer.calls).toBe(3);
      // another caller is not affected
      const other = await batchWithDrawer(h, 'sorterB');
      expect((await addCard(h, other.batch.id, '', {}, 'sorterB')).status).toBe(201);
    });
    test('LOCK id-body-cap: request body over the ID cap → 413 body_too_large before parsing', async () => {
      const { batch } = await batchWithDrawer(h); const before = h.recognizer.calls;
      const r = conforms(await h.call('sorterA', 'POST', ID(batch.id), { form: cardForm({}), headers: { 'content-length': String(ID_LIMITS.maxIdBodyBytes + 1) } }), 'POST', T);
      expect(r.status).toBe(413); expect(r.json.code).toBe('body_too_large'); expect(h.recognizer.calls).toBe(before);
    });
    test('LOCK id-one-crop-per-request: two crops → 400 too_many_crops, nothing saved', async () => {
      const { batch } = await batchWithDrawer(h); const before = h.recognizer.calls;
      const fd = cardForm({}); fd.append('crop2', new File([new Uint8Array(10)], 'b.jpg', { type: 'image/jpeg' }));
      const r = conforms(await h.call('sorterA', 'POST', ID(batch.id), { form: fd }), 'POST', T);
      expect(r.status).toBe(400); expect(r.json).toMatchObject({ code: 'too_many_crops', limit: ID_LIMITS.maxCropsPerRequest });
      const fd2 = cardForm({}); fd2.append('crop', new File([new Uint8Array(10)], 'c.jpg', { type: 'image/jpeg' }));
      expect((await h.call('sorterA', 'POST', ID(batch.id), { form: fd2 })).json.code).toBe('too_many_crops');
      expect(h.recognizer.calls).toBe(before);
      expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards`)).json.data).toHaveLength(0);
    });
  });
  test('LOCK crop-max-300KB: bigger → 413 crop_too_large, namer not called', async () => {
    const { batch } = await batchWithDrawer(h);
    const r = conforms(await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}, '', 300 * 1024 + 1) }), 'POST', T);
    expect(r.status).toBe(413); expect(r.json.code).toBe('crop_too_large'); expect(h.recognizer.calls).toBe(0);
  });
  test('LOCK crop-jpeg-1024px: a crop must be a JPEG no bigger than 1024 px on its long side; namer not called otherwise', async () => {
    const { batch } = await batchWithDrawer(h);
    const url = `/scanner/batches/${batch.id}/cards`;
    const png = new FormData(); png.append('crop', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])], 'c.jpg', { type: 'image/jpeg' })); png.append('meta', '{}');
    const r1 = conforms(await h.call('sorterA', 'POST', url, { form: png }), 'POST', T);
    expect(r1.status).toBe(400); expect(r1.json.errors).toEqual([{ field: 'form.crop', message: 'A crop must be a JPEG image' }]);
    const full = new FormData(); full.append('crop', crop('', 0, [4032, 3024]).get('crop')!); full.append('meta', '{}');
    const r2 = conforms(await h.call('sorterA', 'POST', url, { form: full }), 'POST', T);
    expect(r2.status).toBe(413); expect(r2.json.code).toBe('crop_too_large'); expect(r2.json.detail).toContain('4032 x 3024');
    expect(h.recognizer.calls).toBe(0);
    const ok = new FormData(); ok.append('crop', crop('', 0, [1024, 700]).get('crop')!); ok.append('meta', '{}');
    expect((await h.call('sorterA', 'POST', url, { form: ok })).status).toBe(201);
  });
  test('LOCK photos-never-stored: no event or summary holds image bytes', async () => {
    const { batch } = await batchWithDrawer(h);
    await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/cards`, { form: cardForm({}, 'part=3001') });
    const rows = await h.db.prepare('SELECT payload_json FROM scan_events').all<{ payload_json: string }>();
    for (const r of rows.results) expect(r.payload_json).not.toMatch(/STUB:|jpegbytes|base64|data:image/);
    const tables = await h.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'scan%'").all<{ name: string }>();
    expect(tables.results.map((t) => t.name).sort()).toEqual(['scan_batches', 'scan_events', 'scan_identify_calls']); // no key, photo or file tables (the rate table holds user id, time, request id only)
  });
});

describe('Cards', () => {
  test('LOCK drop-then-undo restores the card', async () => {
    const { batch } = await batchWithDrawer(h);
    const c = await addCard(h, batch.id);
    await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/decision`, { body: { state: 'dropped' } });
    const u = await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/reopen`);
    expect(u.json.state).toBe('pending');
  });
  test('LOCK top-3-colors-valid-only: colors list ≤3 from the part’s colors; invalid color refused; corrections logged', async () => {
    const { batch } = await batchWithDrawer(h);
    const c = await addCard(h, batch.id, 'part=3001,score=0.9');
    expect(c.json.colors.map((x: any) => x.color_id)).toEqual([5, 11, 1]);
    expect((await h.call('sorterA', 'PATCH', `/scanner/cards/${c.json.id}`, { body: { color_id: 3 } })).status).toBe(400);
    await h.call('sorterA', 'PATCH', `/scanner/cards/${c.json.id}`, { body: { color_id: 7 } }); // "More colors"
    const ev = await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/events`);
    expect(ev.json.data.find((e: any) => e.type === 'card.edited').payload).toMatchObject({ field: 'color_id', to: 7 });
  });
  test('LOCK alternate-part-numbers-map-to-main', async () => {
    const { batch } = await batchWithDrawer(h);
    const c = await addCard(h, batch.id, 'none');
    const r = await h.call('sorterA', 'PATCH', `/scanner/cards/${c.json.id}`, { body: { part_no: '3794' } });
    expect(r.json).toMatchObject({ state: 'pending', chosen: { part_no: '15573' } });
    expect(r.json.badges).toContain('check_mold');
  });
  test('LOCK same-part-color-drawer-merges-into-one-lot', async () => {
    const { batch } = await batchWithDrawer(h);
    const a = await addCard(h, batch.id); const b = await addCard(h, batch.id);
    await h.call('sorterA', 'POST', `/scanner/cards/${a.json.id}/decision`, { body: { state: 'approved' } });
    const bb = await h.call('sorterA', 'GET', `/scanner/cards/${b.json.id}`);
    expect(bb.json.merges_into).toBe(a.json.id);
    await h.call('sorterA', 'POST', `/scanner/cards/${b.json.id}/decision`, { body: { state: 'approved' } });
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}`)).json.counts).toMatchObject({ lots: 1, parts: 2 });
  });
  test('LOCK values: batch and per-part values for team and admin only, never for sorters; per-part value only when asked', async () => {
    const { batch } = await batchWithDrawer(h);
    const c = await addCard(h, batch.id, 'part=15573');
    await h.call('sorterA', 'PATCH', `/scanner/cards/${c.json.id}`, { body: { qty: 2 } });
    await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/decision`, { body: { state: 'approved' } });
    for (const who of ['team', 'admin'] as const) {
      expect(conforms(await h.call(who, 'GET', `/scanner/batches/${batch.id}`), 'GET', '/scanner/batches/{batch_id}').json, who).toMatchObject({ estimated_value_cents: 240, currency: 'USD' });
      expect((await h.call(who, 'GET', '/scanner/batches?owner=all')).json.data.find((x: { id: string }) => x.id === batch.id), who).toMatchObject({ estimated_value_cents: 240 });
    }
    const mine = [conforms(await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}`), 'GET', '/scanner/batches/{batch_id}').json,
      (await h.call('sorterA', 'GET', '/scanner/batches')).json.data.find((x: { id: string }) => x.id === batch.id)];
    for (const b of mine) { expect(b).not.toHaveProperty('estimated_value_cents'); expect(b).not.toHaveProperty('currency'); }
    const fin = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/finish`);
    expect(fin.status).toBe(200);
    expect(JSON.stringify(fin.json)).not.toMatch(/estimated_value_cents|currency|"USD"/);
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards`)).json.data[0]).not.toHaveProperty('value_cents');
    const asked = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards?include[]=values`), 'GET', '/scanner/batches/{batch_id}/cards').json.data[0];
    expect(asked).not.toHaveProperty('value_cents'); expect(asked).not.toHaveProperty('currency');
    const exp = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}?expand[]=cards&include[]=values`), 'GET', '/scanner/batches/{batch_id}').json;
    expect(exp.cards).toHaveLength(1); expect(exp.cards[0]).not.toHaveProperty('value_cents'); expect(exp.cards[0]).not.toHaveProperty('currency');
    for (const who of ['team', 'admin'] as const) {
      expect(conforms(await h.call(who, 'GET', `/scanner/batches/${batch.id}?expand[]=cards&include[]=values`), 'GET', '/scanner/batches/{batch_id}').json.cards[0], who).toMatchObject({ value_cents: 120, currency: 'USD' });
      expect(conforms(await h.call(who, 'GET', `/scanner/cards/${c.json.id}?include[]=values`), 'GET', '/scanner/cards/{card_id}').json, who).toMatchObject({ value_cents: 120, currency: 'USD' });
      expect((await h.call(who, 'GET', `/scanner/cards/${c.json.id}`)).json, who).not.toHaveProperty('value_cents');
    }
    expect(c.json.badges).not.toContain('rare_1');
    const tiers = (j: { badges: string[] }) => j.badges.filter((b) => b.startsWith('rare_'));
    expect(tiers((await h.call('sorterA', 'GET', `/scanner/cards/${c.json.id}`)).json)).toEqual([]);
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards`)).json.data.flatMap(tiers)).toEqual([]);
    expect(exp.cards.flatMap(tiers)).toEqual([]);
    for (const who of ['team', 'admin'] as const) {
      expect(tiers(conforms(await h.call(who, 'GET', `/scanner/cards/${c.json.id}`), 'GET', '/scanner/cards/{card_id}').json), who).toEqual(['rare_1']);
    }
  });
  test('LOCK minifig values: fig value, part-out value and the keep or part-out suggestion for sorter, team and admin (Chris, Nov 29 9:16 PM); the batch and the piece cards carry no value for a sorter', async () => {
    const { batch } = await batchWithDrawer(h);
    const fig = conforms(await addCard(h, batch.id, 'fig'), 'POST', '/scanner/batches/{batch_id}/cards');
    const want = { fig_value_cents: 450, part_out_value_cents: 830, currency: 'USD', suggestion: 'part_out', suggestion_reason: 'higher' };
    expect(fig.json.item_type).toBe('M'); expect(fig.json.minifig).toMatchObject(want);
    for (const who of ['sorterA', 'team', 'admin'] as const) {
      expect(conforms(await h.call(who, 'GET', `/scanner/cards/${fig.json.id}`), 'GET', '/scanner/cards/{card_id}').json.minifig, who).toMatchObject(want);
    }
    const mine = conforms(await h.call('sorterA', 'GET', `/scanner/cards/${fig.json.id}?include[]=values`), 'GET', '/scanner/cards/{card_id}').json;
    expect(mine).not.toHaveProperty('value_cents'); expect(mine).not.toHaveProperty('currency');
    const expanded = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}?expand[]=cards&include[]=values`), 'GET', '/scanner/batches/{batch_id}').json;
    expect(expanded).not.toHaveProperty('estimated_value_cents'); expect(expanded).not.toHaveProperty('currency');
    expect(expanded.cards[0]).not.toHaveProperty('value_cents');
    const out = await h.call('sorterA', 'POST', `/scanner/cards/${fig.json.id}/part-out?include[]=values`, { body: {} });
    expect(out.json.fig.minifig).toMatchObject(want);
    expect(JSON.stringify(out.json.pieces)).not.toMatch(/value_cents|currency|"USD"|suggestion/);
  });
  test('LOCK finish-screen value: the finish summary and the finished batch carry the value for team and admin only; a sorter never gets it', async () => {
    const finished = async (who: 'sorterA' | 'team' | 'admin') => {
      const { batch } = await batchWithDrawer(h, who);
      const c = await addCard(h, batch.id, 'part=15573', {}, who);
      await h.call(who, 'POST', `/scanner/cards/${c.json.id}/decision`, { body: { state: 'approved' } });
      const fin = conforms(await h.call(who, 'POST', `/scanner/batches/${batch.id}/finish`), 'POST', '/scanner/batches/{batch_id}/finish');
      expect(fin.status, fin.text).toBe(200);
      return { id: batch.id, fin: fin.json };
    };
    const sam = await finished('sorterA');
    expect(sam.fin).toMatchObject({ object: 'finish_summary', parts: 1, lots: 1 });
    const after = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${sam.id}`), 'GET', '/scanner/batches/{batch_id}').json;
    expect(after.status).toBe('finished');
    for (const body of [sam.fin, after]) expect(JSON.stringify(body)).not.toMatch(/estimated_value_cents|value_cents|currency|"USD"/);
    for (const who of ['team', 'admin'] as const) {
      const mine = await finished(who);
      expect(mine.fin, who).toMatchObject({ estimated_value_cents: 120, currency: 'USD' });
      expect((await h.call(who, 'GET', `/scanner/batches/${sam.id}`)).json, who).toMatchObject({ status: 'finished', estimated_value_cents: 120, currency: 'USD' });
    }
  });
  test('LOCK hold-and-part-out-only-for-minifigs', async () => {
    const { batch } = await batchWithDrawer(h);
    const c = await addCard(h, batch.id);
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/hold`, { body: { reason: 'other' } })).json.code).toBe('not_a_minifig');
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/part-out`, { body: {} })).json.code).toBe('not_a_minifig');
  });
});

describe('Fig value and the piece list (L-54)', () => {
  const figCard = async (batchId: string, fig: string, who: 'sorterA' | 'team' | 'admin' = 'sorterA') => {
    const c = conforms(await addCard(h, batchId, `fig=${fig}`), 'POST', '/scanner/batches/{batch_id}/cards');
    return conforms(await h.call(who, 'GET', `/scanner/cards/${c.json.id}`), 'GET', '/scanner/cards/{card_id}').json;
  };
  test('LOCK fig-suggestion-rule: higher value wins; a close call goes to part out only when a piece would be a new lot; missing values give no suggestion', async () => {
    expect(figSuggestion({ fig: 12, partOut: 1.9, piecesKnown: 2, newLotPieces: 2 })).toEqual({ suggestion: 'keep', reason: 'higher' });
    expect(figSuggestion({ fig: 4.5, partOut: 8.3, piecesKnown: 3, newLotPieces: 0 })).toEqual({ suggestion: 'part_out', reason: 'higher' });
    expect(figSuggestion({ fig: 2.2, partOut: 2.4, piecesKnown: 2, newLotPieces: 1 })).toEqual({ suggestion: 'part_out', reason: 'close' });
    expect(figSuggestion({ fig: 2.2, partOut: 2.4, piecesKnown: 2, newLotPieces: 0 })).toEqual({ suggestion: 'keep', reason: 'close' });
    expect(figSuggestion({ fig: 1, partOut: 1.5, piecesKnown: 1, newLotPieces: 0 }).reason).toBe('close'); // 0.50 is the floor, inclusive
    expect(figSuggestion({ fig: 1, partOut: 1.51, piecesKnown: 1, newLotPieces: 0 })).toEqual({ suggestion: 'part_out', reason: 'higher' });
    expect(figSuggestion({ fig: 20, partOut: 22, piecesKnown: 1, newLotPieces: 0 }).reason).toBe('close'); // 10% of the larger
    expect(figSuggestion({ fig: 20, partOut: 22.3, piecesKnown: 1, newLotPieces: 0 }).reason).toBe('higher');
    for (const o of [{ fig: null, partOut: 2 }, { fig: 2, partOut: null }, { fig: null, partOut: null }]) expect(figSuggestion({ ...o, piecesKnown: 2, newLotPieces: 1 })).toEqual({ suggestion: null, reason: 'missing_values' });
    expect(figSuggestion({ fig: 5, partOut: 0, piecesKnown: 0, newLotPieces: 0 })).toEqual({ suggestion: null, reason: 'missing_values' });
    const { batch } = await batchWithDrawer(h);
    expect((await figCard(batch.id, 'cty0002')).minifig).toMatchObject({ fig_value_cents: 1200, part_out_value_cents: 190, suggestion: 'keep', suggestion_reason: 'higher', pieces_known: 2, pieces_valued: 2 });
    expect((await figCard(batch.id, 'cty0003')).minifig).toMatchObject({ fig_value_cents: 220, part_out_value_cents: 240, suggestion: 'part_out', suggestion_reason: 'close', new_lot_pieces: 2 });
    expect((await figCard(batch.id, 'cty0004')).minifig).toMatchObject({ fig_value_cents: 300, part_out_value_cents: null, suggestion: null, suggestion_reason: 'missing_values', pieces_known: 2, pieces_valued: 1,
      piece_values: [{ part_no: '973', color_id: 1, value_cents: 150 }, { part_no: '3005', color_id: 1, value_cents: null }] });
    expect((await figCard(batch.id, 'cty0005')).minifig).toMatchObject({ fig_value_cents: 500, part_out_value_cents: null, suggestion: null, suggestion_reason: 'missing_values', pieces_known: 0 });
    for (const [part, color] of [['973', 1], ['970c00', 7]] as const) {
      const c = await addCard(h, batch.id, `part=${part}`);
      await h.call('sorterA', 'PATCH', `/scanner/cards/${c.json.id}`, { body: { color_id: color } });
      expect((await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/decision`, { body: { state: 'approved' } })).status).toBe(200);
    }
    expect((await figCard(batch.id, 'cty0003')).minifig).toMatchObject({ suggestion: 'keep', suggestion_reason: 'close', new_lot_pieces: 0 });
  });
  test('LOCK fig-suggestion-gate: the minifig object with its reason, piece values and new lots goes to the sorter, team and admin roles by name; any other role gets minifig null', async () => {
    expect(FIG_VALUE_ROLES).toEqual(['sorter', 'team', 'admin']);
    for (const role of ['sorter', 'team', 'admin']) expect(seesFigValues(role), role).toBe(true);
    for (const role of ['pending', 'declined', 'viewer', 'Sorter', '', 'sorter ']) expect(seesFigValues(role), role).toBe(false);
    const { batch } = await batchWithDrawer(h);
    const id = (await addCard(h, batch.id, 'fig=cty0003')).json.id;
    for (const who of ['sorterA', 'team', 'admin'] as const) {
      const m = (await h.call(who, 'GET', `/scanner/cards/${id}`)).json.minifig;
      expect(Object.keys(m).sort(), who).toEqual(['currency', 'fig_value_cents', 'new_lot_pieces', 'part_out_value_cents', 'piece_values', 'pieces_known', 'pieces_valued', 'suggestion', 'suggestion_reason']);
    }
    const s = reduce(batch.id, await new Store(h.db).events(batch.id));
    const card = s.cards.find((x) => x.id === id)!;
    const zone = { time_zone: 'America/Chicago', locale: 'en-US', now: new Date() };
    expect(cardView(s, card, new FixtureCatalog(), { seesValue: true, seesFigValue: false, zone }).minifig).toBeNull();
    expect(cardView(s, card, new FixtureCatalog(), { zone }).minifig).toBeNull();
  });
  test('LOCK part-out-hidden-without-pieces: a fig with no known pieces offers no Part out and the card says why', async () => {
    const { batch } = await batchWithDrawer(h);
    const none = await figCard(batch.id, 'cty0005');
    expect(none).toMatchObject({ item_type: 'M', fig_piece_count: 0, fig_pieces: [], allowed_decisions: ['approved', 'dropped', 'set_aside', 'unknown'] });
    const out = await h.call('sorterA', 'POST', `/scanner/cards/${none.id}/part-out`, { body: {} });
    expect(out.status).toBe(400); expect(out.json.code).toBe('invalid_request');
    const some = await figCard(batch.id, 'cty0002');
    expect(some.fig_piece_count).toBe(2);
    const part = await addCard(h, batch.id);
    expect(part.json).toMatchObject({ fig_piece_count: null, fig_pieces: null });
  });
  test('LOCK fig-pieces-for-everyone: a minifig card lists every piece with its name, color and qty for any reader, and reading it writes nothing', async () => {
    const { batch } = await batchWithDrawer(h);
    const id = (await addCard(h, batch.id, 'fig')).json.id;
    const before = (await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}`)).json.last_seq;
    // Card-data v2 step 1: each piece also carries its display-safe names (the raw "Minifigure" becomes "Figure").
    const pieces = [{ part_no: '973', name: 'Torso', display_name: 'Torso', color_id: 1, color_name: 'White', color_display_name: 'White', qty: 1 },
      { part_no: '970c00', name: 'Hips and Legs', display_name: 'Hips and Legs', color_id: 11, color_name: 'Black', color_display_name: 'Black', qty: 1 },
      { part_no: '3626', name: 'Minifigure, Head', display_name: 'Figure, Head', color_id: 3, color_name: 'Yellow', color_display_name: 'Yellow', qty: 1 }];
    for (const who of ['sorterA', 'team', 'admin'] as const) {
      const c = (await h.call(who, 'GET', `/scanner/cards/${id}`)).json;
      expect(c.fig_pieces, who).toEqual(pieces); expect(c.fig_piece_count, who).toBe(3);
      expect(c.minifig.piece_values.map((x: any) => x.value_cents), who).toEqual([150, 80, 600]);
      expect((await h.call(who, 'GET', `/scanner/batches/${batch.id}/cards`)).json.data[0].fig_pieces, who).toEqual(pieces);
    }
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}`)).json.last_seq).toBe(before);
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${id}`)).json.state).toBe('pending');
  });
  test('LOCK sorter-no-value-outside-figs: a sorter\'s batch, finish and part-card answers carry no value fields', async () => {
    const { batch } = await batchWithDrawer(h);
    const fig = (await addCard(h, batch.id, 'fig')).json.id;
    const part = (await addCard(h, batch.id, 'part=15573')).json.id;
    await h.call('sorterA', 'POST', `/scanner/cards/${part}/decision`, { body: { state: 'approved' } });
    const out = await h.call('sorterA', 'POST', `/scanner/cards/${fig}/part-out`, { body: {} });
    for (const p of out.json.pieces) {
      const state = (p.allowed_decisions as string[]).includes('approved') ? 'approved' : 'set_aside';
      expect((await h.call('sorterA', 'POST', `/scanner/cards/${p.id}/decision`, { body: { state } })).status, p.chosen?.part_no).toBe(200);
    }
    const MONEY = /value_cents|"currency"|"USD"|suggestion|rare_/;
    const noFig = (cards: any[]) => cards.filter((c) => c.item_type !== 'M');
    const views = [
      (await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}`)).json,
      (await h.call('sorterA', 'GET', '/scanner/batches')).json,
      ...noFig((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards?include[]=values`)).json.data),
      ...noFig((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}?expand[]=cards&include[]=values`)).json.cards),
      (await h.call('sorterA', 'GET', `/scanner/cards/${part}?include[]=values`)).json,
      (await h.call('sorterA', 'GET', `/scanner/cards/${out.json.pieces[0].id}?include[]=values`)).json,
    ];
    expect(noFig((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards`)).json.data)).toHaveLength(4);
    for (const v of views) expect(JSON.stringify(v)).not.toMatch(MONEY);
    const batchView = (await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}?expand[]=cards`)).json;
    expect(JSON.stringify({ ...batchView, cards: undefined })).not.toMatch(MONEY);
    const fin = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/finish`);
    expect(fin.status, fin.text).toBe(200);
    expect(JSON.stringify(fin.json)).not.toMatch(MONEY);
    expect(JSON.stringify((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}`)).json)).not.toMatch(MONEY);
    expect((await h.call('team', 'GET', `/scanner/batches/${batch.id}`)).json).toHaveProperty('estimated_value_cents');
  });
});

describe('Undo part out (L-53)', () => {
  const undo = async (id: string, key?: string) => conforms(await h.call('sorterA', 'POST', `/scanner/cards/${id}/undo-part-out`, key ? { key } : {}), 'POST', '/scanner/cards/{card_id}/undo-part-out');
  async function partedOut() {
    const { batch } = await batchWithDrawer(h);
    const fig = await addCard(h, batch.id, 'fig');
    const out = await h.call('sorterA', 'POST', `/scanner/cards/${fig.json.id}/part-out`, { body: {} });
    expect(out.status, out.text).toBe(201);
    return { batch, fig: fig.json.id as string, pieces: out.json.pieces.map((x: any) => x.id) as string[] };
  }
  const list = async (batchId: string) => (await h.call('sorterA', 'GET', `/scanner/batches/${batchId}/cards`)).json.data as any[];
  const seq = async (batchId: string) => (await h.call('sorterA', 'GET', `/scanner/batches/${batchId}`)).json.last_seq as number;

  test('LOCK part-out-undo: Undo puts the fig back to undecided and removes the piece cards it made, when none is decided', async () => {
    const { batch, fig, pieces } = await partedOut();
    expect(pieces).toHaveLength(3);
    const r = await undo(fig);
    expect(r.status, r.text).toBe(200);
    expect(r.json.object).toBe('part_out_undone');
    expect(r.json.fig).toMatchObject({ id: fig, item_type: 'M', state: 'pending' });
    expect(r.json.fig.allowed_decisions).toEqual(['approved', 'dropped', 'set_aside', 'unknown']);
    expect([...r.json.removed_card_ids].sort()).toEqual([...pieces].sort());
    expect((await list(batch.id)).map((x) => x.id)).toEqual([fig]);
    for (const id of pieces) expect((await h.call('sorterA', 'GET', `/scanner/cards/${id}`)).status).toBe(404);
    const log = (await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/events?limit=200`)).json.data as any[];
    expect(log.filter((e) => e.type === 'card.added')).toHaveLength(4);
    expect(log.filter((e) => e.type === 'card.updated' && e.payload.voided === true && e.payload.void_reason === 'part_out_undone').map((e) => e.payload.card_id).sort()).toEqual([...pieces].sort());
    expect(log.find((e) => e.type === 'card.reopened')?.payload).toMatchObject({ card_id: fig, undo_part_out: true });
    const again = await h.call('sorterA', 'POST', `/scanner/cards/${fig}/part-out`, { body: {} });
    expect(again.status).toBe(201);
    const fresh = again.json.pieces.map((x: any) => x.id) as string[];
    expect(fresh).toHaveLength(3); expect(fresh.some((id) => pieces.includes(id))).toBe(false);
    expect((await list(batch.id)).map((x) => x.id)).toEqual([fig, ...fresh]);
  });
  test('LOCK part-out-undo-refused: while any piece card is decided, Undo is 409 pieces_decided and nothing changes', async () => {
    const { batch, fig, pieces } = await partedOut();
    await h.call('sorterA', 'POST', `/scanner/cards/${pieces[0]}/decision`, { body: { state: 'approved' } });
    await h.call('sorterA', 'POST', `/scanner/cards/${pieces[1]}/decision`, { body: { state: 'dropped' } });
    const before = await seq(batch.id);
    const r = await undo(fig);
    expect(r.status).toBe(409);
    expect(r.json).toMatchObject({ code: 'pieces_decided', decided: 2, total: 3, first_card_id: pieces[0] });
    expect(r.json.detail).toContain('2 of 3 pieces');
    expect(r.json.detail).toContain('Reopen them first, then undo.');
    expect(await seq(batch.id)).toBe(before);
    expect((await list(batch.id)).map((x) => [x.id, x.state])).toEqual([[fig, 'parted_out'], [pieces[0], 'approved'], [pieces[1], 'dropped'], [pieces[2], 'pending']]);
    await h.call('sorterA', 'POST', `/scanner/cards/${pieces[0]}/reopen`);
    expect((await undo(fig)).json).toMatchObject({ code: 'pieces_decided', decided: 1, total: 3, first_card_id: pieces[1] });
    await h.call('sorterA', 'POST', `/scanner/cards/${pieces[1]}/reopen`);
    expect((await undo(fig)).status).toBe(200);
    const plain = await addCard(h, batch.id);
    expect((await undo(plain.json.id)).json.code).toBe('not_a_minifig');
    expect((await undo(fig)).json).toMatchObject({ code: 'decision_not_allowed', detail: 'This fig is not parted out.' });
    await h.call('sorterA', 'POST', `/scanner/cards/${fig}/part-out`, { body: {} });
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${fig}/reopen`)).json).toMatchObject({ code: 'decision_not_allowed', detail: 'Use Undo part out to put this fig back together.' });
  });
  test('LOCK part-out-undo-leaves-nothing: after Undo the removed pieces are in no card list, count, lot, find, summary or export', async () => {
    const { batch, fig, pieces } = await partedOut();
    expect((await undo(fig)).status).toBe(200);
    for (const q of ['', '?state=undecided', '?state=decided']) expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards${q}`)).json.data.some((x: any) => pieces.includes(x.id)), q).toBe(false);
    const expanded = (await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}?expand[]=cards&expand[]=drawers`)).json;
    expect(expanded.cards.map((x: any) => x.id)).toEqual([fig]);
    expect(expanded.counts).toMatchObject({ cards: 1, undecided: 1, decided: 0, parted_out: 0 });
    expect(expanded.drawers[0].cards).toBe(1);
    await h.call('sorterA', 'POST', `/scanner/cards/${fig}/hold`, { body: { reason: 'missing_piece' } });
    const held = (await h.call('admin', 'GET', '/scanner/finds?type=held')).json.data as any[];
    expect(held.map((x) => x.card_id)).toContain(fig);
    expect(held.some((x) => pieces.includes(x.card_id))).toBe(false);
    await h.call('sorterA', 'POST', `/scanner/cards/${fig}/reopen`);
    await h.call('sorterA', 'POST', `/scanner/cards/${fig}/decision`, { body: { state: 'approved' } });
    const fin = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/finish`);
    expect(fin.status, fin.text).toBe(200);
    expect(fin.json).toMatchObject({ parts: 1, lots: 1 });
    expect(fin.json.batch.counts).toMatchObject({ cards: 1, approved: 1, parted_out: 0 });
    const ex = await h.call('admin', 'POST', `/scanner/batches/${batch.id}/exports`, { body: { format: 'json' } });
    const file = (await h.call('admin', 'GET', `/scanner/exports/${ex.json.id}/file`)).json;
    expect(file.lots.map((l: any) => l.part_no)).toEqual(['cty0001']);
    expect(JSON.stringify(file)).not.toMatch(new RegExp(pieces.join('|')));
  });
  test('LOCK part-out-undo-route-only: a device can\'t reopen a parted-out fig or remove a card through sync', async () => {
    const { batch, fig, pieces } = await partedOut();
    const before = await seq(batch.id);
    const send = (type: string, payload: Record<string, unknown>) => h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/events`,
      { body: { events: [{ client_event_id: `dev-${crypto.randomUUID()}`, type, payload }] } });
    const reopen = await send('card.reopened', { card_id: fig });
    expect(reopen.status).toBe(200); expect(reopen.json.acks).toEqual([]);
    expect(reopen.json.rejected[0].reason).toBe('route_only');
    for (const payload of [{ card_id: pieces[0], voided: true, void_reason: 'part_out_undone' }, { card_id: pieces[0], voided: true }]) {
      const r = await send('card.updated', payload);
      expect(r.json.acks).toEqual([]); expect(r.json.rejected[0].reason).toBe('route_only');
    }
    expect((await send('card.reopened', { card_id: fig, undo_part_out: true })).json.rejected[0].reason).toMatch(/route_only|unknown_payload_key/);
    expect(await seq(batch.id)).toBe(before);
    expect((await list(batch.id)).map((x) => [x.id, x.state])).toEqual([[fig, 'parted_out'], ...pieces.map((id) => [id, 'pending'])]);
    expect((await undo(fig)).status).toBe(200);
    const gone = await send('card.decided', { card_id: pieces[0], state: 'approved' });
    expect(gone.json.rejected[0].reason).toBe('unknown_card');
  });
  test('LOCK part-out-undo-replay: the same key replays the same answer with no new events; a second Undo is 409', async () => {
    const { batch, fig, pieces } = await partedOut();
    const key = `undo-${crypto.randomUUID()}`;
    const first = await undo(fig, key);
    expect(first.status).toBe(200);
    const after = await seq(batch.id);
    const again = await undo(fig, key);
    expect(again.status).toBe(200);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(again.json).toEqual(first.json);
    expect([...again.json.removed_card_ids].sort()).toEqual([...pieces].sort());
    expect(await seq(batch.id)).toBe(after);
    const second = await undo(fig);
    expect(second.status).toBe(409); expect(second.json.code).toBe('decision_not_allowed');
    expect(await seq(batch.id)).toBe(after);
  });
});

describe('Export', () => {
  async function finishedMixed() {
    const { batch } = await batchWithDrawer(h);
    const keep = await addCard(h, batch.id, 'part=3001,score=0.9');
    const drop = await addCard(h, batch.id, 'part=3023,score=0.9');
    const pwn = await addCard(h, batch.id, 'part=3005,score=0.9');
    const unk = await addCard(h, batch.id, 'none');
    const fig = await addCard(h, batch.id, 'fig');
    const fig2 = await addCard(h, batch.id, 'fig');
    await h.call('sorterA', 'POST', `/scanner/cards/${keep.json.id}/decision`, { body: { state: 'approved' } });
    await h.call('sorterA', 'POST', `/scanner/cards/${drop.json.id}/decision`, { body: { state: 'dropped' } });
    await h.call('sorterA', 'PATCH', `/scanner/cards/${pwn.json.id}`, { body: { color_id: 3 } });
    await h.call('sorterA', 'POST', `/scanner/cards/${pwn.json.id}/decision`, { body: { state: 'set_aside' } });
    await h.call('sorterA', 'POST', `/scanner/cards/${unk.json.id}/decision`, { body: { state: 'unknown' } });
    await h.call('sorterA', 'POST', `/scanner/cards/${fig.json.id}/hold`, { body: { reason: 'missing_piece' } });
    await h.call('sorterA', 'POST', `/scanner/cards/${fig2.json.id}/decision`, { body: { state: 'approved' } }); // keep as fig
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/finish`)).status).toBe(200);
    return batch.id;
  }
  test('LOCK export-excludes-parts-we-need-and-everything-not-approved', async () => {
    const id = await finishedMixed();
    const ex = await h.call('admin', 'POST', `/scanner/batches/${id}/exports`, { body: { format: 'json' } });
    expect(ex.json.lots).toBe(2);
    const file = await h.call('admin', 'GET', `/scanner/exports/${ex.json.id}/file`);
    expect(file.json.lots.map((l: any) => l.part_no).sort()).toEqual(['3001', 'cty0001']);
    const bsx = await h.call('admin', 'GET', `/scanner/exports/${(await h.call('admin', 'POST', `/scanner/batches/${id}/exports`, { body: { format: 'bsx' } })).json.id}/file`);
    expect(bsx.text).not.toContain('<ItemID>3005</ItemID>'); expect(bsx.text).not.toContain('<ItemID>3023</ItemID>');
  });
  test('LOCK export-admin-only and only when finished', async () => {
    const { batch } = await batchWithDrawer(h);
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/exports`, { body: { format: 'bsx' } })).status).toBe(403);
    const r = await h.call('admin', 'POST', `/scanner/batches/${batch.id}/exports`, { body: { format: 'bsx' } });
    expect(r.status).toBe(409); expect(r.json.code).toBe('not_finished');
    const p = await h.call('admin', 'POST', `/scanner/batches/${batch.id}/processed`);
    expect(p.status).toBe(409); expect(p.json.code).toBe('not_finished');
  });
  test('LOCK export-file-is-frozen-at-its-seq: later changes never alter an earlier export', async () => {
    const id = await finishedMixed();
    const ex = await h.call('admin', 'POST', `/scanner/batches/${id}/exports`, { body: { format: 'csv' } });
    const before = (await h.call('admin', 'GET', `/scanner/exports/${ex.json.id}/file`)).text;
    await h.call('sorterA', 'POST', `/scanner/batches/${id}/reopen`);
    const c = await addCard(h, id, 'part=3024,score=0.9');
    await h.call('sorterA', 'POST', `/scanner/cards/${c.json.id}/decision`, { body: { state: 'approved' } });
    await h.call('sorterA', 'POST', `/scanner/batches/${id}/finish`);
    expect((await h.call('admin', 'GET', `/scanner/exports/${ex.json.id}/file`)).text).toBe(before);
  });
});

describe('Wanted finds (L-55)', () => {
  test('LOCK wanted-find-sources: a part on Parts We Need or an open order is set aside only, records why, and is left out of the export', async () => {
    const raw = new NotConfiguredCatalog() as Catalog;
    expect(() => raw.wantedFor('3626', 3)).toThrow(/not configured/);
    expect(() => raw.openOrdersNeeding('3624', 1)).toThrow(/not configured/);
    const both = new FixtureCatalog({ colors: { '1': 'White' }, parts: { '9': { name: 'Both', colors: [1] } }, alternates: {}, values: {}, in_stock: [],
      wanted: ['9|1'], open_orders: [{ order_ref: 'ORD-BOTH', part_no: '9', color_id: 1, qty: 4 }] });
    const fake = { kind: 'part', identify: { status: 'ok', candidates: [{ part_no: '9', name: 'Both', item_type: 'P', score: 1 }] }, pick: null, override: null, color_id: 1, color_edited: true } as Card;
    expect(wantedKind(fake, both)).toBe('order'); // an open order wins when the part is on both lists
    expect(both.wantedFor('9', 1)).toEqual({ qty: 1 });
    expect(both.openOrdersNeeding('9', 1)).toEqual([{ order_ref: 'ORD-BOTH', qty: 4 }]);

    const { batch } = await batchWithDrawer(h);
    const fig = await addCard(h, batch.id, 'fig');
    expect(fig.json.allowed_decisions).toContain('approved');
    expect(fig.json.badges).not.toContain('parts_we_need');
    expect(fig.json.badges).not.toContain('order_needs');

    const loose = await addCard(h, batch.id, 'part=3005,score=0.9');
    await h.call('sorterA', 'PATCH', `/scanner/cards/${loose.json.id}`, { body: { color_id: 3 } });
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${loose.json.id}`)).json).toMatchObject({ badges: ['wanted'], allowed_decisions: ['set_aside'] });
    expect((await h.call('team', 'GET', `/scanner/cards/${loose.json.id}`)).json).toMatchObject({ badges: ['parts_we_need'], allowed_decisions: ['set_aside'] });
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${loose.json.id}/decision`, { body: { state: 'approved' } })).status).toBe(409);
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${loose.json.id}/decision`, { body: { state: 'set_aside' } })).json.state).toBe('set_aside');

    const head = await addCard(h, batch.id, 'part=3626');
    expect(head.json).toMatchObject({ badges: ['wanted'], allowed_decisions: ['set_aside'], chosen: { part_no: '3626' } });
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${head.json.id}/decision`, { body: { state: 'set_aside' } })).json.state).toBe('set_aside');
    const out = await h.call('sorterA', 'POST', `/scanner/cards/${fig.json.id}/part-out`, { body: {} });
    const piece = out.json.pieces.find((p: { chosen: { part_no: string } }) => p.chosen.part_no === '3626');
    expect(piece).toMatchObject({ badges: ['wanted'], allowed_decisions: ['set_aside'] });
    expect((await h.call('admin', 'GET', `/scanner/cards/${piece.id}`)).json.badges).toEqual(['parts_we_need']);

    const order = await addCard(h, batch.id, 'part=3624');
    expect(order.json).toMatchObject({ badges: ['wanted'], allowed_decisions: ['set_aside'], chosen: { part_no: '3624' } });
    expect((await h.call('team', 'GET', `/scanner/cards/${order.json.id}`)).json.badges).toEqual(['order_needs']);
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${order.json.id}/decision`, { body: { state: 'dropped' } })).status).toBe(409);
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${order.json.id}/decision`, { body: { state: 'set_aside' } })).json.state).toBe('set_aside');

    const sync = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/events`, { body: { events: [
      { client_event_id: 'want-0001-aaaa', type: 'card.decided', payload: { card_id: piece.id, state: 'set_aside' } },
    ] } });
    expect(sync.json.rejected).toEqual([]);
    const log = (await h.call('team', 'GET', `/scanner/batches/${batch.id}/events?limit=200`)).json.data as { type: string; payload: Record<string, string> }[];
    const why = (id: string) => log.find((e) => e.type === 'card.decided' && e.payload.card_id === id)?.payload.wanted;
    expect(why(loose.json.id)).toBe('parts_we_need');
    expect(why(order.json.id)).toBe('order');
    expect(why(piece.id)).toBe('parts_we_need');

    for (const p of out.json.pieces as { id: string; allowed_decisions: string[] }[]) {
      if (p.id === piece.id) continue;
      expect((await h.call('sorterA', 'POST', `/scanner/cards/${p.id}/decision`, { body: { state: 'approved' } })).status).toBe(200);
    }
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/finish`)).status).toBe(200);
    const ex = await h.call('admin', 'POST', `/scanner/batches/${batch.id}/exports`, { body: { format: 'json' } });
    const lots = (await h.call('admin', 'GET', `/scanner/exports/${ex.json.id}/file`)).json.lots.map((l: { part_no: string }) => l.part_no);
    for (const no of ['3005', '3626', '3624']) expect(lots, no).not.toContain(no);
    const found = (await h.call('admin', 'GET', '/scanner/finds?type=parts_we_need')).json.data;
    expect(found).toEqual(expect.arrayContaining([
      expect.objectContaining({ part_no: '3005', reason: 'parts_we_need', order_ref: null }),
      expect.objectContaining({ part_no: '3626', reason: 'parts_we_need', order_ref: null }),
      expect.objectContaining({ part_no: '3624', reason: 'order', order_ref: 'ORD-TEST-1' }),
    ]));
    expect(JSON.stringify(found)).not.toMatch(/"qty"|value_cents/);
  });

  test('LOCK wanted-find-gate: order refs are team and admin only; a sorter sees the flag and the copy, never a ref or a value', async () => {
    const { batch } = await batchWithDrawer(h);
    const id = (await addCard(h, batch.id, 'part=3624')).json.id;
    const sorter = (await h.call('sorterA', 'GET', `/scanner/cards/${id}?include[]=values`)).json;
    expect(sorter.badges).toEqual(['wanted']);
    expect(sorter.allowed_decisions).toEqual(['set_aside']);
    expect(sorter).not.toHaveProperty('order_refs');
    expect(sorter).not.toHaveProperty('value_cents');
    expect(sorter).not.toHaveProperty('currency');
    expect(JSON.stringify(sorter)).not.toContain('ORD-TEST-1');
    const expanded = (await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}?expand[]=cards&include[]=values`)).json;
    expect(JSON.stringify(expanded)).not.toMatch(/ORD-TEST-1|order_refs|value_cents|"currency"/);
    for (const who of ['team', 'admin'] as const) {
      const card = (await h.call(who, 'GET', `/scanner/cards/${id}`)).json;
      expect(card.order_refs, who).toEqual(['ORD-TEST-1']);
      expect(card, who).not.toHaveProperty('value_cents');
    }
    expect((await h.call('sorterA', 'GET', '/scanner/finds?type=parts_we_need')).status).toBe(403);
    await h.call('sorterA', 'POST', `/scanner/cards/${id}/decision`, { body: { state: 'set_aside' } });
    const events = JSON.stringify((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/events?limit=50`)).json);
    expect(events).not.toContain('ORD-TEST-1');
    expect(events).toMatch(/"wanted":\s*true/);
    expect(JSON.stringify((await h.call('team', 'GET', `/scanner/batches/${batch.id}/events?limit=50`)).json)).toMatch(/"wanted":\s*"order"/);
    const teamFind = (await h.call('team', 'GET', '/scanner/finds?type=parts_we_need')).json.data[0];
    expect(teamFind).toMatchObject({ part_no: '3624', reason: 'order', order_ref: 'ORD-TEST-1' });
    expect(JSON.stringify(teamFind)).not.toMatch(/"qty"|value_cents/);
  });

  test('LOCK wanted-find-route-only: a device can\'t send the wanted reason through sync', async () => {
    const { batch } = await batchWithDrawer(h);
    const id = (await addCard(h, batch.id, 'part=3624')).json.id;
    const before = (await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}`)).json.last_seq;
    const send = (payload: Record<string, unknown>, key: string) => h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/events`,
      { body: { events: [{ client_event_id: key, type: 'card.decided', payload }] } });
    for (const [key, wanted] of [['want-route-0001', 'order'], ['want-route-0002', 'parts_we_need']] as const) {
      const r = await send({ card_id: id, state: 'set_aside', wanted }, key);
      expect(r.json.acks).toEqual([]);
      expect(r.json.rejected[0].reason).toBe('route_only');
    }
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}`)).json.last_seq).toBe(before);
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${id}`)).json.state).toBe('pending');
  });
});

describe('Held fig completion (L-56)', () => {
  const HEAD = { part_no: '3626', color_id: 3, qty: 1 }; const TORSO = { part_no: '973', color_id: 1, qty: 1 };
  /** A fig held in one finished batch of `who`, naming its missing pieces, then a later open batch of the same sorter. */
  async function heldThenLater(who: 'sorterA' | 'sorterB' = 'sorterA', missing = [HEAD]) {
    const first = await batchWithDrawer(h, who);
    const fig = (await addCard(h, first.batch.id, 'fig', {}, who)).json;
    const held = await h.call(who, 'POST', `/scanner/cards/${fig.id}/hold`, { body: { reason: 'missing_piece', missing } });
    expect(held.status, held.text).toBe(200);
    expect((await h.call(who, 'POST', `/scanner/batches/${first.batch.id}/finish`)).status).toBe(200);
    const later = await batchWithDrawer(h, who);
    return { figBatch: first.batch.id, fig: fig.id, batch: later.batch.id, figSeq: (await h.call(who, 'GET', `/scanner/batches/${first.batch.id}`)).json.last_seq };
  }

  test('LOCK hold-missing-piece: Hold can name the missing pieces of that fig only; anything else is 400', async () => {
    const { batch } = await batchWithDrawer(h);
    const fig = (await addCard(h, batch.id, 'fig')).json.id;
    const hold = (missing: unknown) => h.call('sorterA', 'POST', `/scanner/cards/${fig}/hold`, { body: { reason: 'missing_piece', missing } });
    for (const bad of [[{ part_no: '3005', color_id: 3, qty: 1 }], [{ ...TORSO, color_id: 7 }], [{ ...TORSO, qty: 2 }], [TORSO, TORSO], []]) {
      const r = conforms(await hold(bad), 'POST', '/scanner/cards/{card_id}/hold');
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(r.json.code).toBe('invalid_request');
    }
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${fig}`)).json.state).toBe('pending');
    const plain = conforms(await h.call('sorterA', 'POST', `/scanner/cards/${fig}/hold`, { body: { reason: 'missing_piece' } }), 'POST', '/scanner/cards/{card_id}/hold');
    expect(plain.json).toMatchObject({ state: 'set_aside', held: true, missing_pieces: null });
    await h.call('sorterA', 'POST', `/scanner/cards/${fig}/reopen`);
    const named = conforms(await hold([TORSO, HEAD]), 'POST', '/scanner/cards/{card_id}/hold');
    expect(named.status).toBe(200);
    expect(named.json.missing_pieces).toEqual([
      { part_no: '973', name: 'Torso', display_name: 'Torso', color_id: 1, color_name: expect.any(String), color_display_name: expect.any(String), qty: 1 },
      { part_no: '3626', name: 'Minifigure, Head', display_name: 'Figure, Head', color_id: 3, color_name: expect.any(String), color_display_name: expect.any(String), qty: 1 }]);
    await h.call('sorterA', 'POST', `/scanner/cards/${fig}/reopen`);
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${fig}`)).json.missing_pieces).toBeNull();
    const part = (await addCard(h, batch.id, 'part=973,score=0.97')).json.id;
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${part}/hold`, { body: { reason: 'missing_piece', missing: [TORSO] } })).json.code).toBe('not_a_minifig');
  });

  test('LOCK fig-completion-match: a part and color that a held fig is missing shows the match only for the same owner\'s held figs', async () => {
    const a = await heldThenLater('sorterA', [TORSO, HEAD]);
    const head = conforms(await addCard(h, a.batch, 'part=3626'), 'POST', T).json;
    expect(head).toMatchObject({ badges: ['held_fig'], allowed_decisions: ['set_aside'], fig_match: { fig_card_id: a.fig, fig_batch_id: a.figBatch, fig_name: 'Town Figure (test)', drawer_code: 'TEST-A1' } });
    expect((await h.call('team', 'GET', `/scanner/cards/${head.id}`)).json.fig_match).toMatchObject({ fig_card_id: a.fig });
    const torso = (await addCard(h, a.batch, 'part=973,score=0.97')).json.id;
    const t1 = (await h.call('sorterA', 'PATCH', `/scanner/cards/${torso}`, { body: { color_id: 1 } })).json;
    expect(t1).toMatchObject({ badges: ['held_fig'], fig_match: { fig_card_id: a.fig } });
    expect(t1.allowed_decisions).toContain('approved'); // Keep as part
    const kept = (await h.call('sorterA', 'POST', `/scanner/cards/${torso}/decision`, { body: { state: 'approved' } })).json;
    expect(kept).toMatchObject({ state: 'approved', fig_match: null, completes: null });
    const other = (await addCard(h, a.batch, 'part=973,score=0.97')).json.id;
    expect((await h.call('sorterA', 'PATCH', `/scanner/cards/${other}`, { body: { color_id: 7 } })).json.fig_match).toBeNull(); // another color

    const b = await batchWithDrawer(h, 'sorterB');
    const bHead = (await addCard(h, b.batch.id, 'part=3626', {}, 'sorterB')).json;
    expect(bHead).toMatchObject({ badges: ['wanted'], fig_match: null });
    for (const path of [`/scanner/cards/${bHead.id}`, `/scanner/batches/${b.batch.id}?expand[]=cards`, `/scanner/batches/${b.batch.id}/cards`, `/scanner/batches/${b.batch.id}/events?limit=50`]) {
      const text = (await h.call('sorterB', 'GET', path)).text;
      expect(text, path).not.toContain(a.fig); expect(text, path).not.toContain(a.figBatch);
    }
    expect((await h.call('sorterB', 'GET', `/scanner/cards/${a.fig}`)).status).toBe(404);
  });

  test('LOCK fig-completion-use: Use for that fig re-checks the match, sets the piece aside with the link, never writes the other batch, and lists a fig_completion find', async () => {
    const a = await heldThenLater();
    const head = (await addCard(h, a.batch, 'part=3626')).json.id;
    const use = (card: string, body: Record<string, string>, who: 'sorterA' | 'sorterB' = 'sorterA') => h.call(who, 'POST', `/scanner/cards/${card}/use-for-fig`, { body });
    const plain = (await addCard(h, a.batch)).json.id; // a Plate 1 x 2: not a piece of that fig
    expect(conforms(await use(plain, { fig_card_id: a.fig, fig_batch_id: a.figBatch }), 'POST', '/scanner/cards/{card_id}/use-for-fig').json.code).toBe('no_fig_match');
    expect((await use(head, { fig_card_id: plain, fig_batch_id: a.figBatch })).json.code).toBe('no_fig_match');
    expect((await use(head, { fig_card_id: a.fig, fig_batch_id: a.batch })).json.code).toBe('no_fig_match');
    const ok = conforms(await use(head, { fig_card_id: a.fig, fig_batch_id: a.figBatch }), 'POST', '/scanner/cards/{card_id}/use-for-fig');
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ state: 'set_aside', fig_match: null, completes: { fig_card_id: a.fig, fig_batch_id: a.figBatch, fig_name: 'Town Figure (test)', drawer_code: 'TEST-A1' } });
    expect(ok.json.badges).toEqual(['held_fig']); // used for the fig, not Wanted found
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${a.figBatch}`)).json.last_seq).toBe(a.figSeq);
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${a.fig}`)).json).toMatchObject({ state: 'set_aside', held: true });
    const again = (await addCard(h, a.batch, 'part=3626')).json;
    expect(again).toMatchObject({ fig_match: null, badges: ['wanted'] }); // that piece is found already
    expect((await use(again.id, { fig_card_id: a.fig, fig_batch_id: a.figBatch })).json.code).toBe('no_fig_match');

    const b = await batchWithDrawer(h, 'sorterB');
    const bHead = (await addCard(h, b.batch.id, 'part=3626', {}, 'sorterB')).json.id;
    expect((await use(bHead, { fig_card_id: a.fig, fig_batch_id: a.figBatch }, 'sorterB')).json.code).toBe('no_fig_match');

    const found = conforms(await h.call('admin', 'GET', '/scanner/finds?type=fig_completion'), 'GET', '/scanner/finds').json.data;
    expect(found).toEqual([expect.objectContaining({ type: 'fig_completion', card_id: head, batch_id: a.batch, part_no: '3626', color_id: 3,
      fig_card_id: a.fig, fig_batch_id: a.figBatch, fig_name: 'Town Figure (test)', fig_drawer_code: 'TEST-A1', order_ref: null })]);
    expect(JSON.stringify(found)).not.toMatch(/value_cents|"currency"/);
    expect((await h.call('sorterA', 'GET', '/scanner/finds?type=fig_completion')).status).toBe(403);
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${head}/reopen`)).json).toMatchObject({ completes: null, fig_match: { fig_card_id: a.fig } });
  });

  test('LOCK held-fig-order-suggestion: missing piece cost, value after ordering and the order or part-out suggestion are team and admin only', async () => {
    const { batch } = await batchWithDrawer(h);
    const fig = (await addCard(h, batch.id, 'fig')).json.id;
    await h.call('sorterA', 'POST', `/scanner/cards/${fig}/hold`, { body: { reason: 'missing_piece', missing: [HEAD] } });
    for (const who of ['team', 'admin'] as const) {
      const m = conforms(await h.call(who, 'GET', `/scanner/cards/${fig}`), 'GET', '/scanner/cards/{card_id}').json.minifig;
      expect(m, who).toMatchObject({ fig_value_cents: 450, part_out_value_cents: 830, missing_value_cents: 600, net_if_ordered_cents: -150, present_parts_value_cents: 230, order_suggestion: 'part_out' });
    }
    const sorter = conforms(await h.call('sorterA', 'GET', `/scanner/cards/${fig}?include[]=values`), 'GET', '/scanner/cards/{card_id}').json;
    expect(sorter.minifig).toMatchObject({ fig_value_cents: 450 });
    for (const k of ['missing_value_cents', 'net_if_ordered_cents', 'present_parts_value_cents', 'order_suggestion']) expect(sorter.minifig, k).not.toHaveProperty(k);
    expect(sorter.missing_pieces).toEqual([expect.objectContaining({ part_no: '3626', color_id: 3 })]);
    expect(JSON.stringify(sorter.missing_pieces)).not.toMatch(/cents|currency/);
    const plain = (await addCard(h, batch.id, 'fig')).json.id;
    await h.call('sorterA', 'POST', `/scanner/cards/${plain}/hold`, { body: { reason: 'missing_piece' } });
    expect((await h.call('admin', 'GET', `/scanner/cards/${plain}`)).json.minifig).not.toHaveProperty('order_suggestion');
  });

  test('LOCK fig-completion-route-only: a device can\'t send completes or missing through sync', async () => {
    const a = await heldThenLater();
    const head = (await addCard(h, a.batch, 'part=3626')).json.id;
    const fig = (await addCard(h, a.batch, 'fig')).json.id;
    const before = (await h.call('sorterA', 'GET', `/scanner/batches/${a.batch}`)).json.last_seq;
    const send = (payload: Record<string, unknown>, key: string) => h.call('sorterA', 'POST', `/scanner/batches/${a.batch}/events`,
      { body: { events: [{ client_event_id: key, type: 'card.decided', payload }] } });
    const sends: [Record<string, unknown>, string][] = [
      [{ card_id: head, state: 'set_aside', completes: { batch_id: a.figBatch, card_id: a.fig, part_no: '3626', color_id: 3, fig_name: 'x', batch_name: 'x', drawer_code: 'TEST-A1' } }, 'fig-route-0001'],
      [{ card_id: fig, state: 'set_aside', held: true, hold_reason: 'missing_piece', missing: [HEAD] }, 'fig-route-0002'],
    ];
    for (const [payload, key] of sends) {
      const r = await send(payload, key);
      expect(r.json.acks).toEqual([]);
      expect(r.json.rejected[0].reason).toBe('route_only');
    }
    expect((await h.call('sorterA', 'GET', `/scanner/batches/${a.batch}`)).json.last_seq).toBe(before);
    expect((await h.call('admin', 'GET', '/scanner/finds?type=fig_completion')).json.data).toEqual([]);
  });

  test('LOCK wanted-kind-team-only: a sorter\'s card, finds and events answers never reveal order_needs or wanted order', async () => {
    const { batch } = await batchWithDrawer(h);
    const order = (await addCard(h, batch.id, 'part=3624')).json.id;
    const pwn = (await addCard(h, batch.id, 'part=3626')).json.id;
    for (const id of [order, pwn]) await h.call('sorterA', 'POST', `/scanner/cards/${id}/decision`, { body: { state: 'set_aside' } });
    const order2 = (await addCard(h, batch.id, 'part=3624')).json.id;
    const NEVER = /order_needs|parts_we_need|"wanted":\s*"|ORD-TEST-1|order_ref/;
    const paths = [`/scanner/cards/${order}`, `/scanner/cards/${order2}?include[]=values`, `/scanner/cards/${pwn}`, `/scanner/batches/${batch.id}/cards`,
      `/scanner/batches/${batch.id}?expand[]=cards&include[]=values`, `/scanner/batches/${batch.id}/events?limit=50`];
    for (const path of paths) expect((await h.call('sorterA', 'GET', path)).text, path).not.toMatch(NEVER);
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${order2}`)).json.badges).toEqual(['wanted']);
    for (const type of ['held', 'parts_we_need', 'fig_completion']) expect((await h.call('sorterA', 'GET', `/scanner/finds?type=${type}`)).status, type).toBe(403);
    expect((await h.call('team', 'GET', `/scanner/cards/${order2}`)).json.badges).toEqual(['order_needs']);
    expect((await h.call('team', 'GET', `/scanner/batches/${batch.id}/events?limit=50`)).text).toMatch(/"wanted":\s*"order"/);
  });

  test('Wanted found leaves out ordinary set-asides (A&S #43 I4)', async () => {
    const { batch } = await batchWithDrawer(h);
    const plain = (await addCard(h, batch.id)).json.id;
    const wanted = (await addCard(h, batch.id, 'part=3626')).json.id;
    for (const id of [plain, wanted]) expect((await h.call('sorterA', 'POST', `/scanner/cards/${id}/decision`, { body: { state: 'set_aside' } })).status).toBe(200);
    const ids = (await h.call('admin', 'GET', '/scanner/finds?type=parts_we_need')).json.data.map((f: { card_id: string }) => f.card_id);
    expect(ids).toContain(wanted);
    expect(ids).not.toContain(plain);
  });

  test('LOCK whole-fig-not-wanted: a fig on the wanted list is still a fig, never the wanted flag (A&S #43 I5)', async () => {
    const cat = new FixtureCatalog();
    expect(cat.wantedFor('cty0002', 0)).toEqual({ qty: 1 }); // the fixture lists this whole fig
    const { batch } = await batchWithDrawer(h);
    const fig = (await addCard(h, batch.id, 'fig=cty0002')).json;
    expect(fig).toMatchObject({ item_type: 'M', chosen: { part_no: 'cty0002' } });
    for (const who of ['sorterA', 'team'] as const) {
      const c = (await h.call(who, 'GET', `/scanner/cards/${fig.id}`)).json;
      expect(c.badges, who).toEqual([]);
      expect(c.allowed_decisions, who).toContain('approved');
    }
    expect((await h.call('sorterA', 'POST', `/scanner/cards/${fig.id}/decision`, { body: { state: 'approved' } })).status).toBe(200);
    expect((await h.call('admin', 'GET', '/scanner/finds?type=parts_we_need')).json.data).toEqual([]);
  });
});
