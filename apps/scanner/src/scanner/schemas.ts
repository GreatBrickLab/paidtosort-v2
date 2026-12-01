// THE CONTRACT (DRAFT 1). These zod schemas are the single source: `npm run spec` emits contract/openapi.json and
// contract/openapi.yaml from them, the server validates requests with them before any handler runs, the contract tests
// validate every response against the emitted file, and the docs page renders from it.
// Component names are prefixed "Scanner" so this spec can merge into pts-v2's /api/v1/openapi.json without clashes.
import { z } from '@hono/zod-openapi';
import { REJECT_REASONS } from './reject-reasons';
import { BADGE_IDS, BADGE_TONES } from './badges';

// Card-data v2 step 1 (API-RULES §18): display-safe names. Raw catalog names stay for now, deprecated and not for display.
const RAW = 'Raw catalog text: deprecated, not for display (it can carry brand, licensed and vendor terms). Show the display name instead.';
const raw = (field: string) => z.string().openapi({ deprecated: true, description: `${RAW} Use \`${field}\`.` });
const DisplayName = (what: string) => z.string().min(1).openapi({ description: `${what}, cleaned by the name rules (API-RULES §18): never empty, safe to show.` });
export const NameRulesVersion = z.string().regex(/^names-\d{4}-\d{2}-\d{2}\.\d+$/).openapi('ScannerNameRulesVersion', {
  description: 'Which name rules made the display names in this response. A term-list change bumps it and is a CHANGELOG entry.', example: 'names-2026-11-30.1' });
const id = (prefix: string, name: string, example: string) => z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9]{10,32}$`)).openapi(name, { example });
export const BatchId = id('bat', 'ScannerBatchId', 'bat_7Qm2xK9pLw3RtY8v');
export const CardId = id('crd', 'ScannerCardId', 'crd_91LxQ2mZr8TnVb4c');
export const PhotoId = id('pho', 'ScannerPhotoId', 'pho_Hn3kW8qZ2xPm5RtL');
export const ExportId = id('exp', 'ScannerExportId', 'exp_4RtYb8Nq2LmW9xKp');
// Drawer-code widening (API-RULES §9.9). JSON Schema lengths count code points; the server checks them in names.ts (drawerCodeProblem).
// A&S PR52 M1: no character that reorders, hides or fakes text (names.ts UNSAFE_CHAR_CLASS), no noncharacter, no lone surrogate.
// Written for engines without the `u` flag: astral characters are a surrogate pair, and the tag and variation-selector-supplement
// pairs (U+E0000-E007F, U+E0100-E01EF) are refused by the lookahead. The server rule is drawerCodeProblem; this documents it.
const INVISIBLE = '\\xAD\\u061C\\u115F\\u1160\\u180E\\u200B-\\u200F\\u2028-\\u202E\\u2060-\\u206F\\u3164\\uFE00-\\uFE0F\\uFEFF\\uFFA0\\uFFF9-\\uFFFC\\uFDD0-\\uFDEF\\uFFFE\\uFFFF\\uD800-\\uDFFF';
const PAIR = '(?!\\uDB40[\\uDC00-\\uDC7F\\uDD00-\\uDDEF])[\\uD800-\\uDBFF][\\uDC00-\\uDFFF]';
const DRAWER_ENTERED = new RegExp(`^(?=[\\s\\S]*\\S)(?:[^\\x00-\\x09\\x0B-\\x1F\\x7F-\\x9F${INVISIBLE}]|${PAIR}|\\r\\n)+$`);
const KEY_CHAR = `(?:[^\\s\\x00-\\x1F\\x7F-\\x9Fa-z${INVISIBLE}]|${PAIR})`;
export const DrawerCode = z.string().regex(new RegExp(`^${KEY_CHAR}(?: ?${KEY_CHAR})*$`)).openapi('ScannerDrawerCode', { maxLength: 128,
  description: 'Matching key for a location (drawer, bin, shelf), Key A (API-RULES §9.9): a code valid under the old rule (`^[A-Z0-9][A-Z0-9 ._-]{0,23}$`) keeps exactly that key; any other code is trimmed, each whitespace run (LF and CRLF too) becomes one space, and only ASCII a-z is upper-cased (other letters keep their case). Typed or scanned codes match without regard to ASCII case. At most 128 code points, never truncated or hashed. It is for matching only, not for showing: the stored spelling is `drawer_code_entered`, and screens show that first typed spelling in the drawer heading. Behavior change: this pattern is wider than before, so strict clients must accept it.', example: 'TEST-A1' });
/** A drawer code as sent: 1-128 code points, at least one non-space, LF allowed (CR only in CRLF), no other control character. */
const drawerCodeInput = (description: string) => z.string().openapi({ minLength: 1, maxLength: 128, pattern: DRAWER_ENTERED.source, example: 'Shelf 3 / Row (A)',
  description: `${description} 1-128 code points with at least one non-space character; spaces, punctuation and LF are allowed (CR only as part of CRLF); other control characters, characters that reorder, hide or fake text (bidi marks and overrides, zero-width and format characters, fillers, variation selectors, tag characters), noncharacters and lone surrogates are refused, so an invisible-only code is refused too. Stored exactly as sent and matched by its key (\`ScannerDrawerCode\`). Too long or invalid answers a 400 field error under the drawer-code field (too long, a character that can't be used, or blank); it never falls back to the current drawer.` });
