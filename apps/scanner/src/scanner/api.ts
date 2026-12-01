// Scanner handlers. Every route: auth (platform stub) → scope check → object-level check → state rule → append events.
import type { Context } from 'hono';
import type { RejectReason } from './reject-reasons';
import { type Principal, hasScope, isScannerRole, principalOf, requireScope } from '../platform/auth';
import { nowIso } from '../platform/conventions';
import { newId, sha256Hex } from '../platform/ids';
import { REPLAY_HEADER, requestHash } from '../platform/idempotency';
import { seesFigValues } from './fig-value';
import { PAGE_SIZE, decodeCursor, encodeCursor, pageWindow } from '../platform/paging';
import { ApiError, problem, registerProblemTitles } from '../platform/problem';
import { newSectionRouter } from '../platform/base';
import { requireSameOriginRead } from '../platform/security';
import { type RateLimitHook, allowAll } from '../platform/ratelimit';
import type { Catalog } from './adapters/catalog';
import type { Recognizer, RecognizerResult } from './adapters/recognizer';
import { canRead, ownedBatch, readableBatch, scopedBatch } from './access';
import { toBSX, toCSV, toJSON } from './bsx';
import { DRAWER_KEY_VERSION, type DrawerCodeProblem, drawerCodeProblem, drawerKey, exportFileName, nextBatchName } from './names';
import {
  type BatchState, type Card, type Identify, type StoredEvent, CLIENT_EVENT_TYPES, allowedDecisions, cardState, chosen, counts, exportable,
  finds, firstUndecided, isUndecided, itemType, lots, orderedCards, reduce, rejectReason, validColor, wantedKind,
} from './reducer';
import { Conflict, type NewEvent, Store } from './store';
import { CROP_MAX_PX, jpegSize } from './crop';
import { stampGuess } from './color-guess';
import { type BatchRow, batchView, cardView, drawerViews, finishSummary, summaryOf, valuesStatus } from './views';
import { componentFigChoice, figClearsCutoff, partsWorthAFigSearch, topIsMinifigComponent } from './fig-search';
import { EMPTY_INDEX, type FigIndex, type Filled, figMatch, foundPieces, heldPieces, missingFound } from './fig-completion';
import { R } from './routes';

registerProblemTitles({
  open_batch_exists: 'You already have an open batch', no_cards: 'This batch has no cards', cards_undecided: 'Some cards are not decided yet',
  batch_finished: 'This batch is finished', batch_processed: 'This batch is processed', not_finished: 'This batch is not finished',
  decision_not_allowed: 'That choice is not allowed for this card', not_a_minifig: 'This card is not a minifig', pieces_decided: 'Some of this fig\'s pieces are already decided', no_fig_match: 'This piece does not finish that held fig', retry_not_needed: 'This card does not need a retry',
  card_decided: 'Reopen this card before changing it', no_drawer_open: 'Scan a drawer label first', crop_too_large: 'The crop is too large (max 300 KB)',
  rate_limited: 'Naming limit reached', recognizer_not_configured: 'Part naming is not switched on here', catalog_not_configured: 'The part catalog is not connected here', batch_event_limit: 'This batch is full; finish it and start a new one', too_many_crops: 'Send one crop per request', write_conflict: 'Too many changes to this batch at once', constraint_violation: 'A value broke a storage rule', id_service_busy: 'The part namer is busy', id_service_error: 'The part namer had an error', id_service_timeout: 'The part namer timed out',
});

export interface ScannerDeps { db: D1Database; catalog: Catalog; recognizer: Recognizer; now?: () => Date; identifyHourlyLimit?: number; identifyPerMinuteLimit?: number; identifyGlobalPerMinute?: number; identifyGlobalPerHour?: number; eventsPerBatch?: number; writeAttempts?: number; identifyPurgeChance?: number; spec: unknown; rateLimit?: RateLimitHook; stores?: StoreRegistry }
import { NAME_RULES_VERSION, displayName, figNames, pieceNames } from './display-names';
import { badgeCatalog, badgeEtag, etagMatches } from './badges';
import { type StoreRegistry, storeFromCtx, storeKnown } from './tenant';
import { type DisplayCtx, zoneOf } from './display';
import { ID_LIMITS, MAX_EVENTS_PER_BATCH, WRITE_LIMITS } from './limits';
const MAX_CROP = ID_LIMITS.maxCropBytes;

type Draft = { type: string; payload: Record<string, unknown> };
type Ctx = Context;

