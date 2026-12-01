// Operations of the contract (DRAFT 1). Paths are relative to the platform server `/api/v1`, all under /scanner/…,
// with operationIds prefixed `scanner` so they merge into pts-v2's /api/v1/openapi.json cleanly.
import { createRoute, z } from '@hono/zod-openapi';
import { CursorParam, LimitParam, PageParam, listOf } from '../platform/paging';
import { IdempotencyHeaders } from '../platform/idempotency';
import * as S from './schemas';

const PROBLEM_TEXT: Record<number, string> = {
  400: '`invalid_request` (with `errors[]`), `idempotency_key_missing`, `ambiguous_credentials` (session cookie and API key on one request) or `too_many_crops`',
  401: '`unauthenticated` (no session cookie and no API key), `api_key_invalid` or `session_invalid`',
  403: '`forbidden`, with `need` naming the missing scope (or `owner`, or `role` for an account with no role yet, or `store` for an account not linked to a store); `cross_origin_refused` for a session-cookie call from another site',
  404: '`not_found` (also for batches the key may not see, so ids do not leak)',
  409: 'A state rule refused the write (see `code`), including `batch_event_limit` when a batch is full, or `write_conflict` (other changes to this batch landed first; nothing saved; `Retry-After`; retry with the same Idempotency-Key)',
  413: '`crop_too_large` (crop over 300 KB or over 1024 px on its long side) or `body_too_large`',
  415: '`unsupported_media_type` / `image_data_refused`: only the naming routes accept image data, and they accept only `multipart/form-data`',
  422: '`idempotency_mismatch` (this key was used with a different request) or `constraint_violation` (a value broke a storage rule; nothing saved)',
  429: '`id_service_busy` (the namer said wait; card saved as `error`, with `card_id`) or `rate_limited` (per-person per-minute or hourly cap, or the shared cap for everyone; `limit` says which; no card made)',
  502: '`id_service_error`: the namer failed. The card is saved with state `error` (see `card_id`); Retry works.',
  503: '`recognizer_not_configured`: part naming is not switched on in this environment. Nothing is saved.',
  504: '`id_service_timeout`: the namer took too long. The card is saved with state `error` (see `card_id`); Retry works.',
};
const problems = (...codes: number[]) => Object.fromEntries(codes.map((n) => [n, {
  description: PROBLEM_TEXT[n],
  ...(n === 429 ? { headers: { 'Retry-After': { schema: { type: 'integer' as const, minimum: 0 }, description: 'Seconds to wait' } } } : {}),
  ...(n === 401 ? { headers: { 'WWW-Authenticate': { schema: { type: 'string' as const } } } } : {}),
  content: { 'application/problem+json': { schema: S.Problem } },
}]));
const REPLAYED = { 'Idempotent-Replayed': { schema: { type: 'string' as const, enum: ['true'] }, description: '`true` when this answer replays an earlier request with the same Idempotency-Key' } };
const ok = (schema: z.ZodTypeAny, description: string, replay = false) => ({ description, ...(replay ? { headers: REPLAYED } : {}), content: { 'application/json': { schema } } });
const jsonBody = (schema: z.ZodTypeAny, required = true) => ({ required, content: { 'application/json': { schema } } });

const BatchParams = z.object({ batch_id: S.BatchId.openapi({ param: { name: 'batch_id', in: 'path' } }) });
const CardParams = z.object({ card_id: S.CardId.openapi({ param: { name: 'card_id', in: 'path' } }) });
const ExportParams = z.object({ export_id: S.ExportId.openapi({ param: { name: 'export_id', in: 'path' } }) });
const arr = <T extends z.ZodTypeAny>(item: T) => z.preprocess((v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v]), z.array(item).optional());
const IncludeQuery = arr(z.enum(['values'])).openapi({ param: { name: 'include[]', in: 'query', style: 'form', explode: true }, description: 'Per-part values are opt-in, and only for the team and admin roles. A sorter may ask; the server refuses and says so in `values` (`granted: false`, `reason: "role"`) and sends no `value_cents`. Any other value is 400 `invalid_request`.' });
const W = { headers: IdempotencyHeaders };
const WRITE_PROBLEMS = [400, 401, 403, 404, 409, 413, 415, 422] as const;