export const DrawerCodeEntered = z.string().regex(DRAWER_ENTERED).openapi({ minLength: 1, maxLength: 128, example: 'Shelf 3 / Row (A)',
  description: 'The location exactly as first sent in this batch: case, spaces, punctuation and LF/CRLF kept, never trimmed. Later entries with the same key keep this first spelling, and it is what screens show in the drawer heading. Exports write it byte for byte (BSX `Remarks`, CSV `Drawer`, JSON). For drawers opened before the widening it equals `code`.' });
export const Timestamp = z.string().datetime().openapi('Timestamp', { description: 'UTC, ISO 8601', example: '2026-11-24T17:25:00Z' });
export const Cents = z.number().int().nullable();
/** The platform account service's user id; the scan_* tables hold 1 to 64 characters (proposed-schema CHECKs). */
export const UserId = z.string().min(1).max(64).openapi('ScannerUserId', { example: 'usr_sam_test' });
/** Nullable reference that generates `oneOf: [$ref, {type: null}]` (zod-openapi's .nullable() on a registered schema emits a broken allOf). */
const orNull = <T extends z.ZodTypeAny>(t: T) => z.union([t, z.null()]);
export const Currency = z.literal('USD');
export const PartNo = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);

export const BatchStatus = z.enum(['open', 'finished', 'processed']).openapi('ScannerBatchStatus');
export const Condition = z.enum(['U', 'N']).openapi('ScannerCondition', { description: 'U = used, N = new' });
export const CardState = z.enum(['identifying', 'pending', 'check_by_hand', 'no_match', 'error', 'approved', 'dropped', 'set_aside', 'unknown', 'parted_out']).openapi('ScannerCardState');
export const Decision = z.enum(['approved', 'dropped', 'set_aside', 'unknown']).openapi('ScannerDecision');
export const Badge = z.enum(BADGE_IDS).openapi('ScannerBadge', { 'x-extensible': true, description: 'Badge ids. Clients skip ids they don\'t know. The rare_* tiers are a rarity word only, never an amount (UI copy rule: values show only in the fig value area); because a tier follows the value, they are sent to the team and admin roles only: never to sorters. A wanted part has one quiet flag (L-55): team and admin get parts_we_need or order_needs; a sorter gets wanted for both. held_fig: this part finishes one of the batch owner\'s held figs (L-56). One of these at most: an open order, then a held fig, then Parts We Need. Display text: GET /scanner/badges or the card\'s badge_details.' });
export const BadgeInfo = z.object({
  id: Badge,
  title: z.string().min(1).max(40).openapi({ description: 'Heading text.', example: 'Check color' }),
  short_text: z.string().min(1).max(24).openapi({ description: 'Chip text.', example: 'Check color' }),
  description: z.string().max(200).nullable().openapi({ description: 'Help line or tooltip, or null.', example: 'The color guess was close between two colors. Tap the right one.' }),
  tone: z.enum(BADGE_TONES).openapi({ 'x-extensible': true, description: 'Semantic style token; the client maps it to its own palette. Clients treat an unknown tone as `info`.' }),
  icon: z.string().regex(/^[a-z0-9_]{1,32}$/).openapi({ description: 'Icon token; the client maps it to a glyph. Not a URL.', example: 'palette' }),
}).openapi('ScannerBadgeInfo', { description: 'Display text for one badge id. Server-authored copy that passes the name rules (API-RULES §18; a test fails the build on any listed term, vendor name, amount or urgency wording). No money in badge text: rare_* say a tier word, never an amount. Text is in the store locale (en-US). Render as text only.' });
export const BadgeInfoList = z.object({
  object: z.literal('list'), name_rules_version: NameRulesVersion,
  data: z.array(BadgeInfo).openapi({ description: 'Every badge this caller can be shown, in display order (role-filtered like the cards: a sorter gets no rare_*, parts_we_need or order_needs).' }),
}).openapi('ScannerBadgeInfoList');
export const Scope = z.enum(['scan:write', 'batches:read', 'batches:read_all', 'exports:create', 'batches:process']).openapi('ApiKeyScope');