export function createScannerRouter(getDeps: (c: Ctx) => ScannerDeps) {
  const r = newSectionRouter();
  const env = (c: Ctx) => { const d = getDeps(c); return { ...d, store: new Store(d.db), now: d.now ?? (() => new Date()), limit: d.identifyHourlyLimit ?? ID_LIMITS.perHour, perMinute: d.identifyPerMinuteLimit ?? ID_LIMITS.perMinute,
    globalPerMinute: d.identifyGlobalPerMinute ?? ID_LIMITS.globalPerMinute, globalPerHour: d.identifyGlobalPerHour ?? ID_LIMITS.globalPerHour, maxEvents: d.eventsPerBatch ?? MAX_EVENTS_PER_BATCH,
    attempts: Math.max(1, d.writeAttempts ?? WRITE_LIMITS.attempts), purgeChance: d.identifyPurgeChance ?? WRITE_LIMITS.identifyPurgeChance }; };
  const add = (route: any, h: (c: Ctx) => Promise<Response>) => r.openapi(route, h as never);
  const valid = (c: Ctx, t: 'json' | 'query' | 'param' | 'form' | 'header') => (c.req as any).valid(t);
  const json = (c: Ctx, body: unknown, status = 200, replay = false) => {
    const res = c.json(body as object, status as 200);
    if (replay) res.headers.set(REPLAY_HEADER, 'true');
    return res;
  };

  // ---------- per-batch ordering (ADR 0010) ----------
  // Writes to one batch from this isolate run one at a time, so concurrent requests queue instead of racing the seq guard.
  // Across isolates the seq guard + bounded retries with jittered backoff still decide; exhaustion is 409 write_conflict.
  const queues = new Map<string, Promise<void>>();
  async function serial<T>(batchId: string, fn: () => Promise<T>): Promise<T> {
    const prev = queues.get(batchId) ?? Promise.resolve();
    let release!: () => void;
    const mine = prev.then(() => new Promise<void>((r) => { release = r; }));
    queues.set(batchId, mine);
    await prev;
    try { return await fn(); } finally { release(); if (queues.get(batchId) === mine) queues.delete(batchId); }
  }
  const backoff = (attempt: number) => new Promise((r) => setTimeout(r, Math.min(200, 5 * 2 ** attempt) * (0.5 + Math.random())));
  const writeConflict = () => problem(409, 'write_conflict', { retry_after_s: 1, detail: 'Other changes to this batch landed first. Nothing was saved; retry with the same Idempotency-Key.' }, { 'Retry-After': '1' });
  /** Derived ids for the 2nd+ events of one request. '#' is outside the client id charset, so they never collide with a client id, and stay ≤ 48 chars. */
  const derivedId = async (key: string, n: number) => `#${n}#${(await sha256Hex(new TextEncoder().encode(key) as Uint8Array<ArrayBuffer>)).slice(0, 40)}`;

  // ---------- core write path: idempotent append with optimistic concurrency ----------
  async function write(c: Ctx, batchId: string, o: {
    run: (s: BatchState, row: BatchRow, events: StoredEvent[]) => Draft[];
    respond: (s: BatchState, row: BatchRow, first: Record<string, any>, replay: boolean, events: StoredEvent[]) => Response;
    status: number | ((s: BatchState, drafts: Draft[]) => number);
    body?: unknown;
  }) {
    const e = env(c); const p = principalOf(c);
    const key = valid(c, 'header')['idempotency-key'] as string;
    const hash = await requestHash(c.req.method, new URL(c.req.url).pathname, o.body ?? null);
    return serial(batchId, async () => {
    for (let attempt = 0; attempt < e.attempts; attempt++) {
      if (attempt) await backoff(attempt);
      const row = await e.store.getBatch(batchId);
      if (!row) throw problem(404, 'not_found');
      const events = await e.store.events(batchId);
      const s = reduce(batchId, events);
      const prior = events.find((x) => x.client_event_id === key);
      if (prior) {
        if (prior.payload.request_hash !== hash) throw problem(422, 'idempotency_mismatch');
        return o.respond(s, row, prior.payload, true, events);
      }
      const drafts = o.run(s, row, events).map(marked);
      if (row.last_seq + drafts.length > e.maxEvents) throw problem(409, 'batch_event_limit', { limit: e.maxEvents, detail: `A batch holds at most ${e.maxEvents} events.` });
      const status = typeof o.status === 'function' ? o.status(s, drafts) : o.status;
      const at = nowIso(e.now());
      const ids = await Promise.all(drafts.map((_, i) => (i === 0 ? key : derivedId(key, i + 1))));
      const fresh: NewEvent[] = drafts.map((d, i) => ({
        client_event_id: ids[i], type: d.type,
        payload: i === 0 ? { ...d.payload, request_hash: hash, response_status: status } : d.payload,
        user_id: p.user_id, key_id: p.key_id, request_id: c.get('request_id' as never) as string, device_id: c.req.header('x-device-id')?.slice(0, 64) ?? null, at,
      }));
      const all: StoredEvent[] = [...events, ...fresh.map((f, i) => ({ ...f, seq: row.last_seq + 1 + i }))];
      const s2 = reduce(batchId, all);
      const patch = { summary_json: JSON.stringify(summaryOf(s2, e.catalog)), status: s2.batch.status, name: s2.batch.name, updated_at: at,
        finished_at: s2.batch.finished_at, processed_at: s2.batch.processed_at, processed_by: s2.batch.status === 'processed' && row.status !== 'processed' ? p.user_id : null };
      try { await e.store.append(batchId, row.last_seq, fresh, patch); } catch (err) { if (err instanceof Conflict) continue; throw err; }
      const row2: BatchRow = { ...row, ...patch, processed_by: patch.processed_by ?? row.processed_by, last_seq: row.last_seq + fresh.length } as BatchRow;
      return o.respond(s2, row2, fresh[0].payload, false, all);
    }
    throw writeConflict();
    });
  }

  const openOnly = (s: BatchState) => { if (s.batch.status !== 'open') throw problem(409, s.batch.status === 'finished' ? 'batch_finished' : 'batch_processed'); };
  const findCard = (s: BatchState, id: string) => { const card = s.cards.find((x) => x.id === id); if (!card) throw problem(404, 'not_found'); return card; };

  async function cardBatch(c: Ctx, cardId: string, mode: 'read' | 'write') {
    const e = env(c);
    const batchId = await e.store.cardBatch(cardId);
    if (mode === 'write') requireScope(c, 'scan:write');
    if (!batchId) throw problem(404, 'not_found', { detail: 'No such card' });
    const got = await (mode === 'write' ? ownedBatch(c, e.store, batchId) : readableBatch(c, e.store, batchId));
    await loadFigs(c, got.row);
    return got;
  }

  // Slice 6c.4 (L-56): the held figs a scan in this batch could finish. Built from the batch OWNER's other batches only, never the
  // reader's, so a team member opening a sorter's batch sees that sorter's matches and no sorter sees another sorter's held figs.
  const figsOf = new WeakMap<Ctx, FigIndex>();
  async function loadFigs(c: Ctx, row: BatchRow) {
    const e = env(c);
    const held = (await e.store.ownerBatchesWithFinds(row.owner_user_id, 'held')).filter((b) => b.id !== row.id);
    const idx: FigIndex = { pieces: [], found: await filledSlots(c, row.owner_user_id, [row.id, ...held.map((b) => b.id)], row.id) };
    for (const b of held) idx.pieces.push(...heldPieces(reduce(b.id, await e.store.events(b.id)), e.catalog));
    figsOf.set(c, idx);
  }
  /** The slots already filled for figs held in these batches, asked of the store directly (no limit on how many newer batches there are). `skip` is read from its own state by the caller. */
  async function filledSlots(c: Ctx, owner: string, figBatchIds: string[], skip: string | null) {
    const e = env(c); const found = new Map<string, Filled>();
    for (const id of await e.store.batchesFillingFigsIn(owner, figBatchIds)) if (id !== skip) for (const [k, v] of foundPieces(reduce(id, await e.store.events(id)))) found.set(k, v);
    return found;
  }
  // Fail closed: only roles named here see batch money; sorters and any future role don't.
  const seesValue = (c: Ctx) => ['team', 'admin'].includes(principalOf(c).role);
  const includeValues = (c: Ctx) => (valid(c, 'query')?.['include[]'] ?? []).includes('values');
  const seesFigValue = (c: Ctx) => seesFigValues(principalOf(c).role); // L-40 narrowed for the minifig object only (L-54)
  // Display text uses the caller's store zone and locale, bound from the principal (card-data v2 step 5), and the request clock.
  // The store was bound once by the scanner middleware (tenant.bindStore) before the handler ran; no lookup or default here.
  const zone = (c: Ctx): DisplayCtx => ({ ...zoneOf(storeFromCtx(c)), now: env(c).now() });
  const cardOut = (c: Ctx, s: BatchState, card: Card) => cardView(s, card, env(c).catalog, { values: includeValues(c), seesValue: seesValue(c), seesFigValue: seesFigValue(c), figs: figsOf.get(c) ?? EMPTY_INDEX, zone: zone(c) });

  // ---------- me ----------
  const gate = (c: Ctx) => { const p = principalOf(c); if (!hasScope(p, 'batches:read')) throw problem(403, 'forbidden', { need: 'batches:read' }); return p; };
  // Every signed-in caller (C1): a role outside the scanner allow-list reads as `pending` with no scopes; a caller with no store or
  // an unknown store also gets no scopes (A&S #61 NO-GO item 2: screens gate on `store_known`, never on scopes); `store_known` says
  // whether the caller's store is set up. No scope needed: it is the caller's own principal, read-only.
  add(R.getMe, async (c) => {
    const p = principalOf(c);
    const scanner = isScannerRole(p.role);
    return json(c, { object: 'me', user: { id: p.user_id, name: p.name, role: scanner ? p.role : 'pending' },
      key: { id: p.key_id, mode: p.mode, scopes: scanner && storeKnown(c) ? p.scopes : [] }, store_known: storeKnown(c) });
  });

  // ---------- badges (card-data v2 step 3) ----------
  add(R.listBadges, async (c) => {
    gate(c);
    const data = badgeCatalog(seesValue(c));
    const etag = await badgeEtag(data);
    if (etagMatches(c.req.header('if-none-match'), etag)) return c.body(null, 304, { ETag: etag });
    const res = json(c, { object: 'list', name_rules_version: NAME_RULES_VERSION, data });
    res.headers.set('ETag', etag);
    return res;
  });

  // ---------- store (card-data v2 step 4) ----------
  add(R.getStore, async (c) => {
    gate(c); const s = storeFromCtx(c); // bound from the principal only, by the middleware; request values are never read
    return json(c, { object: 'store', id: s.id, name: s.name, time_zone: s.time_zone, currency: s.currency, locale: s.locale });
  });

  // ---------- batches ----------
  add(R.listBatches, async (c) => {
    const e = env(c); const p = principalOf(c); const q = valid(c, 'query');
    if (q.owner === 'all') requireScope(c, 'batches:read_all'); else if (!hasScope(p, 'batches:read')) throw problem(403, 'forbidden', { need: 'batches:read' });
    if (q.page) {
      const w = pageWindow(q.page); const owner = q.owner === 'me' ? p.user_id : undefined;
      const [rows, count] = await Promise.all([e.store.listBatches({ owner, status: q.status, ...w }), e.store.countBatches({ owner, status: q.status })]);
      const page = rows.slice(0, PAGE_SIZE).filter((row) => canRead(p, row));
      return json(c, { object: 'list', data: page.map((r) => batchView(r, seesValue(c), zone(c))), has_more: rows.length > PAGE_SIZE, next_cursor: null, count, number: q.page });
    }
    const cur = decodeCursor(q.cursor);
    const rows = await e.store.listBatches({ owner: q.owner === 'me' ? p.user_id : undefined, status: q.status, limit: q.limit,
      startingAfter: cur ? { created_at: String(cur.c), id: String(cur.i) } : null });
    const page = rows.slice(0, q.limit).filter((row) => canRead(p, row));
    const last = rows.length > q.limit ? rows[q.limit - 1] : null;
    return json(c, { object: 'list', data: page.map((r) => batchView(r, seesValue(c), zone(c))), has_more: !!last, next_cursor: last ? encodeCursor({ c: last.created_at, i: last.id }) : null });
  });

  add(R.createBatch, async (c) => {
    const e = env(c); const p = requireScope(c, 'scan:write'); const body = valid(c, 'json');
    const key = valid(c, 'header')['idempotency-key'];
    const hash = await requestHash('POST', new URL(c.req.url).pathname, body);
    const prior = await e.store.findCreateByKey(p.user_id, key);
    if (prior) {
      if (JSON.parse(prior.payload_json).request_hash !== hash) throw problem(422, 'idempotency_mismatch');
      return json(c, batchView((await e.store.getBatch(prior.batch_id))!, seesValue(c), zone(c)), 201, true);
    }
    const open = await e.store.findOpenBatch(p.user_id);
    if (open) throw problem(409, 'open_batch_exists', { batch_id: open.id, detail: 'Resume it, or finish it and start a new one.' });
    const now = e.now(); const at = nowIso(now);
    const id = newId('bat');
    const name = nextBatchName(p.name, now, await e.store.namesLike(p.user_id, nextBatchName(p.name, now, [])));
    const ev: NewEvent = { client_event_id: key, type: 'batch.created', payload: { name, condition: body.condition, note: body.note ?? '', owner_name: p.name.split(/\s+/)[0], request_hash: hash, response_status: 201 },
      user_id: p.user_id, key_id: p.key_id, request_id: c.get('request_id' as never) as string, device_id: c.req.header('x-device-id')?.slice(0, 64) ?? null, at };
    const s = reduce(id, [{ ...ev, seq: 1 }]);
    const row: BatchRow = { id, owner_user_id: p.user_id, name, condition: body.condition, status: 'open', last_seq: 1, summary_json: JSON.stringify(summaryOf(s, e.catalog)),
      created_at: at, updated_at: at, finished_at: null, processed_at: null, processed_by: null };
    try { await e.store.createBatch(row, ev); } catch (err) {
      if (!(err instanceof Conflict)) throw err; // 422 constraint_violation and real faults pass through
      const again = await e.store.findOpenBatch(p.user_id); // lost a race with another device
      if (again) throw problem(409, 'open_batch_exists', { batch_id: again.id });
      throw err;
    }
    return json(c, batchView(row, seesValue(c), zone(c)), 201);
  });

  add(R.getBatch, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param'); const q = valid(c, 'query');
    const { row } = await readableBatch(c, e.store, batch_id);
    const out: Record<string, unknown> = batchView(row, seesValue(c), zone(c));
    const exp: string[] = q['expand[]'] ?? [];
    if (exp.length) {
      const s = reduce(batch_id, await e.store.events(batch_id));
      if (exp.includes('drawers')) out.drawers = drawerViews(s);
      if (exp.includes('cards')) { await loadFigs(c, row); out.cards = orderedCards(s).map((card) => cardOut(c, s, card)); }
    }
    return json(c, out);
  });

  add(R.updateBatch, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param'); const body = valid(c, 'json');
    await ownedBatch(c, e.store, batch_id);
    return write(c, batch_id, { body, status: 200,
      run: (s) => {
        if (s.batch.status === 'processed') throw problem(409, 'batch_processed');
        const d: Draft[] = [];
        if (body.name !== undefined) d.push({ type: 'batch.renamed', payload: { name: body.name.trim() } });
        if (body.note !== undefined) d.push({ type: 'batch.noted', payload: { note: body.note } });
        return d;
      },
      respond: (_s, row, _f, replay) => json(c, batchView(row, seesValue(c), zone(c)), 200, replay) });
  });

  add(R.finishBatch, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param');
    await ownedBatch(c, e.store, batch_id);
    return write(c, batch_id, { status: 200,
      run: (s) => {
        openOnly(s);
        if (!s.cards.length) throw problem(409, 'no_cards');
        const k = counts(s, e.catalog);
        if (k.undecided > 0) throw problem(409, 'cards_undecided', { count: k.undecided, first_card_id: firstUndecided(s)!.id, detail: `${k.undecided} card(s) still need Approve, Drop, Set aside or Unknown.` });
        return [{ type: 'batch.finished', payload: {} }];
      },
      respond: (s, row, _f, replay) => json(c, finishSummary(s, e.catalog, row, seesValue(c), zone(c)), 200, replay) });
  });

  add(R.reopenBatch, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param');
    const { p } = await ownedBatch(c, e.store, batch_id);
    const open = await e.store.findOpenBatch(p.user_id);
    return write(c, batch_id, { status: 200,
      run: (s) => {
        if (s.batch.status === 'open') throw problem(409, 'not_finished');
        if (s.batch.status === 'processed') throw problem(409, 'batch_processed');
        if (open && open.id !== batch_id) throw problem(409, 'open_batch_exists', { batch_id: open.id });
        return [{ type: 'batch.reopened', payload: {} }];
      },
      respond: (_s, row, _f, replay) => json(c, batchView(row, seesValue(c), zone(c)), 200, replay) });
  });

  add(R.markBatchProcessed, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param');
    await scopedBatch(c, e.store, batch_id, 'batches:process');
    return write(c, batch_id, { status: 200,
      run: (s) => {
        if (s.batch.status === 'open') throw problem(409, 'not_finished');
        if (s.batch.status === 'processed') throw problem(409, 'batch_processed');
        return [{ type: 'batch.processed', payload: {} }];
      },
      respond: (_s, row, _f, replay) => json(c, batchView(row, seesValue(c), zone(c)), 200, replay) });
  });

  // ---------- sync ----------
  add(R.listBatchEvents, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param'); const q = valid(c, 'query');
    const { row } = await readableBatch(c, e.store, batch_id);
    const cur = decodeCursor(q.cursor);
    const after = Math.max(q.after_seq, cur ? Number(cur.s) || 0 : 0);
    const w = q.page ? pageWindow(q.page) : { offset: 0, limit: q.limit };
    const [evs, count] = await Promise.all([e.store.events(batch_id, after, w.limit + 1, w.offset), q.page ? e.store.countEvents(batch_id, after) : Promise.resolve(undefined)]);
    const page = evs.slice(0, w.limit);
    const more = evs.length > w.limit;
    return json(c, { object: 'list', data: page.map((x) => ({ id: `evt_${batch_id.slice(4)}${String(x.seq).padStart(6, '0')}`, seq: x.seq, type: x.type,
      payload: stripInternal(x.payload, seesValue(c)), user_id: x.user_id, key_id: x.key_id ?? null, device_id: x.device_id, at: x.at })),
      last_seq: row.last_seq, has_more: more, next_cursor: more ? encodeCursor({ s: page[page.length - 1].seq }) : null, ...(q.page ? { count, number: q.page } : {}) });
  });

  add(R.appendBatchEvents, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param'); const body = valid(c, 'json'); const p = principalOf(c);
    await ownedBatch(c, e.store, batch_id);
    return serial(batch_id, async () => {
    for (let attempt = 0; attempt < e.attempts; attempt++) {
      if (attempt) await backoff(attempt);
      const row = (await e.store.getBatch(batch_id))!;
      const events = await e.store.events(batch_id);
      const known = new Map(events.map((x) => [x.client_event_id, x.seq]));
      let s = reduce(batch_id, events);
      const acks: { client_event_id: string; seq: number; replayed: boolean }[] = []; const rejected: { client_event_id: string; reason: RejectReason }[] = [];
      const fresh: NewEvent[] = []; const at = nowIso(e.now());
      const all = [...events];
      for (const ev of body.events) {
        if (known.has(ev.client_event_id)) { acks.push({ client_event_id: ev.client_event_id, seq: known.get(ev.client_event_id)!, replayed: true }); continue; }
        const payload = stripInternal(ev.payload as Record<string, any>, true);
        if (JSON.stringify(payload).length > 7000) { rejected.push({ client_event_id: ev.client_event_id, reason: 'payload_too_large' }); continue; }
        if (row.last_seq + fresh.length + 1 > e.maxEvents) { rejected.push({ client_event_id: ev.client_event_id, reason: 'batch_event_limit' }); continue; }
        const why = CLIENT_EVENT_TYPES.has(ev.type) || ['batch.created', 'batch.finished', 'batch.reopened', 'batch.exported', 'batch.processed', 'card.added', 'card.updated'].includes(ev.type) ? rejectReason(s, { type: ev.type, payload }, e.catalog) : 'unknown_event_type';
        if (why) { rejected.push({ client_event_id: ev.client_event_id, reason: why }); continue; }
        if (DRAWER_EVENTS.has(ev.type)) payload.drawer_key = DRAWER_KEY_VERSION; // stored as sent; only the server sets the marker
        if (ev.type === 'card.decided' && payload.state === 'set_aside') {
          const card = s.cards.find((x) => x.id === payload.card_id);
          const kind = card ? wantedKind(card, e.catalog) : null;
          if (kind) payload.wanted = kind; // recorded from the catalog; a device cannot send this (L-55)
        }
        const seq = row.last_seq + fresh.length + 1;
        const ne: NewEvent = { client_event_id: ev.client_event_id, type: ev.type, payload, user_id: p.user_id, key_id: p.key_id, request_id: c.get('request_id' as never) as string, device_id: ev.device_id ?? null, at };
        fresh.push(ne); all.push({ ...ne, seq }); known.set(ev.client_event_id, seq);
        s = reduce(batch_id, all);
        acks.push({ client_event_id: ev.client_event_id, seq, replayed: false });
      }
      if (fresh.length) {
        const patch = { summary_json: JSON.stringify(summaryOf(s, e.catalog)), status: s.batch.status, name: s.batch.name, updated_at: at, finished_at: s.batch.finished_at, processed_at: s.batch.processed_at };
        try { await e.store.append(batch_id, row.last_seq, fresh, patch); } catch (err) { if (err instanceof Conflict) continue; throw err; }
      }
      return json(c, { acks, rejected, last_seq: row.last_seq + fresh.length });
    }
    throw writeConflict();
    });
  });

  // ---------- drawers ----------
  add(R.listDrawers, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param'); const q = valid(c, 'query');
    await readableBatch(c, e.store, batch_id);
    const all = drawerViews(reduce(batch_id, await e.store.events(batch_id)));
    if (q.page) { const w = pageWindow(q.page); return json(c, { object: 'list', data: all.slice(w.offset, w.offset + w.limit), has_more: w.offset + w.limit < all.length, next_cursor: null, count: all.length, number: q.page }); }
    const start = Number(decodeCursor(q.cursor)?.o ?? 0);
    const page = all.slice(start, start + q.limit);
    const more = start + q.limit < all.length;
    return json(c, { object: 'list', data: page, has_more: more, next_cursor: more ? encodeCursor({ o: start + q.limit }) : null });
  });

  add(R.openDrawer, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param'); const body = valid(c, 'json');
    await ownedBatch(c, e.store, batch_id);
    const code = checkedDrawerKey(body.code, 'json.code');
    return write(c, batch_id, { body, status: (s) => (s.drawers.some((d) => d.code === code) ? 200 : 201),
      run: (s) => { openOnly(s); return [{ type: 'drawer.opened', payload: { code: body.code } }]; },
      respond: (s, _row, f, replay) => json(c, drawerViews(s).find((d) => d.code === code), f.response_status, replay) });
  });

  // ---------- photos ----------
  add(R.recordPhoto, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param'); const body = valid(c, 'json');
    await ownedBatch(c, e.store, batch_id);
    const asked = body.drawer_code !== undefined ? checkedDrawerKey(body.drawer_code, 'json.drawer_code') : null;
    return write(c, batch_id, { body, status: 201,
      run: (s) => {
        openOnly(s);
        const drawer = asked ?? s.current_drawer;
        if (!drawer || !s.drawers.some((d) => d.code === drawer)) throw problem(409, 'no_drawer_open', { detail: 'Scan the drawer label before taking photos.' });
        return [{ type: 'photo.taken', payload: { photo_id: newId('pho'), drawer_code: drawer, boxes: body.boxes } }];
      },
      respond: (s, _r, f, replay) => { const ph = s.photos.find((x) => x.id === f.photo_id)!; return json(c, { id: ph.id, object: 'photo', number: ph.number, drawer_code: ph.drawer, boxes: ph.boxes }, 201, replay); } });
  });

  // ---------- cards ----------
  add(R.listCards, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param'); const q = valid(c, 'query');
    const { row } = await readableBatch(c, e.store, batch_id);
    await loadFigs(c, row);
    const s = reduce(batch_id, await e.store.events(batch_id));
    const drawer = q.drawer !== undefined ? checkedDrawerKey(q.drawer, 'query.drawer') : undefined; // invalid → 400, not an empty list (A&S PR52 L1)
    let list = orderedCards(s).filter((card) => {
      const st = cardState(card);
      if (q.state === 'undecided' && !isUndecided(card)) return false;
      if (q.state === 'decided' && isUndecided(card)) return false;
      if (q.state && !['undecided', 'decided'].includes(q.state) && st !== q.state) return false;
      return drawer === undefined || card.drawer === drawer;
    });
    const count = list.length;
    const cur = q.page ? null : decodeCursor(q.cursor);
    if (cur) { const i = list.findIndex((x) => x.id === cur.i); list = i >= 0 ? list.slice(i + 1) : []; }
    const w = q.page ? pageWindow(q.page) : { offset: 0, limit: q.limit };
    const page = list.slice(w.offset, w.offset + w.limit);
    const more = list.length > w.offset + w.limit;
    return json(c, { object: 'list', name_rules_version: NAME_RULES_VERSION, data: page.map((card) => cardOut(c, s, card)), has_more: more, next_cursor: more && !q.page ? encodeCursor({ i: page[page.length - 1].id }) : null, ...(q.page ? { count, number: q.page } : {}),
      values: valuesStatus({ values: includeValues(c), seesValue: seesValue(c) }) });
  });

  function identifyFrom(res: RecognizerResult, cat: Catalog): Identify {
    if (res.status === 'ok') return { status: 'ok', source: 'recognizer', candidates: res.candidates.map(({ category: _category, ...x }) => { const no = cat.mainNumber(x.part_no); return { ...x, part_no: no, name: x.name || cat.part(no)?.name || '' }; }) };
    if (res.status === 'none') return { status: 'none' };
    const code = res.kind === 'busy' ? 'id_service_busy' : res.kind === 'timeout' ? 'id_service_timeout' : 'id_service_error';
    return { status: 'error', error_code: code, ...(res.retry_after_s !== undefined ? { retry_after_s: res.retry_after_s } : {}) };
  }
  function identifyProblem(card: Card) {
    const code = card.identify.error_code ?? 'id_service_error';
    const status = code === 'id_service_busy' ? 429 : code === 'id_service_timeout' ? 504 : 502;
    const ra = card.identify.retry_after_s ?? 30;
    return problem(status, code, { card_id: card.id, ...(status === 429 ? { retry_after_s: ra } : {}), detail: 'The card is saved; use Retry when ready.' }, status === 429 ? { 'Retry-After': String(ra) } : {});
  }
  async function cropFrom(c: Ctx): Promise<File> {
    const form = valid(c, 'form');
    const crop = form.crop as File;
    if (crop.size > MAX_CROP) throw problem(413, 'crop_too_large', { detail: `Crops must be 300 KB or smaller (this one is ${Math.ceil(crop.size / 1024)} KB).` });
    if (crop.size === 0) throw problem(400, 'invalid_request', { errors: [{ field: 'form.crop', message: 'Empty file' }] });
    const size = jpegSize(new Uint8Array(await crop.slice(0, 64 * 1024).arrayBuffer()));
    if (!size) throw problem(400, 'invalid_request', { errors: [{ field: 'form.crop', message: 'A crop must be a JPEG image' }] });
    if (Math.max(size.w, size.h) > CROP_MAX_PX) throw problem(413, 'crop_too_large', { detail: `Crops must be ${CROP_MAX_PX} px or smaller on the long side (this one is ${size.w} x ${size.h}).` });
    return crop;
  }
  /**
   * One naming per (caller, Idempotency-Key, crop). A retry of the same request (for example after 409 write_conflict) reuses
   * the stored result and never calls the recognizer or spends a slot again. New calls reserve a slot first (G2).
   */
  async function nameOnce(c: Ctx, p: Principal, key: string, cropSha256: string, call: () => Promise<RecognizerResult>, figCard?: string): Promise<RecognizerResult> {
    const e = env(c);
    // Stored slot keys have two disjoint namespaces: fig:<card>:<hash> (As-fig, the card guard reads these) and nm:<hash> (everything else).
    // A client key may contain ':' and be 128 long, so it is never stored as sent: it can't look like a fig row, and the prefix can't overflow the column.
    const hash = (await sha256Hex(new TextEncoder().encode(key) as Uint8Array<ArrayBuffer>)).slice(0, 32);
    key = figCard ? `fig:${figCard}:${hash}` : `nm:${hash}`;
    const cached = await e.store.cachedIdentify(p.user_id, key, cropSha256);
    if (cached) return JSON.parse(cached) as RecognizerResult;
    const slot = await rateCap(c, p, key, cropSha256, figCard);
    // A fig row with no answer blocks its card, so a recognizer that throws still has to leave an answer behind.
    const res = figCard ? await call().catch(async (err) => { await e.store.saveIdentifyResult(slot, JSON.stringify({ status: 'error', kind: 'error' })); throw err; }) : await call();
    if (res.status === 'error') c.set('naming' as never, { upstream_status: res.upstream_status, error_class: res.error_class } as never);
    await e.store.saveIdentifyResult(slot, JSON.stringify(res));
    return res;
  }
  async function purgeRateRows(c: Ctx) {
    const e = env(c);
    if (Math.random() >= e.purgeChance) return;
    await e.store.purgeIdentifyCalls(nowIso(new Date(e.now().getTime() - ID_LIMITS.rateRowRetentionDays * 86_400_000)));
  }
  async function rateCap(c: Ctx, p: Principal, key: string, cropSha256: string, figCard?: string): Promise<number> {
    const e = env(c); const now = e.now();
    const hook = await (e.rateLimit ?? allowAll).check(`${p.user_id}:${p.key_id ?? '-'}`, 'scanner.identify');
    if (!hook.ok) throw problem(429, 'rate_limited', { retry_after_s: hook.retry_after_s, detail: 'Too many naming requests from this caller.' }, { 'Retry-After': String(hook.retry_after_s) });
    const minuteAgo = nowIso(new Date(now.getTime() - 60_000)); const hourAgo = nowIso(new Date(now.getTime() - 3600_000));
    const ok = await e.store.reserveIdentify({ user: p.user_id, at: nowIso(now), requestId: c.get('request_id' as never) as string, minuteAgo, hourAgo,
      perMinute: e.perMinute, perHour: e.limit, globalPerMinute: e.globalPerMinute, globalPerHour: e.globalPerHour, idempotencyKey: key, cropSha256, figCard });
    if (ok === null && figCard) {
      const held = await e.store.figHeld(p.user_id, figCard, nowIso(now));
      if (held === 'in_flight') throw problem(409, 'fig_in_flight', { retry_after_s: 3, detail: 'A minifig search for this card is already running. Wait a moment, then tap again.' }, { 'Retry-After': '3' });
      if (held === 'answered') throw figRefused();
    }
    if (ok !== null) { await purgeRateRows(c); return ok; } // slot reserved before the call; it stays counted even if the call or the write fails
    const windows = [
      { limit: 'minute', user: p.user_id, since: minuteAgo, ms: 60_000, cap: e.perMinute, detail: `${e.perMinute} namings per minute per person.` },
      { limit: 'hourly', user: p.user_id, since: hourAgo, ms: 3600_000, cap: e.limit, detail: `${e.limit} namings per hour per person.` },
      { limit: 'global_minute', user: null, since: minuteAgo, ms: 60_000, cap: e.globalPerMinute, detail: 'The shared naming limit for everyone is reached; try again shortly.' },
      { limit: 'global_hourly', user: null, since: hourAgo, ms: 3600_000, cap: e.globalPerHour, detail: 'The shared hourly naming limit for everyone is reached.' },
    ] as const;
    for (const w of windows) {
      const { n, oldest } = await e.store.identifyWindow(w.user, w.since);
      if (n >= w.cap) {
        const wait = Math.max(1, Math.ceil(((oldest ? Date.parse(oldest) : now.getTime()) + w.ms - now.getTime()) / 1000));
        throw problem(429, 'rate_limited', { limit: w.limit, retry_after_s: wait, detail: w.detail }, { 'Retry-After': String(wait) });
      }
    }
    throw problem(429, 'rate_limited', { retry_after_s: 1, detail: 'Naming limit reached; try again.' }, { 'Retry-After': '1' });
  }
  /** G8 before spending a recognizer call: refuse early when the batch is full. */
  const roomFor = (c: Ctx, s: BatchState, n: number) => {
    const max = env(c).maxEvents;
    if (s.last_seq + n > max) throw problem(409, 'batch_event_limit', { limit: max, detail: `A batch holds at most ${max} events.` });
  };
  const recognizerReady = (c: Ctx) => {
    if ((env(c).recognizer as { notConfigured?: boolean }).notConfigured) throw problem(503, 'recognizer_not_configured', { detail: 'Part naming is not switched on in this environment.' });
  };

  add(R.createCard, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param');
    const { p, row } = await ownedBatch(c, e.store, batch_id);
    await loadFigs(c, row);
    const crop = await cropFrom(c);
    let meta: any;
    try { meta = JSON.parse(valid(c, 'form').meta); } catch { throw problem(400, 'invalid_request', { errors: [{ field: 'form.meta', message: 'meta must be JSON text' }] }); }
    const { CardMeta } = await import('./schemas');
    const m = CardMeta.safeParse(meta);
    if (!m.success) throw problem(400, 'invalid_request', { errors: m.error.issues.map((i) => ({ field: ['form', 'meta', ...i.path].join('.'), message: i.message })) });
    const key = valid(c, 'header')['idempotency-key'];
    const body = { meta: m.data, crop_sha256: await (await import('../platform/ids')).sha256Hex(await crop.arrayBuffer()) };
    // Pre-checks before spending a recognizer call. Replays never call the recognizer again.
    const pre = reduce(batch_id, await e.store.events(batch_id));
    const asked = m.data.drawer_code !== undefined ? checkedDrawerKey(m.data.drawer_code, 'form.meta.drawer_code') : null;
    const drawerOf = (s: BatchState) => {
      openOnly(s);
      const photo = m.data.photo_id ? s.photos.find((x) => x.id === m.data.photo_id) : undefined;
      if (m.data.photo_id && !photo) throw problem(400, 'invalid_request', { errors: [{ field: 'form.meta.photo_id', message: 'No such photo in this batch' }] });
      if (photo && m.data.box !== undefined && m.data.box > photo.boxes) throw problem(400, 'invalid_request', { errors: [{ field: 'form.meta.box', message: `Photo ${photo.number} has ${photo.boxes} boxes` }] });
      const drawer = asked ?? photo?.drawer ?? s.current_drawer;
      if (!drawer || !s.drawers.some((d) => d.code === drawer)) throw problem(409, 'no_drawer_open');
      return drawer;
    };
    const already = (await e.store.events(batch_id)).some((x) => x.client_event_id === key);
    let ident: Identify | null = null;
    let kind: 'part' | 'fig' = m.data.kind === 'fig' ? 'fig' : 'part';
    if (!already) {
      drawerOf(pre); roomFor(c, pre, 1); recognizerReady(c);
      const named = async (idKey: string, ask: 'part' | 'fig') => {
        const raw = await nameOnce(c, p, idKey, body.crop_sha256, () => e.recognizer.identify(crop, { kind: ask }));
        return { raw, id: identifyFrom(raw, e.catalog) };
      };
      const first = await named(key, kind); ident = first.id;
      // One minifig search on this same crop, then stop. Never a third call, never parts again, never after a parts error.
      //  - L-49: parts found nothing useful (none, or top under 0.30).
      //  - L-52: the top part is a minifig component (torso, legs, head ...), which a drawn box around a whole figure often returns.
      const weak = kind === 'part' && partsWorthAFigSearch(ident);
      const component = kind === 'part' && !weak && topIsMinifigComponent(first.raw);
      if (weak || component) {
        try {
          const fig = (await named(`${key.slice(0, 124)}:fig`, 'fig')).id;
          if (component) {
            // Loose pieces stay parts (L-52): the fig must clear the cutoff and beat the part (or the crop must fit a whole fig). The parts answer rides along, hidden.
            if (componentFigChoice(ident, fig, jpegSize(new Uint8Array(await crop.slice(0, 64 * 1024).arrayBuffer()))) === 'fig') { ident = { ...fig, parts: ident.candidates!.slice(0, 3) }; kind = 'fig'; }
          } else if (fig.status === 'error') { if (ident.status !== 'ok') { ident = fig; kind = 'fig'; } } // a weak part stays (check by hand)
          else if (figClearsCutoff(fig)) { ident = fig; kind = 'fig'; }
          else ident = { status: 'none' };
        } catch (err) {
          // The cap runs before the outside call. When it is full, the parts answer stands and no second call goes out.
          if (!(err instanceof ApiError) || err.code !== 'rate_limited') throw err;
        }
      }
    }
    return write(c, batch_id, { body, status: () => (ident?.status === 'error' ? identifyProblem({ identify: ident } as Card).status : 201),
      run: (s) => [{ type: 'card.added', payload: { card_id: newId('crd'), photo_id: m.data.photo_id ?? null, box: m.data.box ?? null, drawer_code: drawerOf(s), kind, identify: ident, identify_call: 1, ...(m.data.color_guess ? { color_guess: stampGuess(m.data.color_guess) } : {}) } }],
      respond: (s, _r, f, replay) => {
        const card = findCard(s, f.card_id);
        if (f.response_status >= 400 && cardState(card) === 'error') throw identifyProblem(card);
        return json(c, cardOut(c, s, card), 201, replay);
      } });
  });

  add(R.getCard, async (c) => {
    const e = env(c); const { card_id } = valid(c, 'param');
    const { row } = await cardBatch(c, card_id, 'read');
    const s = reduce(row.id, await e.store.events(row.id));
    return json(c, cardOut(c, s, findCard(s, card_id)));
  });

  add(R.updateCard, async (c) => {
    const e = env(c); const { card_id } = valid(c, 'param'); const body = valid(c, 'json');
    const { row } = await cardBatch(c, card_id, 'write');
    return write(c, row.id, { body, status: 200,
      run: (s, _row, events) => {
        openOnly(s);
        const card = findCard(s, card_id);
        if (!isUndecided(card)) throw problem(409, 'card_decided');
        const d: Draft[] = []; let tmp = card;
        const step = (field: string, to: unknown, extra: Record<string, unknown> = {}) => {
          const ev: Draft = { type: 'card.edited', payload: { card_id, field, from: (tmp as any)[field === 'part_no' ? 'override' : field] ?? null, to, ...extra } };
          d.push(ev);
          tmp = reduce(row.id, [...events, ...d.map((x, i) => ({ ...x, seq: 1e9 + i, user_id: '', device_id: null, at: card.updated_at }))]).cards.find((x) => x.id === card_id)!;
        };
        if (body.part_no !== undefined) {
          const no = e.catalog.mainNumber(body.part_no); const cp = e.catalog.part(no);
          step('part_no', no, { name: cp?.name ?? '', item_type: cp?.pieces?.length ? 'M' : 'P' });
        }
        if (body.pick !== undefined) {
          if (!card.identify.candidates?.[body.pick]) throw problem(400, 'invalid_request', { errors: [{ field: 'json.pick', message: 'No such candidate' }] });
          step('pick', body.pick);
        }
        if (body.color_id !== undefined) {
          if (!validColor(tmp, body.color_id, e.catalog)) throw problem(400, 'invalid_request', { errors: [{ field: 'json.color_id', message: chosen(tmp) ? 'That color does not exist for this part' : 'Pick the part first' }] });
          step('color_id', body.color_id);
        }
        if (body.qty !== undefined) step('qty', body.qty);
        if (body.note !== undefined) step('note', body.note);
        return d;
      },
      respond: (s, _r, _f, replay) => json(c, cardOut(c, s, findCard(s, card_id)), 200, replay) });
  });

  add(R.retryIdentify, async (c) => {
    const e = env(c); const { card_id } = valid(c, 'param');
    const { row, p } = await cardBatch(c, card_id, 'write');
    const crop = await cropFrom(c);
    const key = valid(c, 'header')['idempotency-key'];
    const body = { crop_sha256: await (await import('../platform/ids')).sha256Hex(await crop.arrayBuffer()) };
    const events = await e.store.events(row.id);
    let ident: Identify | null = null;
    if (!events.some((x) => x.client_event_id === key)) {
      const s = reduce(row.id, events); openOnly(s);
      const card = findCard(s, card_id);
      if (!['error', 'identifying'].includes(cardState(card))) throw problem(409, 'retry_not_needed');
      roomFor(c, s, 1);
      recognizerReady(c);
      ident = identifyFrom(await nameOnce(c, p, key, body.crop_sha256, () => e.recognizer.identify(crop, { kind: card.kind })), e.catalog);
    }
    return write(c, row.id, { body, status: () => (ident?.status === 'error' ? identifyProblem({ identify: ident } as Card).status : 200),
      run: (s) => { openOnly(s); findCard(s, card_id); return [{ type: 'card.updated', payload: { card_id, identify: ident, identify_call: 1 } }]; },
      respond: (s, _r, f, replay) => {
        const card = findCard(s, card_id);
        if (f.response_status >= 400 && cardState(card) === 'error') throw identifyProblem(card);
        return json(c, cardOut(c, s, card), 200, replay);
      } });
  });

  // One minifig try per card. The check and the in-flight mark happen in the batch queue before any slot or recognizer call, so
  // parallel taps with different keys are one slot and one call and the rest are 409. The check runs again in the queue before the
  // write, so an Approve that lands while the search is out wins and the card stays an approved part.
  const figTryOk = (card: Card) => !(card.parent_card_id || card.fig_tried || !isUndecided(card) || !['no_match', 'pending', 'check_by_hand'].includes(cardState(card)) || itemType(card) === 'M');
  const figRefused = () => problem(409, 'decision_not_allowed', { detail: 'Only a part or a no-match card can be named as a minifig, once.' });
  add(R.nameAsFig, async (c) => {
    const e = env(c); const { card_id } = valid(c, 'param');
    const { row, p } = await cardBatch(c, card_id, 'write');
    const crop = await cropFrom(c);
    const key = valid(c, 'header')['idempotency-key'];
    const body = { crop_sha256: await sha256Hex(await crop.arrayBuffer()) };
    let ident: Identify | null = null;
    const fresh = await serial(row.id, async () => {
      const events = await e.store.events(row.id);
      if (events.some((x) => x.client_event_id === key)) return false;
      const s = reduce(row.id, events); openOnly(s);
      const card = findCard(s, card_id);
      if (!figTryOk(card)) throw figRefused();
      roomFor(c, s, 1); recognizerReady(c);
      return true;
    });
    if (fresh) {
      ident = identifyFrom(await nameOnce(c, p, key, body.crop_sha256, () => e.recognizer.identify(crop, { kind: 'fig' }), card_id), e.catalog);
      // A recognizer error is a real error and the card is left exactly as it was. The slot is spent either way.
      if (ident.status === 'error') throw identifyProblem({ id: card_id, identify: ident } as Card);
    }
    // Only a minifig answer (clears L-10, or a check-by-hand fig) turns the card into a fig card. Anything else leaves the part,
    // its candidates and its state alone and only records that the one try is used.
    const isFig = ident?.status === 'ok' && ident.candidates?.[0]?.item_type === 'M';
    return await write(c, row.id, { body, status: 200,
      run: (s) => {
        openOnly(s);
        if (!figTryOk(findCard(s, card_id))) throw figRefused();
        return [{ type: 'card.updated', payload: isFig ? { card_id, identify: ident, kind: 'fig', identify_call: 1 } : { card_id, fig_tried: true, identify_call: 1 } }];
      },
      respond: (s, _r, _f, replay) => json(c, cardOut(c, s, findCard(s, card_id)), 200, replay) });
  });

  add(R.decideCard, async (c) => {
    const e = env(c); const { card_id } = valid(c, 'param'); const body = valid(c, 'json');
    const { row } = await cardBatch(c, card_id, 'write');
    return write(c, row.id, { body, status: 200,
      run: (s) => {
        openOnly(s);
        const card = findCard(s, card_id); const allowed = allowedDecisions(card, e.catalog);
        if (!(allowed as string[]).includes(body.state)) throw problem(409, 'decision_not_allowed', { card_id, detail: allowed.length ? `Allowed now: ${allowed.join(', ')}.` : 'This card is already decided; reopen it first.' });
        const kind = body.state === 'set_aside' ? wantedKind(card, e.catalog) : null;
        return [{ type: 'card.decided', payload: kind ? { card_id, state: body.state, wanted: kind } : { card_id, state: body.state } }];
      },
      respond: (s, _r, _f, replay) => json(c, cardOut(c, s, findCard(s, card_id)), 200, replay) });
  });

  add(R.reopenCard, async (c) => {
    const e = env(c); const { card_id } = valid(c, 'param');
    const { row } = await cardBatch(c, card_id, 'write');
    return write(c, row.id, { status: 200,
      run: (s) => {
        openOnly(s);
        const card = findCard(s, card_id);
        if (isUndecided(card)) throw problem(409, 'decision_not_allowed', { card_id, detail: 'This card is not decided.' });
        if (card.decision === 'parted_out') throw problem(409, 'decision_not_allowed', { card_id, detail: 'Use Undo part out to put this fig back together.' });
        return [{ type: 'card.reopened', payload: { card_id } }];
      },
      respond: (s, _r, _f, replay) => json(c, cardOut(c, s, findCard(s, card_id)), 200, replay) });
  });

  add(R.partOutFig, async (c) => {
    const e = env(c); const { card_id } = valid(c, 'param'); const body = (valid(c, 'json') ?? {}) as { pieces?: { part_no: string; color_id: number; qty?: number; name?: string }[] };
    const { row } = await cardBatch(c, card_id, 'write');
    return write(c, row.id, { body, status: 201,
      run: (s) => {
        openOnly(s);
        const fig = findCard(s, card_id); const pick = chosen(fig);
        if (itemType(fig) !== 'M' || !pick) throw problem(409, 'not_a_minifig', { card_id });
        if (!isUndecided(fig)) throw problem(409, 'decision_not_allowed', { card_id, detail: 'Reopen the fig first.' });
        const pieces = body.pieces ?? e.catalog.figPieces(pick.part_no);
        if (!pieces.length) throw problem(400, 'invalid_request', { errors: [{ field: 'json.pieces', message: 'This fig has no known pieces; send them' }] });
        const d: Draft[] = pieces.map((pc) => {
          const no = e.catalog.mainNumber(pc.part_no);
          return { type: 'card.added', payload: { card_id: newId('crd'), parent_card_id: card_id, photo_id: fig.photo_id, box: fig.box, drawer_code: fig.drawer, kind: 'part',
            qty: pc.qty ?? 1, color_id: pc.color_id, identify: { status: 'ok', source: 'part_out', candidates: [{ part_no: no, name: ('name' in pc && pc.name) || e.catalog.part(no)?.name || '', item_type: 'P', score: 1 }] } } };
        });
        d.push({ type: 'card.decided', payload: { card_id, state: 'parted_out' } });
        return [d[d.length - 1], ...d.slice(0, -1)]; // the fig's decision first so the request hash rides on it
      },
      respond: (s, _r, _f, replay) => {
        const fig = findCard(s, card_id);
        return json(c, { object: 'part_out', fig: cardOut(c, s, fig), pieces: orderedCards(s).filter((x) => x.parent_card_id === card_id).map((x) => cardOut(c, s, x)) }, 201, replay);
      } });
  });

  add(R.undoPartOut, async (c) => {
    const { card_id } = valid(c, 'param'); const key = valid(c, 'header')['idempotency-key'] as string;
    const { row } = await cardBatch(c, card_id, 'write');
    return write(c, row.id, { status: 200,
      run: (s) => {
        openOnly(s);
        const fig = findCard(s, card_id);
        if (itemType(fig) !== 'M') throw problem(409, 'not_a_minifig', { card_id });
        if (fig.decision !== 'parted_out') throw problem(409, 'decision_not_allowed', { card_id, detail: 'This fig is not parted out.' });
        const pieces = s.cards.filter((x) => x.parent_card_id === card_id);
        const decided = pieces.filter((x) => !isUndecided(x));
        if (decided.length) throw problem(409, 'pieces_decided', { card_id, decided: decided.length, total: pieces.length, first_card_id: decided[0].id,
          detail: `Some of this fig's pieces are already decided (${decided.length} of ${pieces.length} pieces). Reopen them first, then undo.` });
        return [{ type: 'card.reopened', payload: { card_id, undo_part_out: true } },
          ...pieces.map((x) => ({ type: 'card.updated', payload: { card_id: x.id, voided: true, void_reason: 'part_out_undone' } }))];
      },
      respond: (s, _r, _f, replay, events) => {
        // The voids are written in the same append, right after the fig's event (which carries this key).
        const at = events.findIndex((x) => x.client_event_id === key); const removed: string[] = [];
        for (const x of events.slice(at + 1)) { if (x.type !== 'card.updated' || x.payload.void_reason !== 'part_out_undone') break; removed.push(x.payload.card_id); }
        return json(c, { object: 'part_out_undone', fig: cardOut(c, s, findCard(s, card_id)), removed_card_ids: removed }, 200, replay);
      } });
  });

  add(R.holdFig, async (c) => {
    const e = env(c); const { card_id } = valid(c, 'param'); const body = valid(c, 'json');
    const { row } = await cardBatch(c, card_id, 'write');
    return write(c, row.id, { body, status: 200,
      run: (s) => {
        openOnly(s);
        const fig = findCard(s, card_id);
        if (itemType(fig) !== 'M') throw problem(409, 'not_a_minifig', { card_id });
        if (!isUndecided(fig)) throw problem(409, 'decision_not_allowed', { card_id, detail: 'Reopen the fig first.' });
        if (!body.missing) return [{ type: 'card.decided', payload: { card_id, state: 'set_aside', held: true, hold_reason: body.reason } }];
        const known = e.catalog.figPieces(chosen(fig)!.part_no);
        const seen = new Set<string>();
        const missing = (body.missing as { part_no: string; color_id: number; qty: number }[]).map((m, i) => {
          const no = e.catalog.mainNumber(m.part_no); const k = `${no}|${m.color_id}`;
          const piece = known.find((x) => e.catalog.mainNumber(x.part_no) === no && x.color_id === m.color_id);
          if (!piece || seen.has(k) || m.qty > (piece.qty ?? 1)) throw problem(400, 'invalid_request', { errors: [{ field: `json.missing.${i}`, message: piece && !seen.has(k) ? 'More than this fig has' : 'Not a piece of this fig' }] });
          seen.add(k);
          return { part_no: no, color_id: m.color_id, qty: m.qty };
        });
        return [{ type: 'card.decided', payload: { card_id, state: 'set_aside', held: true, hold_reason: body.reason, missing } }];
      },
      respond: (s, _r, _f, replay) => json(c, cardOut(c, s, findCard(s, card_id)), 200, replay) });
  });

  // Slice 6c.4 (L-56). Writes only this piece's batch; the fig's batch is read for the re-check and never changed.
  add(R.useForFig, async (c) => {
    const e = env(c); const { card_id } = valid(c, 'param'); const body = valid(c, 'json');
    const { row } = await cardBatch(c, card_id, 'write');
    const noMatch = () => problem(409, 'no_fig_match', { card_id, detail: 'This piece no longer matches that held fig.' });
    return write(c, row.id, { body, status: 200,
      run: (s) => {
        openOnly(s);
        const card = findCard(s, card_id);
        // An open order comes first: the piece goes to the order, and the sorter is not told why (A&S #43 I1).
        if (!allowedDecisions(card, e.catalog).includes('set_aside') || wantedKind(card, e.catalog) === 'order') throw problem(409, 'decision_not_allowed', { card_id });
        const idx = figsOf.get(c) ?? EMPTY_INDEX;
        const m = figMatch(s, card, e.catalog, { pieces: idx.pieces.filter((x) => x.fig_card_id === body.fig_card_id && x.fig_batch_id === body.fig_batch_id), found: idx.found });
        if (!m || m.fig_card_id !== body.fig_card_id || m.fig_batch_id !== body.fig_batch_id) throw noMatch();
        return [{ type: 'card.decided', payload: { card_id, state: 'set_aside', completes: { batch_id: m.fig_batch_id, card_id: m.fig_card_id, part_no: m.part_no, color_id: m.color_id,
          fig_name: m.fig_name, batch_name: m.batch_name, drawer_code: m.drawer_code } } }];
      },
      respond: (s, _r, _f, replay) => json(c, cardOut(c, s, findCard(s, card_id)), 200, replay) });
  });

  add(R.needHelp, async (c) => {
    const e = env(c); const { card_id } = valid(c, 'param'); const body = valid(c, 'json');
    const { row } = await cardBatch(c, card_id, 'write');
    return write(c, row.id, { body, status: 200,
      run: (s) => {
        openOnly(s);
        const card = findCard(s, card_id);
        if (!allowedDecisions(card, e.catalog).includes('unknown')) throw problem(409, 'decision_not_allowed', { card_id });
        return [{ type: 'card.decided', payload: { card_id, state: 'unknown', help_text: body.text } }];
      },
      respond: (s, _r, _f, replay) => json(c, cardOut(c, s, findCard(s, card_id)), 200, replay) });
  });

  // ---------- exports (admin) ----------
  const exportView = (batchId: string, x: Record<string, any>, at: string) => ({ id: x.export_id, object: 'export', batch_id: batchId, format: x.format, file_name: x.file_name,
    lots: x.lots, left_out: x.left_out, at_seq: x.at_seq, download_url: `/api/v1/scanner/exports/${x.export_id}/file`, created_at: at });

  add(R.createExport, async (c) => {
    const e = env(c); const { batch_id } = valid(c, 'param'); const body = valid(c, 'json');
    await scopedBatch(c, e.store, batch_id, 'exports:create');
    let createdAt = '';
    return write(c, batch_id, { body, status: 201,
      run: (s) => {
        if (s.batch.status === 'open') throw problem(409, 'not_finished', { detail: 'Finish the batch before exporting.' });
        const ls = lots(s, e.catalog);
        const first = exportFileName(s.batch.name, e.now(), body.format);
        const taken = new Set(s.exports.map((x) => x.file_name));
        let name = first;
        for (let n = 2; taken.has(name); n++) name = first.replace(/\.(bsx|csv|json)$/, `-${n}.$1`); // never overwrite
        createdAt = nowIso(e.now());
        return [{ type: 'batch.exported', payload: { export_id: newId('exp'), format: body.format, file_name: name, at_seq: s.last_seq, lots: ls.filter(exportable).length, left_out: ls.filter((l) => !exportable(l)).length } }];
      },
      respond: (s, _r, f, replay) => json(c, exportView(batch_id, f, s.exports.find((x) => x.export_id === f.export_id)?.created_at ?? createdAt), 201, replay) });
  });

  async function loadExport(c: Ctx, exportId: string) {
    const e = env(c);
    requireScope(c, 'exports:create');
    const ev = await e.store.exportEvent(exportId);
    if (!ev) throw problem(404, 'not_found');
    await readableBatch(c, e.store, ev.batch_id);
    return { batchId: ev.batch_id, payload: JSON.parse(ev.payload_json), at: ev.at };
  }

  add(R.getExport, async (c) => {
    const { export_id } = valid(c, 'param');
    const x = await loadExport(c, export_id);
    return json(c, exportView(x.batchId, x.payload, x.at));
  });

  add(R.downloadExport, async (c) => {
    requireSameOriginRead(c);
    const e = env(c); const { export_id } = valid(c, 'param');
    const x = await loadExport(c, export_id);
    const s = reduce(x.batchId, (await e.store.events(x.batchId)).filter((ev) => ev.seq <= x.payload.at_seq));
    const ls = lots(s, e.catalog);
    const disp = { 'Content-Disposition': `attachment; filename="${x.payload.file_name}"`, 'Cache-Control': 'no-store' };
    if (x.payload.format === 'bsx') return c.body(toBSX(ls), 200, { 'Content-Type': 'application/xml; charset=utf-8', ...disp });
    if (x.payload.format === 'csv') return c.body(toCSV(ls), 200, { 'Content-Type': 'text/csv; charset=utf-8', ...disp });
    return c.body(JSON.stringify(toJSON({ id: s.batch.id, name: s.batch.name, condition: s.batch.condition }, ls)), 200, { 'Content-Type': 'application/json', ...disp });
  });

  // ---------- finds (admin lists) ----------
  add(R.listFinds, async (c) => {
    const e = env(c); const q = valid(c, 'query');
    const p = requireScope(c, 'batches:read_all');
    const rows = (await e.store.batchesWithFinds(q.type)).filter((row) => canRead(p, row));
    // One lookup per owner for the whole list (not one per batch); card ids are unique, so the owners' slots can share one map.
    const filled = new Map<string, Filled>();
    if (q.type === 'held') for (const owner of new Set(rows.map((r) => r.owner_user_id)))
      for (const [k, v] of await filledSlots(c, owner, rows.filter((r) => r.owner_user_id === owner).map((r) => r.id), null)) filled.set(k, v);
    const per = await Promise.all(rows.map(async (row) => {
      const s = reduce(row.id, await e.store.events(row.id));
      const found = q.type === 'held' ? new Map([...filled, ...foundPieces(s)]) : null;
      return finds(s, e.catalog).filter((f: any) => f.type === q.type)
        .map((f: any) => ({ object: 'find', ...findNames(f, itemType(findCard(s, f.card_id))), ...(found ? { missing_found: missingFound(findCard(s, f.card_id), e.catalog, found) } : {}), batch_id: row.id, batch_name: row.name }));
    }));
    let all = per.flat()
      .sort((a: any, b: any) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.card_id < b.card_id ? 1 : -1));
    if (q.page) { const w = pageWindow(q.page); return json(c, { object: 'list', name_rules_version: NAME_RULES_VERSION, data: all.slice(w.offset, w.offset + w.limit), has_more: all.length > w.offset + w.limit, next_cursor: null, count: all.length, number: q.page }); }
    const cur = decodeCursor(q.cursor);
    if (cur) { const i = all.findIndex((f: any) => f.card_id === cur.i); all = i >= 0 ? all.slice(i + 1) : []; }
    const page = all.slice(0, q.limit); const more = all.length > q.limit;
    return json(c, { object: 'list', name_rules_version: NAME_RULES_VERSION, data: page, has_more: more, next_cursor: more ? encodeCursor({ i: page[page.length - 1].card_id }) : null });
  });

  add(R.getSpec, async (c) => { gate(c); return json(c, getDeps(c).spec); });
  return r;
}