export const BatchList = listOf(S.Batch, 'ScannerBatchList');
// listOf plus the request's values status (card-data v2 item 2) and the name rules version (item 1); built in one piece so the spec has a single ScannerCardList.
export const CardList = z.object({
  object: z.literal('list'), name_rules_version: S.NameRulesVersion, data: z.array(S.Card), has_more: z.boolean(), next_cursor: z.string().nullable(), count: z.number().int().min(0).optional(), number: z.number().int().min(1).optional(),
  values: S.ValuesStatus.openapi({ description: 'The same values status as on each card in `data` (one answer per request).' }),
}).openapi('ScannerCardList');
export const DrawerList = listOf(S.Drawer, 'ScannerDrawerList');
export const FindList = listOf(S.Find, 'ScannerFindList', { name_rules_version: S.NameRulesVersion });
export const EventList = z.object({ object: z.literal('list'), data: z.array(S.Event), last_seq: z.number().int(), has_more: z.boolean(), next_cursor: z.string().nullable(), count: z.number().int().min(0).optional(), number: z.number().int().min(1).optional() }).openapi('ScannerEventList');

const BADGE_CACHE_HEADERS = {
  'Cache-Control': { schema: { type: 'string' as const, enum: ['private, no-store'] }, description: 'Never cached by shared caches, and no max-age (A&S).' },
  Vary: { schema: { type: 'string' as const, enum: ['Cookie, Authorization'] }, description: 'The catalog differs by role.' },
};