export const Problem = z.object({
  type: z.string().url(), title: z.string(), status: z.number().int().min(400).max(599), code: z.string(),
  detail: z.string().optional(), instance: z.string().optional(), request_id: z.string(),
  need: z.string().optional().openapi({ description: 'What is missing: a scope (e.g. `batches:read`), `owner`, `role` (no scanner role yet) or `store` (the account is not linked to a known store).' }),
  batch_id: BatchId.optional(), card_id: CardId.optional(), first_card_id: CardId.optional(), count: z.number().int().optional(),
  decided: z.number().int().optional(), total: z.number().int().optional(),
  retry_after_s: z.number().int().min(0).optional(), limit: z.union([z.enum(['hourly', 'minute', 'global_minute', 'global_hourly']), z.number().int()]).optional(),
  errors: z.array(z.object({ field: z.string(), message: z.string(),
    code: z.string().optional().openapi({ description: 'A stable reason for this field when there is one, e.g. `drawer_code_too_long`, `drawer_code_invalid_character`, `drawer_code_blank`. Extensible: clients must accept unknown values.' }) })).optional(),
}).passthrough().openapi('Problem', { description: 'RFC 9457 problem details with `code` and `request_id` extension members (one error contract, platform base #5)' });

/** One IANA time zone pattern for the store and every display object (review of #57, N2). */
const TimeZone = z.string().regex(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/);
export const Store = z.object({
  object: z.literal('store'),
  id: z.string().regex(/^sto_[a-z0-9]{10,32}$/).openapi({ description: 'Opaque store id. Taken from the signed-in account, never from a request value.', example: 'sto_examplestore' }),
  name: z.string().min(1).max(80).openapi({ example: 'Example Store' }),
  time_zone: TimeZone.openapi({ description: 'The store\'s IANA time zone, used only for server-made display text. API timestamps stay UTC.', example: 'America/Chicago' }),
  currency: z.string().regex(/^[A-Z]{3}$/).openapi({ description: 'ISO 4217 code for money amounts (integer cents).', example: 'USD' }),
  locale: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/).openapi({ description: 'BCP 47 tag for display text.', example: 'en-US' }),
}).openapi('ScannerStore', { description: 'The calling account\'s store settings (card-data v2 step 4). The store is bound from the credential through the tenant-scoped helper; any store id sent in a query, header or body is ignored.' });

export const Me = z.object({
  object: z.literal('me'),
  user: z.object({ id: UserId, name: z.string(), role: z.enum(['sorter', 'team', 'admin', 'pending']).openapi({ description: '`pending`: signed in, but no scanner role yet (any role outside sorter, team and admin); scopes are then empty and every other scanner route answers 403.' }) }),
  key: z.object({ id: z.string().nullable(), mode: z.enum(['test', 'live']), scopes: z.array(Scope) }),
  store_known: z.boolean().openapi({ description: 'False when this account is not linked to a store the scanner knows; every other scanner route then answers 403.' }),
}).openapi('ScannerMe', { description: 'Echo of what the auth layer (owned by Accounts and Security) said about this caller. Answers every signed-in caller, including pending and store-less ones, so a 401 here always means signed out.' });

export const Counts = z.object({
  cards: z.number().int(), undecided: z.number().int(), decided: z.number().int(), approved: z.number().int(), dropped: z.number().int(),
  set_aside: z.number().int(), unknown: z.number().int(), parted_out: z.number().int(), held: z.number().int(), check_by_hand: z.number().int(),
  no_match: z.number().int(), error: z.number().int(), lots: z.number().int(), parts: z.number().int(), drawers: z.number().int(), photos: z.number().int(),
}).openapi('ScannerBatchCounts');

export const Drawer = z.object({
  object: z.literal('drawer'), code: DrawerCode, drawer_code_entered: DrawerCodeEntered, is_current: z.boolean(), order: z.number().int(), cards: z.number().int(), photos: z.number().int(),
}).strict().openapi('ScannerDrawer');

export const Candidate = z.object({
  part_no: z.string(), name: raw('display_name'), display_name: DisplayName('The part or minifig name'), item_type: z.enum(['P', 'M']).openapi({ description: 'P = part, M = minifig' }), score: z.number().min(0).max(1),
}).openapi('ScannerCandidate');

export const Identify = z.object({
  status: z.enum(['ok', 'none', 'error', 'identifying']), candidates: z.array(Candidate).max(5).optional(),
  source: z.enum(['recognizer', 'part_out']).optional(), error_code: z.enum(['id_service_busy', 'id_service_error', 'id_service_timeout']).optional(),
  retry_after_s: z.number().int().min(0).optional(),
}).openapi('ScannerIdentify');

export const ColorId = z.number().int().min(0).openapi('ScannerColorId', {
  description: 'A color number from the Catalog. The stand-in catalog numbers colors like this (5 Red, 11 Black, 1 White, 7 Blue, 156 Medium Azure); the Parts and Orders feed will settle the scheme. 0 is used for minifigs, which have no color.',
  example: 5,
});
export const Color = z.object({ color_id: ColorId, name: raw('display_name'), display_name: DisplayName('The color name'),
  score: z.number().min(0).max(1).nullable().openapi({ description: 'The guess fit (see ScannerColorGuess) when a color guess ranked this color for the part; null when none did (catalog order, or in `valid_colors`).' }) }).openapi('ScannerColor');
export const ColorSource = z.enum(['sorter', 'guess', 'catalog']).openapi('ScannerColorSource', {
  description: 'Who chose a color. `sorter`: a person picked it (any pick, even of the color already shown). `guess`: it is the first color of the device\'s unverified color guess for this part (see ScannerColorGuess). `catalog`: no guess ranked any color for the part, so it is the first catalog color. On a lot (CSV and JSON exports) it is the weakest source among the lot\'s cards: catalog, then guess, then sorter. null for minifigs and for cards with no part picked.',
});