/** A find with display-safe names next to the raw ones (card-data v2 step 1, API-RULES §18). */
function findNames(f: any, type: 'P' | 'M') {
  return { ...f, display_name: displayName(f.name, type === 'M' ? 'fig' : 'part', f.part_no ?? undefined), ...figNames(f),
    missing_pieces: f.missing_pieces ? f.missing_pieces.map((m: any) => ({ ...m, ...pieceNames(m) })) : f.missing_pieces };
}

// Drawer-code widening (API-RULES §9.9). Every drawer event written from now on carries the `drawer_key` marker, so the reducer reads
// its code with drawerKey; older events keep the old rule. Clients may not send the marker (it is not an allowed payload key).
const DRAWER_EVENTS = new Set(['drawer.opened', 'photo.taken', 'card.added']);
const marked = <T extends { type: string; payload: Record<string, unknown> }>(d: T): T => (DRAWER_EVENTS.has(d.type) ? { ...d, payload: { ...d.payload, drawer_key: DRAWER_KEY_VERSION } } : d);
const DRAWER_MESSAGES: Record<DrawerCodeProblem, string> = {
  drawer_code_too_long: 'That location code is too long (128 characters at most).',
  drawer_code_invalid_character: 'That location code has a character that can\'t be used.',
  drawer_code_blank: 'Type or scan a location code.',
};
/** The key for a drawer code as sent, or 400 invalid_request naming the field and why (never a fallback to the current drawer). */
function checkedDrawerKey(raw: unknown, field: string): string {
  const why = drawerCodeProblem(raw);
  if (why) throw problem(400, 'invalid_request', { errors: [{ field, code: why, message: DRAWER_MESSAGES[why] }] });
  return drawerKey(raw)!;
}

const INTERNAL = new Set(['request_hash', 'response_status', 'identify_call']);
// Which list wanted a set-aside part (an open order or Parts We Need) is team and admin only; a sorter's log says only that it was wanted (A&S #43 I1).
function stripInternal(p: Record<string, any>, seesValue: boolean) {
  const o: Record<string, any> = {};
  for (const [k, v] of Object.entries(p || {})) if (!INTERNAL.has(k)) o[k] = k === 'wanted' && !seesValue ? true : v;
  return o;
}