export const R = {
  listBadges: createRoute({ method: 'get', path: '/scanner/badges', operationId: 'scannerListBadges', tags: ['scanner-cards'], summary: 'Badge catalog: display text and icon tokens for every badge id',
    description: 'Lets any client show badge text without hard-coding it. Role-filtered like the cards: a sorter never gets the rare_* tiers, parts_we_need or order_needs. The `ETag` changes with `name_rules_version` and with any copy change; send it back in `If-None-Match` to get 304 with no body. Caching (A&S): every answer, 304 included, has `Cache-Control: private, no-store` and `Vary: Cookie, Authorization`, never a `max-age`; a client keeps the copy itself and revalidates with `If-None-Match`. Takes no query parameters: any query parameter is 400 `invalid_request`, like the card routes.',
    request: { query: z.object({}).strict(), headers: z.object({ 'if-none-match': z.string().max(512).optional().openapi({ description: 'An ETag from an earlier answer.' }) }) },
    responses: {
      200: { description: 'The badge catalog for this caller', headers: { ...BADGE_CACHE_HEADERS, ETag: { schema: { type: 'string' as const }, description: 'An opaque validator: compare it only by sending it back in `If-None-Match`. It may arrive weak (`W/"…"`, for example after a proxy compresses the answer); a weak tag still matches. Changes with name_rules_version and with the copy.' } }, content: { 'application/json': { schema: S.BadgeInfoList } } },
      304: { description: 'Not modified: the If-None-Match tag is current. No body.', headers: { ...BADGE_CACHE_HEADERS, ETag: { schema: { type: 'string' as const } } } },
      ...problems(400, 401, 403),
    } }),

  getStore: createRoute({ method: 'get', path: '/scanner/store', operationId: 'scannerGetStore', tags: ['scanner-me'], summary: 'Your store\'s settings: name, time zone, currency, locale',
    description: 'The store comes from the signed-in account (session or key) through the tenant-scoped helper, never from a parameter: a `store_id` in the query, a header or a body is ignored. Clients use `time_zone` and `locale` instead of hard-coding them. Planned platform path: `/api/v1/store` (see the PR).',
    responses: { 200: ok(S.Store, 'The caller\'s store'), ...problems(400, 401, 403) } }),

  getMe: createRoute({ method: 'get', path: '/scanner/me', operationId: 'scannerGetMe', tags: ['scanner-me'], summary: 'Who this key belongs to', description: 'The person behind the key, with role, scopes and whether their store is set up. Answers every signed-in caller, pending (no scanner role) and store-less ones too, with no scope needed: GET only, nothing written, only the caller\'s own principal. 401 means signed out; screens use this to tell signed out from not allowed.',
    responses: { 200: ok(S.Me, 'The key owner'), ...problems(400, 401, 403) } }),

  listBatches: createRoute({ method: 'get', path: '/scanner/batches', operationId: 'scannerListBatches', tags: ['scanner-batches'], summary: 'List batches, newest first',
    description: 'Default: your own batches only (scope `batches:read`). `owner=all` needs `batches:read_all` (team, admin).',
    request: { query: z.object({ owner: z.enum(['me', 'all']).default('me').openapi({ param: { name: 'owner', in: 'query' } }), status: S.BatchStatus.optional().openapi({ param: { name: 'status', in: 'query' } }), limit: LimitParam, cursor: CursorParam, page: PageParam }) },
    responses: { 200: ok(BatchList, 'A page of batches'), ...problems(400, 401, 403) } }),

  createBatch: createRoute({ method: 'post', path: '/scanner/batches', operationId: 'scannerCreateBatch', tags: ['scanner-batches'], summary: 'Start a batch (one open batch per sorter)',
    description: 'The server names it from the first name and the Chicago date ("Sam 11-24-26", then " B", " C"). A second open batch gives 409 `open_batch_exists`; the open batch is in the batch list filtered to your open batches.',
    request: { ...W, body: jsonBody(S.CreateBatchBody) }, responses: { 201: ok(S.Batch, 'Created', true), ...problems(400, 401, 403, 409, 413, 415, 422) } }),

  getBatch: createRoute({ method: 'get', path: '/scanner/batches/{batch_id}', operationId: 'scannerGetBatch', tags: ['scanner-batches'], summary: 'One batch', description: 'Small by default; `expand[]=drawers` and `expand[]=cards` add the lists.',
    request: { params: BatchParams, query: z.object({ 'expand[]': arr(z.enum(['drawers', 'cards'])).openapi({ param: { name: 'expand[]', in: 'query', style: 'form', explode: true } }), 'include[]': IncludeQuery }) },
    responses: { 200: ok(S.Batch, 'The batch'), ...problems(400, 401, 403, 404) } }),

  updateBatch: createRoute({ method: 'patch', path: '/scanner/batches/{batch_id}', operationId: 'scannerUpdateBatch', tags: ['scanner-batches'], summary: 'Rename or add a note', description: 'Any time before Processed. Owner only.',
    request: { ...W, params: BatchParams, body: jsonBody(S.UpdateBatchBody) }, responses: { 200: ok(S.Batch, 'Updated', true), ...problems(...WRITE_PROBLEMS) } }),

  finishBatch: createRoute({ method: 'post', path: '/scanner/batches/{batch_id}/finish', operationId: 'scannerFinishBatch', tags: ['scanner-batches'], summary: 'Finish the batch',
    description: 'Refused while any card is undecided: 409 `cards_undecided`; the first undecided card is the first one in the card list filtered to undecided. Never auto-drops. 409 `no_cards` for an empty batch.',
    request: { ...W, params: BatchParams }, responses: { 200: ok(S.FinishSummary, 'Finished; the finish-screen summary', true), ...problems(...WRITE_PROBLEMS) } }),

  reopenBatch: createRoute({ method: 'post', path: '/scanner/batches/{batch_id}/reopen', operationId: 'scannerReopenBatch', tags: ['scanner-batches'], summary: 'Reopen your own finished batch', description: 'No admin send-back. 409 `not_finished`, `batch_processed` or `open_batch_exists`.',
    request: { ...W, params: BatchParams }, responses: { 200: ok(S.Batch, 'Open again', true), ...problems(...WRITE_PROBLEMS) } }),

  markBatchProcessed: createRoute({ method: 'post', path: '/scanner/batches/{batch_id}/processed', operationId: 'scannerMarkBatchProcessed', tags: ['scanner-batches'], summary: 'Mark as Processed', description: 'Scope `batches:process` (admin). 409 `not_finished` while open.',
    request: { ...W, params: BatchParams }, responses: { 200: ok(S.Batch, 'Processed', true), ...problems(...WRITE_PROBLEMS) } }),

  listBatchEvents: createRoute({ method: 'get', path: '/scanner/batches/{batch_id}/events', operationId: 'scannerListBatchEvents', tags: ['scanner-sync'], summary: 'Events in order', description: 'For resume and other devices. `after_seq` filters; `cursor` pages.',
    request: { params: BatchParams, query: z.object({ after_seq: z.coerce.number().int().min(0).default(0).openapi({ param: { name: 'after_seq', in: 'query' } }), limit: z.coerce.number().int().min(1).max(500).default(200).openapi({ param: { name: 'limit', in: 'query' } }), cursor: CursorParam, page: PageParam }) },
    responses: { 200: ok(EventList, 'Events'), ...problems(400, 401, 403, 404) } }),

  appendBatchEvents: createRoute({ method: 'post', path: '/scanner/batches/{batch_id}/events', operationId: 'scannerAppendBatchEvents', tags: ['scanner-sync'], summary: 'Send the offline outbox (up to 200 events)',
    description: "Each event's `client_event_id` is its own idempotency key; a replay acks the first `seq`. Devices may send edits, decisions, drawer opens, photo counts, renames and notes. Cards are only made by the server and batch status only changes through its own route, so those come back in `rejected` as `route_only`.",
    request: { ...W, params: BatchParams, body: jsonBody(S.AppendEventsBody) }, responses: { 200: ok(S.AppendEventsResponse, 'Per-event acks and rejections'), ...problems(400, 401, 403, 404, 409, 413, 415, 422) } }),

  listDrawers: createRoute({ method: 'get', path: '/scanner/batches/{batch_id}/drawers', operationId: 'scannerListDrawers', tags: ['scanner-drawers'], summary: 'Drawer rows with counts', description: 'In the order first opened.',
    request: { params: BatchParams, query: z.object({ limit: LimitParam, cursor: CursorParam, page: PageParam }) }, responses: { 200: ok(DrawerList, 'Drawers'), ...problems(400, 401, 403, 404) } }),

  openDrawer: createRoute({ method: 'post', path: '/scanner/batches/{batch_id}/drawers', operationId: 'scannerOpenDrawer', tags: ['scanner-drawers'], summary: 'Open a drawer by its label',
    description: 'The code is stored exactly as typed (`drawer_code_entered`, the first spelling in this batch) and matched case-folded by its key (`code`): `test-a1` and `TEST-A1` are one drawer. Screens show the first typed spelling in the drawer heading. The code comes from the barcode reader, the printed-text read, or typing (all in the browser). A drawer already in the batch becomes current again (200).',
    request: { ...W, params: BatchParams, body: jsonBody(S.OpenDrawerBody) }, responses: { 200: ok(S.Drawer, 'Already in the batch; current again', true), 201: ok(S.Drawer, 'New drawer, now current', true), ...problems(...WRITE_PROBLEMS) } }),

  recordPhoto: createRoute({ method: 'post', path: '/scanner/batches/{batch_id}/photos', operationId: 'scannerRecordPhoto', tags: ['scanner-photos'], summary: 'Record a photo after the box check', description: 'Counts only, never image data.',
    request: { ...W, params: BatchParams, body: jsonBody(S.RecordPhotoBody) }, responses: { 201: ok(S.Photo, 'Recorded', true), ...problems(...WRITE_PROBLEMS) } }),

  listCards: createRoute({ method: 'get', path: '/scanner/batches/{batch_id}/cards', operationId: 'scannerListCards', tags: ['scanner-cards'], summary: 'The card queue', description: 'Drawer order, then the order added; part-out pieces right under their fig. `state=undecided` = every state that still needs a decision.',
    request: { params: BatchParams, query: z.object({ state: z.enum(['undecided', 'decided', ...S.CardState.options]).optional().openapi({ param: { name: 'state', in: 'query' } }), drawer: z.string().max(512).optional().openapi({ param: { name: 'drawer', in: 'query' }, description: 'Drawer code as typed or its key, any ASCII case (matched by key). Same rule as the drawer inputs (1-128 code points); an invalid code is a 400 field error under `drawer`, never an empty list (A&S PR52 L1).' }), limit: LimitParam, cursor: CursorParam, page: PageParam, 'include[]': IncludeQuery }) },
    responses: { 200: ok(CardList, 'A page of cards'), ...problems(400, 401, 403, 404) } }),

  createCard: createRoute({ method: 'post', path: '/scanner/batches/{batch_id}/cards', operationId: 'scannerCreateCard', tags: ['scanner-cards'], summary: 'Send one crop; the server names it and makes a card',
    description: 'The crop (max 300 KB) is named by the free recognizer tier on the server, held in memory for that one call and never stored. A parts search that finds nothing, or whose top score is under 0.30, tries the minifig search once on that same crop. The fig answer is kept only when it would be auto-picked (top score at least 0.70, and not within 0.05 of the next) and the top match is a minifig; otherwise the card is `no_match`. The same single minifig search also runs when the top part (score 0.30 or more) is a minifig component: the category the namer sends is Minifigure with a body part (head, hair, headgear, torso, legs, hips, arm, hand, neckwear, body wear), or the part number is on a short list of body-part molds, matched exactly or with a letter-led print or variant suffix (973, 76382, 88585 torso; 970, 41879, 37364, 16709 legs; 971 hips; 3815/3816/3817 hips and legs; 3626, 28621 head; 981/982 arms; 983 hands; 3625, 3901, 62810, 6093, 92081 hair). Loose minifig pieces stay part cards: the card becomes a minifig card only when the fig answer clears the same cutoff AND scores strictly higher than the top part, or the crop is a long box (long side 1.5 to 2.4 times the short side) like a whole figure. A fig that does not clear the cutoff makes a `check_by_hand` minifig only when the top part is also under 0.70 and the fig scores higher. Otherwise, and when the minifig search fails, the part card is unchanged. A parts error never starts a minifig search. If that minifig search fails, a weak parts answer is kept (`check_by_hand`); with no parts answer the card is saved as `error`. Top score below 0.70, or the top two within 0.05, gives `check_by_hand` with no pre-pick. Recognizer trouble is never turned into "no match": the card is saved as `error` (so Retry works) and the answer is a real error (429 / 502 / 504); the saved card is in the card list. Our own cap (100 per hour per person) gives 429 `rate_limited` and makes no card. `meta` is a JSON text (ScannerCardMeta); an unknown key or an invalid field in it, including a malformed `color_guess`, is 400 `invalid_request` and makes no card. The optional `color_guess` is the device\'s unverified color reading: it picks the card\'s starting color and chips (`color_source` `guess`), limited to the part\'s valid colors, and is stored on the `card.added` event (ScannerCardAddedPayload).',
    request: { ...W, params: BatchParams, body: { required: true, content: { 'multipart/form-data': { schema: S.CreateCardForm } } } },
    responses: { 201: ok(S.Card, 'Card made and named', true), ...problems(400, 401, 403, 404, 409, 413, 415, 422, 429, 502, 503, 504) } }),

  getCard: createRoute({ method: 'get', path: '/scanner/cards/{card_id}', operationId: 'scannerGetCard', tags: ['scanner-cards'], summary: 'One card', description: 'Readable by whoever can read its batch.',
    request: { params: CardParams, query: z.object({ 'include[]': IncludeQuery }) }, responses: { 200: ok(S.Card, 'The card'), ...problems(400, 401, 403, 404) } }),

  updateCard: createRoute({ method: 'patch', path: '/scanner/cards/{card_id}', operationId: 'scannerUpdateCard', tags: ['scanner-cards'], summary: 'Qty, color, pick, part number, note',
    description: 'Every change is one `card.edited` event, so color corrections are logged. Colors are limited to colors that exist for the part. An alternate part number maps to the main number. Decided cards must be reopened first (409 `card_decided`).',
    request: { ...W, params: CardParams, body: jsonBody(S.UpdateCardBody) }, responses: { 200: ok(S.Card, 'Updated', true), ...problems(...WRITE_PROBLEMS) } }),

  retryIdentify: createRoute({ method: 'post', path: '/scanner/cards/{card_id}/identify', operationId: 'scannerRetryIdentify', tags: ['scanner-cards'], summary: 'Retry naming after a recognizer error', description: 'Send the same crop again. 409 `retry_not_needed` unless the card is in `error`.',
    request: { ...W, params: CardParams, body: { required: true, content: { 'multipart/form-data': { schema: S.RetryIdentifyForm } } } },
    responses: { 200: ok(S.Card, 'Named', true), ...problems(400, 401, 403, 404, 409, 413, 415, 422, 429, 502, 503, 504) } }),

  nameAsFig: createRoute({ method: 'post', path: '/scanner/cards/{card_id}/as-fig', operationId: 'scannerNameAsFig', tags: ['scanner-minifigs'], summary: 'Name this box as a minifig',
    description: 'The sorter says this part or no-match box is a minifig. Send the same crop again; it is searched once as a minifig. Only a minifig answer (one that clears the cutoff, or a check-by-hand minifig) turns the card into a minifig card. When the search finds no minifig the card comes back unchanged, with its part candidates and state, and the one try is used. A recognizer error is a real error (429 / 502 / 504) and the card is unchanged. The crop is not stored. 409 `decision_not_allowed` for a decided card, a piece, a card that is already a minifig, or a card that has had its one try (including a parallel tap while the first is out). A tap, with any key, while another search for the same card is still out (under 30 s, on any server instance) is 409 `fig_in_flight` (tap again in a moment); it takes no slot and makes no call. If the card is decided while the search is out, the answer is 409 and the card is unchanged.',
    request: { ...W, params: CardParams, body: { required: true, content: { 'multipart/form-data': { schema: S.RetryIdentifyForm } } } },
    responses: { 200: ok(S.Card, 'Named as a minifig', true), ...problems(400, 401, 403, 404, 409, 413, 415, 422, 429, 502, 503, 504) } }),

  decideCard: createRoute({ method: 'post', path: '/scanner/cards/{card_id}/decision', operationId: 'scannerDecideCard', tags: ['scanner-cards'], summary: 'Approve, Drop, Set aside, or Unknown',
    description: "Allowed choices are in the card's `allowed_decisions`. Drop needs no confirm and no reason. A Parts We Need find only allows `set_aside`. Anything else is 409 `decision_not_allowed`.",
    request: { ...W, params: CardParams, body: jsonBody(S.DecisionBody) }, responses: { 200: ok(S.Card, 'Decided', true), ...problems(...WRITE_PROBLEMS) } }),

  reopenCard: createRoute({ method: 'post', path: '/scanner/cards/{card_id}/reopen', operationId: 'scannerReopenCard', tags: ['scanner-cards'], summary: 'Undo a decision', description: 'The Undo row after Drop, or reopening a done row. A parted-out fig is 409 `decision_not_allowed`: use Undo part out.',
    request: { ...W, params: CardParams }, responses: { 200: ok(S.Card, 'Undecided again', true), ...problems(...WRITE_PROBLEMS) } }),

  partOutFig: createRoute({ method: 'post', path: '/scanner/cards/{card_id}/part-out', operationId: 'scannerPartOutFig', tags: ['scanner-minifigs'], summary: 'Part out a minifig', description: "The pieces become their own cards right under the fig. Leave `pieces` out to use the fig's known pieces.",
    request: { ...W, params: CardParams, body: jsonBody(S.PartOutBody, false) }, responses: { 201: ok(S.PartOutResult, 'The fig (now parted_out) and its piece cards', true), ...problems(...WRITE_PROBLEMS) } }),

  undoPartOut: createRoute({ method: 'post', path: '/scanner/cards/{card_id}/undo-part-out', operationId: 'scannerUndoPartOut', tags: ['scanner-minifigs'], summary: 'Undo part out',
    description: 'Puts a parted-out fig back to undecided and removes the piece cards its part-out made (they leave every list, count, lot, find, summary and export; the event log keeps them). Only while none of those pieces is decided: else 409 `pieces_decided`. 409 `not_a_minifig`, or `decision_not_allowed` when the fig is not parted out. A device cannot do this through the event log.',
    request: { ...W, params: CardParams }, responses: { 200: ok(S.UndoPartOutResult, 'The fig (undecided again) and the ids of the removed piece cards', true), ...problems(...WRITE_PROBLEMS) } }),

  holdFig: createRoute({ method: 'post', path: '/scanner/cards/{card_id}/hold', operationId: 'scannerHoldFig', tags: ['scanner-minifigs'], summary: 'Hold a minifig that is missing a piece', description: 'Decision `set_aside` with `held` true; shows on the admin Held figs list; left out of export. `missing` is optional: which of this fig\'s pieces are missing (each a piece of this fig in the catalog, else 400). A later scan of that part and color in the same owner\'s batches is offered for this fig.',
    request: { ...W, params: CardParams, body: jsonBody(S.HoldBody) }, responses: { 200: ok(S.Card, 'Held', true), ...problems(...WRITE_PROBLEMS) } }),

  useForFig: createRoute({ method: 'post', path: '/scanner/cards/{card_id}/use-for-fig', operationId: 'scannerUseForFig', tags: ['scanner-minifigs'], summary: 'Use a found piece for a held fig',
    description: 'Re-checks that this part and color is a missing piece of that held fig (same owner only), then sets this piece aside with a link to the fig. Never writes into the fig\'s batch. The piece shows on the admin finds list as `fig_completion`. 409 `no_fig_match` when it is not (or no longer) a match; `decision_not_allowed` when the card cannot be set aside or is wanted elsewhere. A device cannot do this through the event log.',
    request: { ...W, params: CardParams, body: jsonBody(S.UseForFigBody) }, responses: { 200: ok(S.Card, 'Set aside for that fig', true), ...problems(...WRITE_PROBLEMS) } }),

  needHelp: createRoute({ method: 'post', path: '/scanner/cards/{card_id}/need-help', operationId: 'scannerNeedHelp', tags: ['scanner-cards'], summary: 'Unknown part: Need help in one tap', description: 'Decision `unknown` with the help text. No tracking. Posting to the team help feed is a platform hook, not built here.',
    request: { ...W, params: CardParams, body: jsonBody(S.NeedHelpBody) }, responses: { 200: ok(S.Card, 'Marked unknown', true), ...problems(...WRITE_PROBLEMS) } }),

  createExport: createRoute({ method: 'post', path: '/scanner/batches/{batch_id}/exports', operationId: 'scannerCreateExport', tags: ['scanner-exports'], summary: 'Make an export (BSX, CSV or JSON)',
    description: 'Scope `exports:create` (admin only for staff). Approved cards only, one lot per drawer + type + part + color + condition. Dropped, set-aside (incl. Parts We Need), unknown, held and parted-out cards are left out. BSX: XML lot list, `Remarks` = drawer code, `Comments` = card note, no Price or Cost. CSV (last column `Color source`) and JSON (`color_source`) say who chose each lot\'s color: sorter, guess or catalog (the weakest among the lot\'s cards); BSX has no field for it. Never overwrites: each export gets its own file name. 409 `not_finished` while open.',
    request: { ...W, params: BatchParams, body: jsonBody(S.CreateExportBody) }, responses: { 201: ok(S.Export, 'Export ready', true), ...problems(...WRITE_PROBLEMS) } }),

  getExport: createRoute({ method: 'get', path: '/scanner/exports/{export_id}', operationId: 'scannerGetExport', tags: ['scanner-exports'], summary: 'One export', description: 'Scope `exports:create`.',
    request: { params: ExportParams }, responses: { 200: ok(S.Export, 'The export'), ...problems(400, 401, 403, 404) } }),

  downloadExport: createRoute({ method: 'get', path: '/scanner/exports/{export_id}/file', operationId: 'scannerDownloadExport', tags: ['scanner-exports'], summary: 'Download the file', description: "Rebuilt from the event list up to the export's sequence number, so it is always the same file. Scope `exports:create`. With a session cookie the request must carry `Sec-Fetch-Site: same-origin` (the scanner page's own download); `none`, `same-site` and `cross-site` are 403 (`download_not_same_origin`, or `cross_origin_refused` from the cookie guard). Browser floor: browsers that send `Sec-Fetch-Site` (Chrome and Edge 76+, Firefox 90+, Safari 16.4+) are checked by it; for older Safari (15.4 to 16.3), which sends no `Sec-Fetch-Site`, the request is allowed only when `Referer` is absent or is this origin. Key callers are not checked.",
    request: { params: ExportParams },
    responses: { 200: { description: 'The file', headers: { 'Content-Disposition': { schema: { type: 'string' }, description: 'attachment; filename="scan-<batch>-YYYYMMDD-HHMM.<ext>" (Chicago time)' } },
      content: { 'application/xml': { schema: z.string() }, 'text/csv': { schema: z.string() }, 'application/json': { schema: S.ExportJson } } }, ...problems(400, 401, 403, 404) } }),

  listFinds: createRoute({ method: 'get', path: '/scanner/finds', operationId: 'scannerListFinds', tags: ['scanner-finds'], summary: 'Admin lists: held figs, wanted parts found, pieces found for held figs', description: 'Scope `batches:read_all`. `type=parts_we_need` is Wanted found: a set-aside part on Parts We Need (`reason` `parts_we_need`) or an open order (`reason` `order`, with `order_ref`). `type=fig_completion` is a piece set aside for a held fig, with the fig\'s batch and drawer (`fig_*`). Newest first. No amounts.',
    request: { query: z.object({ type: z.enum(['held', 'parts_we_need', 'fig_completion']).openapi({ param: { name: 'type', in: 'query' } }), limit: LimitParam, cursor: CursorParam, page: PageParam }) },
    responses: { 200: ok(FindList, 'Finds'), ...problems(400, 401, 403) } }),

  getSpec: createRoute({ method: 'get', path: '/scanner/openapi.json', operationId: 'scannerGetSpec', tags: ['scanner-meta'], summary: 'This contract as JSON', description: 'The scanner part of the platform spec (DRAFT 1).',
    responses: { 200: ok(z.object({ openapi: z.string().regex(/^3\.1\./), info: z.object({ title: z.string(), version: z.string() }).passthrough(), paths: z.record(z.string(), z.unknown()), components: z.record(z.string(), z.unknown()) }).passthrough(), 'OpenAPI 3.1 document: this contract, exactly as published'), ...problems(400, 401, 403) } }),
};