const RankedColor = z.object({
  color_id: ColorId,
  fit: z.number().min(0).max(1).openapi({ description: 'How close this color looks to the part, from 0 (not at all) to 1 (identical). For algo `gbl-lab-v1`: exp(-d/40), d being the 8-bit Lab distance between the crop\'s color and the palette color, rounded to 0.01. A client with another method must scale its own scores so that 0.40 means "right family of color" and 0.8 of the top means "too close to call", or send an algo the server does not know.' }),
}).strict().openapi('ScannerRankedColor');
const uniqueColors = (a: { color_id: number }[]) => new Set(a.map((x) => x.color_id)).size === a.length;
const ranking = (min: number) => z.array(RankedColor).min(min).max(12).refine(uniqueColors, { message: 'Each color may appear once in a ranking' });
export const ColorGuess = z.object({
  algo: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/).openapi({ description: 'The method that made the fits, in lower case (`gbl-lab-v1`: the staff browser\'s Lab-distance reading over a 14-color stand-in palette; the palette, the `exp(-d/40)` fit and the printed-part ranking are all part of this name, so changing any of them means a new name). The server applies its "sure" thresholds only to algos it knows (now: `gbl-lab-v1`). With any other algo the ranking still orders the chips and picks the starting color, but the card always says "Check color".', example: 'gbl-lab-v1' }),
  ranked: ranking(1).openapi({ description: 'Palette colors, best first, 1 to 12, each color at most once. Colors that do not exist for the named part are ignored; if none remain, catalog order and "Check color" apply.' }),
  printed: ranking(0).optional().openapi({ description: 'The same ranking judged as a printed part (its lightest areas, never a vivid color). Used instead of `ranked` when the named part number contains pb, pr or pat followed by a digit and this is present (the part is not known when the crop is read, so a client may send both).' }),
}).strict().openapi('ScannerColorGuess', { description: 'The browser\'s reading of the crop\'s color, worked out on the device from the untouched crop pixels. It is the client\'s own unverified claim: the server stamps it `source: client` when it stores it (a request may not send `source`; unknown keys anywhere in this object are rejected, and the whole card request fails with 400 `invalid_request`), limits it to the colors that exist for the named part, and uses it to pick the starting color and the three chips. "Check color" is skipped for an untouched card when the algo is known, the top fit is at least 0.40, and the runner-up fit is at most 0.8 of the top (or the part comes in one color). Nothing here is ever a reason for a color the Catalog does not allow.' });
export const StoredColorGuess = z.object({
  algo: z.string().nullable().openapi({ description: 'The algo the client sent; null on a guess stored before algo existed (treated as unknown).' }),
  source: z.literal('client').openapi({ description: 'Always `client`: stamped by the server, never taken from the request.' }),
  ranked: z.array(RankedColor).max(12), printed: z.array(RankedColor).max(12).optional(),
}).openapi('ScannerStoredColorGuess', { description: 'A color guess as stored on the `card.added` event.' });

export const Piece = z.object({ part_no: z.string(), name: raw('display_name'), display_name: DisplayName('The piece name'), color_id: ColorId,
  color_name: raw('color_display_name'), color_display_name: DisplayName('The color name'), qty: z.number().int().min(1) }).strict().openapi('ScannerPiece');
export const MissingFound = z.object({ part_no: z.string(), name: raw('display_name'), display_name: DisplayName('The piece name'), color_id: ColorId,
  color_name: raw('color_display_name'), color_display_name: DisplayName('The color name'), batch_name: z.string(), drawer_code: z.string() }).strict().openapi('ScannerMissingFound');
const FigLink = z.object({ fig_card_id: CardId, fig_batch_id: BatchId, fig_name: raw('fig_display_name'), fig_display_name: DisplayName('The held fig name'), batch_name: z.string(), drawer_code: z.string() }).strict().openapi('ScannerFigLink');

// Card-data v2 item 2 (BRIEF-card-data-v2 §7a, API-RULES §8.3): include[]=values is a request the server may refuse, and says so.
export const VALUES_REASONS = ['role', 'store_policy', 'not_requested'] as const;
export const ValuesStatus = z.object({
  requested: z.boolean().openapi({ description: '`include[]=values` was sent on this request.' }),
  granted: z.boolean().openapi({ description: 'Per-part values are in this response. With `granted: true`, `value_cents: null` means only "no price data".' }),
  reason: z.enum(VALUES_REASONS).nullable().openapi({ 'x-extensible': true, description: 'Why values were not sent; null when granted. `not_requested`: no `include[]=values`. `role`: the caller\'s role may not see part values (sorters). `store_policy`: reserved, not sent yet (no per-store value policy exists). Clients must handle unknown reasons as "not granted".' }),
}).openapi('ScannerValuesStatus', { description: 'Outcome of `include[]=values`, so a client can tell "not requested", "refused" and "no price data" apart without guessing from missing fields. UI rule: part values are shown only in the fig value area; a client must not render `value_cents` anywhere else, and sorters see money only there.' });

export const CardDisplay = z.object({
  drawer_label: z.string().nullable().openapi({ description: '"Drawer " and the drawer\'s first typed spelling in this batch (`drawer_code_entered`, trimmed, spaces collapsed), exactly as the screens show it; not the matching key. Null when the card has no drawer.', example: 'Drawer test-a1' }),
  photo_label: z.string().nullable().openapi({ description: 'Exactly as the screens show it: "Photo 1 · Box 4"; without a box "Photo 1". Null when the card has no photo.', example: 'Photo 1 · Box 4' }),
  created_at_text: z.string().openapi({ example: 'Nov 30, 6:41 AM' }),
  created_at_local: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/).openapi({ description: '`created_at` with the store\'s UTC offset at that moment (RFC 3339, whole seconds).', example: '2026-11-30T06:41:00-06:00' }),
  time_zone: TimeZone.openapi({ description: 'The store\'s IANA time zone used for the text (from GET /scanner/store).', example: 'America/Chicago' }),
}).strict().openapi('ScannerCardDisplay', { description: 'Server-made display text in the store\'s time zone and locale (card-data v2 step 5). Show it as-is; never recompute it. Raw values (`created_at` in UTC, `drawer_code`, `photo_number`, `box`) stay on the card.' });
export const BatchDisplay = z.object({
  name: z.string().max(60).openapi({ description: 'Same as `batch.name` (the server already made the L-02 auto-name).' }),
  created_at_text: z.string().openapi({ example: 'Mon Nov 30, 6:12 AM' }),
  finished_at_text: z.string().nullable().openapi({ description: 'Null until the batch is finished.' }),
  processed_at_text: z.string().nullable().openapi({ description: 'Null until the batch is processed.' }),
  time_zone: TimeZone.openapi({ description: 'The store\'s IANA time zone used for the text (from GET /scanner/store).', example: 'America/Chicago' }),
}).strict().openapi('ScannerBatchDisplay', { description: 'Server-made display text in the store\'s time zone and locale (card-data v2 step 5). Raw UTC times stay on the batch.' });

export const Card = z.object({
  id: CardId, object: z.literal('card'), batch_id: BatchId, photo_id: orNull(PhotoId),
  photo_number: z.number().int().nullable().openapi({ description: 'For "Photo 1 · Box 4"' }), box: z.number().int().min(1).nullable(),
  drawer_code: DrawerCode, parent_card_id: orNull(CardId), item_type: z.enum(['P', 'M']), state: CardState, identify: Identify,
  pick: z.number().int().min(0).max(4).nullable(), chosen: orNull(Candidate), qty: z.number().int().min(1).max(9999),
  color_id: orNull(ColorId), colors: z.array(Color).max(3).openapi({ description: 'The three chips: the best guesses limited to colors that exist for the part (catalog order when there is no guess). A color picked from More colors takes the first chip.' }),
  valid_colors: z.array(Color).openapi({ description: 'Every color that exists for the part, for the More colors grid (alphabetical, score null).' }),
  color_source: orNull(ColorSource).openapi({ description: 'Who chose `color_id`: the sorter, the device\'s unverified guess, or the first catalog color. An approved card with `guess` or `catalog` was approved without the sorter picking its color. null for minifigs and cards with no part picked.' }),
  note: z.string().max(200), badges: z.array(Badge).openapi({ description: 'Badge ids in display order (most important first): the same order as `badge_details`, matched by position (`badges[i]` is `badge_details[i].id`).' }),
  badge_details: z.array(BadgeInfo).openapi({ description: 'The same badges as `badges`, with their display text, in display order (most important first), matched by position: `badge_details[i].id` is `badges[i]`. The same objects as GET /scanner/badges, so a client need not join the two.' }),
  allowed_decisions: z.array(Decision), held: z.boolean(),
  hold_reason: z.enum(['missing_piece', 'other']).nullable(), help_text: z.string().nullable(),
  merges_into: orNull(CardId).openapi({ description: 'The earlier approved card this one adds to ("+2 to existing lot")' }),
  fig_piece_count: z.number().int().min(0).nullable().openapi({ description: 'How many pieces the catalog knows for this minifig (0: Part out is not offered). null for parts.' }),
  fig_pieces: z.array(Piece).nullable()
    .openapi({ description: 'The pieces in this minifig, for everyone (no values). null for parts.' }),
  minifig: z.object({ fig_value_cents: Cents, part_out_value_cents: Cents, currency: Currency, suggestion: z.enum(['keep', 'part_out']).nullable(),
    suggestion_reason: z.enum(['higher', 'close', 'missing_values']), pieces_known: z.number().int().min(0), pieces_valued: z.number().int().min(0), new_lot_pieces: z.number().int().min(0),
    piece_values: z.array(z.object({ part_no: z.string(), color_id: ColorId, value_cents: Cents })),
    missing_value_cents: Cents.optional(), net_if_ordered_cents: Cents.optional(), present_parts_value_cents: Cents.optional(), order_suggestion: z.enum(['order_piece', 'part_out']).nullable().optional() }).nullable()
    .openapi({ description: 'This minifig card\'s own values (whole fig, each piece, the parts total) and the keep / part-out suggestion. Sent to the sorter, team and admin roles by name (Chris, Nov 29 9:16 PM); any other role gets null. null for parts. Batch, finish and per-part values stay team and admin only. On a held fig with named missing pieces, team and admin also get missing_value_cents, net_if_ordered_cents, present_parts_value_cents and order_suggestion (L-56); sorters never do.' }),
  missing_pieces: z.array(Piece).max(10).nullable()
    .openapi({ description: 'The pieces a held fig is missing, when the sorter named them. null otherwise. No values.' }),
  missing_found: z.array(MissingFound).nullable().openapi({ description: 'A held fig only: its named missing pieces that were found and set aside, with the batch and drawer each went to (derived from the completion events; no money). The fig stays held. null when none.' }),
  fig_match: orNull(FigLink).openapi({ description: 'The batch owner\'s held fig this undecided part would finish, or null. Same owner only (L-56).' }),
  completes: orNull(FigLink).openapi({ description: 'The held fig this set-aside piece was used for, or null.' }),
  order_refs: z.array(z.string().min(1).max(40)).max(10).optional().openapi({ description: 'Open-order references for this part. Sent only to the team and admin roles, and only on an order_needs card. Omitted for sorters. No amounts.' }),
  value_cents: Cents.optional().openapi({ description: 'Per-part value, only with include[]=values and only for the team and admin roles: never sent to sorters.' }),
  currency: Currency.optional().openapi({ description: 'Sent with value_cents (team and admin only).' }),
  display: CardDisplay,
  values: ValuesStatus.openapi({ description: 'Whether this card carries per-part values (`include[]=values`), and why not. Write routes take no `include[]`, so their card says `not_requested`.' }),
  name_rules_version: NameRulesVersion, created_at: Timestamp, updated_at: Timestamp,
}).strict().openapi('ScannerCard');

export const Batch = z.object({
  id: BatchId, object: z.literal('batch'), name: z.string().max(60), status: BatchStatus, condition: Condition, note: z.string().max(500),
  owner: z.object({ id: UserId, name: z.string() }), counts: Counts,
  estimated_value_cents: Cents.optional().openapi({ description: 'Batch value from Parts and Orders data; null when unknown. Only for the team and admin roles: omitted for sorters, who never see prices.' }),
  currency: Currency.optional().openapi({ description: 'Sent with estimated_value_cents (team and admin only).' }),
  current_drawer: orNull(DrawerCode), exports: z.number().int(), last_seq: z.number().int(), created_at: Timestamp, updated_at: Timestamp,
  finished_at: orNull(Timestamp), processed_at: orNull(Timestamp), name_rules_version: NameRulesVersion, display: BatchDisplay,
  drawers: z.array(Drawer).optional().openapi({ description: 'Only with expand[]=drawers' }),
  cards: z.array(Card).optional().openapi({ description: 'Only with expand[]=cards' }),
}).strict().openapi('ScannerBatch');

export const FinishSummary = z.object({
  object: z.literal('finish_summary'), batch: Batch, parts: z.number().int(), lots: z.number().int(), drawers: z.number().int(),
  new_lots: z.number().int(), held_figs: z.number().int(),
  estimated_value_cents: Cents.optional().openapi({ description: 'Only for the team and admin roles: omitted for sorters, who never see prices.' }),
  currency: Currency.optional().openapi({ description: 'Sent with estimated_value_cents (team and admin only).' }),
}).openapi('ScannerFinishSummary');

export const EventType = z.enum(['batch.created', 'batch.renamed', 'batch.noted', 'drawer.opened', 'photo.taken', 'card.added', 'card.updated', 'card.edited',
  'card.decided', 'card.reopened', 'batch.finished', 'batch.reopened', 'batch.exported', 'batch.processed']).openapi('ScannerEventType');
export const Event = z.object({
  id: z.string().regex(/^evt_/), seq: z.number().int().min(1), type: EventType,
  payload: z.record(z.string(), z.unknown()).openapi({ description: 'Depends on `type`. `card.added` from the card request: see ScannerCardAddedPayload (it includes the stored `color_guess`). `card.edited`: see ScannerCardEditedPayload.', 'x-payload-by-type': { 'card.added': { $ref: '#/components/schemas/ScannerCardAddedPayload' }, 'card.edited': { $ref: '#/components/schemas/ScannerCardEditedPayload' } } } as never),
  user_id: UserId, key_id: z.string().nullable(), device_id: z.string().nullable(), at: Timestamp,
}).openapi('ScannerEvent');

export const Photo = z.object({ id: PhotoId, object: z.literal('photo'), number: z.number().int().min(1), drawer_code: DrawerCode, boxes: z.number().int().min(1).max(200) }).strict().openapi('ScannerPhoto');

export const Export = z.object({
  id: ExportId, object: z.literal('export'), batch_id: BatchId, format: z.enum(['bsx', 'csv', 'json']),
  file_name: z.string().regex(/^scan-[a-z0-9-]+-\d{8}-\d{4}(-\d+)?\.(bsx|csv|json)$/), lots: z.number().int(),
  left_out: z.number().int().openapi({ description: 'Approved lots left out because a color or part number is missing' }),
  at_seq: z.number().int(), download_url: z.string(), created_at: Timestamp,
}).strict().openapi('ScannerExport');

export const ExportJson = z.object({
  object: z.literal('export_file'), batch: z.object({ id: BatchId, name: z.string(), condition: Condition }),
  lots: z.array(z.object({ part_no: z.string(), item_type: z.enum(['P', 'M']), color_id: ColorId, color_name: z.string(), name: z.string(),
    qty: z.number().int(), condition: Condition, drawer_code: DrawerCode, drawer_code_entered: DrawerCodeEntered, note: z.string(),
    color_source: orNull(ColorSource).openapi({ description: 'Who chose the lot\'s color (the weakest among its cards: catalog, guess, sorter). null for minifigs. The CSV carries it as the last column, `Color source`; BSX has no field for it.' }) })),
}).openapi('ScannerExportFile');

export const Find = z.object({
  object: z.literal('find'), type: z.enum(['held', 'parts_we_need', 'fig_completion']), card_id: CardId, batch_id: BatchId, batch_name: z.string(),
  part_no: z.string().nullable(), name: raw('display_name'), display_name: DisplayName('The part or minifig name'), color_id: orNull(ColorId), drawer_code: DrawerCode, reason: z.string().nullable(),
  order_ref: z.string().max(40).nullable().openapi({ description: 'The open order this set-aside part is for, or null. This list is team and admin only. No amount.' }),
  missing_found: z.array(MissingFound).nullable().openapi({ description: 'type=held only: pieces of this held fig that were found and set aside, with the batch and drawer. null otherwise.' }),
  missing_pieces: z.array(Piece).max(10).nullable()
    .openapi({ description: 'type=held only: the pieces the sorter named as missing, as on the card. null when none were named or for other types. No values.' }),
  fig_card_id: orNull(CardId), fig_batch_id: orNull(BatchId), fig_batch_name: z.string().nullable(), fig_drawer_code: z.string().nullable(), fig_name: z.string().nullable()
    .openapi({ deprecated: true, description: `fig_completion only: the held fig this piece was found for, in its own batch and drawer. null otherwise. ${RAW} Use \`fig_display_name\`.` }),
  fig_display_name: z.string().min(1).nullable().openapi({ description: 'fig_completion only: the held fig name, cleaned by the name rules (API-RULES §18). null otherwise.' }),
  at: Timestamp,
}).openapi('ScannerFind');

export const PartOutResult = z.object({ object: z.literal('part_out'), fig: Card, pieces: z.array(Card) }).openapi('ScannerPartOutResult');
export const UndoPartOutResult = z.object({ object: z.literal('part_out_undone'), fig: Card, removed_card_ids: z.array(CardId) }).openapi('ScannerUndoPartOutResult');

export const AppendEventsResponse = z.object({
  acks: z.array(z.object({ client_event_id: z.string(), seq: z.number().int(), replayed: z.boolean() })),
  rejected: z.array(z.object({ client_event_id: z.string(), reason: z.enum(REJECT_REASONS).openapi({ 'x-extensible': true, description: 'Why this event was not stored. Clients show an unknown reason as a plain refusal.' }) })), last_seq: z.number().int(),
}).openapi('ScannerAppendEventsResponse');

// ---- request bodies (strict: unknown fields are refused, platform base #12) ----
export const CreateBatchBody = z.object({ condition: Condition, note: z.string().max(500).optional() }).strict().openapi('ScannerCreateBatchRequest');
export const UpdateBatchBody = z.object({ name: z.string().trim().min(1).max(60).optional(), note: z.string().max(500).optional() }).strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Send name or note' }).openapi('ScannerUpdateBatchRequest');
export const OpenDrawerBody = z.object({ code: drawerCodeInput('Any case.') }).strict().openapi('ScannerOpenDrawerRequest');
export const RecordPhotoBody = z.object({
  drawer_code: drawerCodeInput('Defaults to the current drawer when absent.').optional(),
  boxes: z.number().int().min(1).max(200).openapi({ description: 'Boxes kept after Looks good' }),
}).strict().openapi('ScannerRecordPhotoRequest');
export const CardMeta = z.object({
  photo_id: PhotoId.optional(), box: z.number().int().min(1).max(200).optional(), drawer_code: drawerCodeInput('Defaults to the photo\'s drawer, then the current drawer, when absent.').optional(), kind: z.enum(['part', 'fig']).optional(), color_guess: ColorGuess.optional(),
}).strict().openapi('ScannerCardMeta', { description: 'The JSON in the `meta` field of the card request (at most 2000 characters). Unknown keys are rejected. Anything invalid in it, `color_guess` included, fails the whole request with 400 `invalid_request` and makes no card: a bad hint is never dropped silently. `color_guess` is optional and only meaningful for `kind: part`; it is stored for fig cards too and not used.' });
export const CardAddedPayload = z.looseObject({
  card_id: CardId, photo_id: orNull(PhotoId), box: z.number().int().nullable(), drawer_code: DrawerCode, kind: z.enum(['part', 'fig']), identify: Identify, identify_call: z.number().int().min(1),
  color_guess: StoredColorGuess.optional().openapi({ description: 'Present when the card request carried a valid color guess: the client\'s ranking as sent, with `source: client` added by the server.' }),
}).openapi('ScannerCardAddedPayload', { description: 'The `payload` of a `card.added` event made by the card request. Cards made by part-out and as-fig carry more fields (parent card, qty, color); the event log is append-only and readers must ignore keys they do not know.' });
/** The card fields a card.edited event can change (the reducer's edit rules; the edge publishes them as field names, N5). */
export const EDITABLE_FIELDS = ['qty', 'color_id', 'pick', 'part_no', 'note'] as const;
export const CardEditedPayload = z.looseObject({
  card_id: CardId, field: z.enum(EDITABLE_FIELDS).openapi({ description: 'Which card field changed, by its field name.' }),
  to: z.unknown().openapi({ description: 'The new value: a whole number for `qty`, a color id or null for `color_id`, a candidate index 0-4 for `pick`, a part number for `part_no` (with `name` and `item_type` beside it), text for `note`.' }),
}).openapi('ScannerCardEditedPayload', { description: 'The `payload` of a `card.edited` event (sent by a device, or written by the edit route). One field per event, so every color correction is logged.' });
const CropFile = z.custom<File>((v) => typeof File !== 'undefined' && v instanceof File, { message: 'crop must be an image file' })
  .openapi({ type: 'string', format: 'binary', description: 'One cropped part: a JPEG, max 300 KB and 1024 px on its long side. Held in memory for one call, never stored.' });
export const CreateCardForm = z.object({
  crop: CropFile,
  meta: z.string().max(2000).openapi({
    contentMediaType: 'application/json', contentSchema: { $ref: '#/components/schemas/ScannerCardMeta' },
    description: 'A JSON object serialized as text (a plain form field, not a file part), shaped as ScannerCardMeta. Invalid JSON or a bad field is 400 `invalid_request`.',
    example: '{"photo_id":"pho_Hn3kW8qZ2xPm5RtL","box":4,"color_guess":{"algo":"gbl-lab-v1","ranked":[{"color_id":5,"fit":0.9},{"color_id":11,"fit":0.3}]}}' } as never),
}).openapi('ScannerCreateCardForm');
export const RetryIdentifyForm = z.object({ crop: CropFile }).openapi('ScannerRetryIdentifyForm');
export const UpdateCardBody = z.object({
  qty: z.number().int().min(1).max(9999).optional(), color_id: ColorId.optional(), pick: z.number().int().min(0).max(4).optional(),
  part_no: PartNo.optional(), note: z.string().max(200).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: 'Send at least one field' }).openapi('ScannerUpdateCardRequest');
export const DecisionBody = z.object({ state: Decision }).strict().openapi('ScannerDecisionRequest');
export const PartOutBody = z.object({
  pieces: z.array(z.object({ part_no: PartNo, color_id: ColorId, qty: z.number().int().min(1).max(99).optional(), name: z.string().max(200).optional() }).strict()).min(1).max(50).optional(),
}).strict().openapi('ScannerPartOutRequest');
export const HoldBody = z.object({ reason: z.enum(['missing_piece', 'other']),
  missing: z.array(z.object({ part_no: PartNo, color_id: ColorId, qty: z.number().int().min(1).max(99) }).strict()).min(1).max(10).optional()
    .openapi({ description: 'Optional (slice 6c.4): which of this fig\'s pieces are missing. Each must be a piece of this fig in the catalog, else 400.' }),
}).strict().openapi('ScannerHoldRequest');
export const UseForFigBody = z.object({ fig_card_id: CardId, fig_batch_id: BatchId }).strict().openapi('ScannerUseForFigRequest');
export const NeedHelpBody = z.object({ text: z.string().trim().min(1).max(500) }).strict().openapi('ScannerNeedHelpRequest');
export const CreateExportBody = z.object({ format: z.enum(['bsx', 'csv', 'json']) }).strict().openapi('ScannerCreateExportRequest');
export const AppendEventsBody = z.object({
  events: z.array(z.object({
    client_event_id: z.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/),
    type: z.string().max(40).openapi({ description: 'Allowed from a device: batch.renamed, batch.noted, drawer.opened, photo.taken, card.edited, card.decided, card.reopened. Anything else comes back in `rejected`.' }),
    device_id: z.string().max(64).optional(), payload: z.record(z.string(), z.unknown()),
  }).strict()).min(1).max(200),
}).strict().openapi('ScannerAppendEventsRequest');
