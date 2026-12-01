#!/usr/bin/env node
// Generates slices/bricqer-shape-map.md (platform job P, map file): every old -> new path, field, query parameter, enum
// value and error in the v2 scanner contract, one per line, so the review can check the rename one to one.
// Usage: node scripts/bricqer-shape-map.mjs --codes codes.txt [--client public/scanner/js] [--sources "text"] spec1.json [spec2.json ...] > slices/bricqer-shape-map.md
// Several specs may be given (for example main plus the open PRs' heads); the map is their union. Mechanical rules from
// API-STANDARDS-BRICQER-ALIGNED Rev 7 §1, §3, §5, §6, with the P addenda: rulings O-1 to O-9 (addendum 6) and A&S's
// C1-C10 (addendum 7, which wins). Values the rules can't place are flagged FLAG for the API Manager. Also lists every client
// place that reads an error-body member (`--client <dir>`), since those switch to status plus field key in P.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const args = process.argv.slice(2);
let codesFile = null; let sources = null; let clientDir = null; const specs = [];
for (let i = 0; i < args.length; i++) if (args[i] === '--codes') codesFile = args[++i]; else if (args[i] === '--sources') sources = args[++i]; else if (args[i] === '--client') clientDir = args[++i]; else specs.push(args[i]);
if (!specs.length) { console.error('give at least one spec'); process.exit(2); }
const docs = specs.map((f) => JSON.parse(readFileSync(f, 'utf8')));

const SINGULAR = { batches: 'batch', cards: 'card', drawers: 'drawer', photos: 'photo', exports: 'export', events: 'event', finds: 'find', badges: 'badge' };
const camel = (s) => s.replace(/[_-]([a-z0-9])/g, (_, c) => c.toUpperCase());
const SCOPES = /^[a-z_]+:[a-z_]+$/; // scope strings stay (C1)
const upper = (v) => v.toUpperCase().replace(/[-.\s]/g, '_');

// ---------- paths ----------
const newPath = (p) => {
  if (p.endsWith('/openapi.json')) return p; // O-1: a file, kept as is with no trailing slash
  return `${p.split('/').map((seg) => SINGULAR[seg] ?? seg).join('/')}/`;
};
const paths = new Map(); // "METHOD old" -> {new, opId}
const params = new Map(); // "query name" -> {ops, schema} (schema may be a $ref; deref'd when listed)
for (const d of docs) for (const [p, item] of Object.entries(d.paths)) for (const [m, op] of Object.entries(item)) {
  if (!['get', 'post', 'patch', 'put', 'delete'].includes(m)) continue;
  paths.set(`${m.toUpperCase()} /api/v1${p}`, { neu: `${m.toUpperCase()} /api/v1${newPath(p)}`, op: op.operationId });
  for (const pr of [...(item.parameters ?? []), ...(op.parameters ?? [])]) {
    if (pr.in !== 'query' && pr.in !== 'header') continue;
    const k = `${pr.in} ${pr.name}`; if (!params.has(k)) params.set(k, { ops: new Set(), schema: pr.schema });
    params.get(k).ops.add(op.operationId);
  }
}

// ---------- fields and enums (walk every component schema) ----------
const fields = new Map(); // "Schema.path.name" -> new name
const enums = new Map(); // "Schema.path\tvalue" -> {neu, token}
const events = new Map(); // old event type -> new
const flagMap = new Map(); // where -> {values, text}: values the rules can't place (O-4: flagged for the API Manager)
const flag = (where, v, text) => { const f = flagMap.get(where) ?? { values: [], text }; f.values.push(v); flagMap.set(where, f); };
const deref = (d, s) => (s && s.$ref ? d.components.schemas[s.$ref.split('/').pop()] : s);
function walk(d, s, where, seen = new Set()) {
  if (!s || typeof s !== 'object') return;
  if (s.$ref) return; // referenced schemas are walked on their own
  if (seen.has(s)) return; seen.add(s);
  if (Array.isArray(s.enum)) for (const v of s.enum) if (typeof v === 'string') enums.set(`${where}\t${v}`, enumNew(v, where));
  for (const k of ['allOf', 'anyOf', 'oneOf']) for (const x of s[k] ?? []) walk(d, x, where, seen);
  if (s.items) walk(d, s.items, `${where}[]`, seen);
  if (s.additionalProperties && typeof s.additionalProperties === 'object') walk(d, s.additionalProperties, `${where}{}`, seen);
  for (const [name, sub] of Object.entries(s.properties ?? {})) {
    fields.set(`${where}.${name}`, fieldNew(name, where, deref(d, sub)));
    walk(d, sub, `${where}.${name}`, seen);
  }
}
function fieldNew(name, where, sub) {
  if (where === 'Problem' || where.startsWith('Problem.')) return name === 'detail' ? 'detail (DRF body, see Errors)' : '(removed: DRF error body has no other members, O-5/C3)';
  if (name === 'object') return '(removed: objects drop `object`, §5.2)';
  if (name === 'has_more' || name === 'next_cursor') return '(removed: `page` object, §3.1)';
  if (name === 'data' && /List$/.test(where)) return 'results (inside the paged list body, §3.1)';
  if (name.endsWith('_cents')) return `${camel(name.slice(0, -6))} (2-decimal string, §5.4)`;
  if (where === 'ScannerMe' && name === 'store_known') return 'storeKnown (C1)';
  return camel(name);
}
/** O-9: `card.parted_out` -> `scanner:cardPartedOut`. */
const eventNew = (v) => `scanner:${v.split(/[._]/).map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('')}`;
function enumNew(v, where) {
  const keep = (why) => ({ neu: v, token: why });
  if (/\.object$/.test(where)) return { neu: '(removed with `object`)', token: '' };
  if (where.startsWith('Problem.')) return { neu: '(removed: DRF error body, O-5)', token: '' };
  if (v.length === 1) return keep('single-letter domain code');
  if (SCOPES.test(v)) return keep('scope name');
  if (/\.currency$/.test(where)) return keep('outside code (ISO 4217)');
  if (/format$/i.test(where)) return keep('`format` value');
  if (/Version$|algo/i.test(where)) return keep('identifier value');
  if (/EventType$/.test(where)) { const n = eventNew(v); events.set(v, n); return { neu: n, token: '' }; }
  if (/\.tone$/.test(where)) return keep('presentation token, like the icon (ruling 2)');
  if (/key\.mode$/.test(where)) return keep('key environment token (ruling 1; A&S: from the stored key record, never the request)');
  return { neu: upper(v), token: '' };
}
for (const d of docs) for (const [name, s] of Object.entries(d.components.schemas)) walk(d, s, name);
// inline request bodies and responses on operations
for (const d of docs) for (const [p, item] of Object.entries(d.paths)) for (const [m, op] of Object.entries(item)) {
  if (!op || typeof op !== 'object' || !op.operationId) continue;
  for (const [ct, c] of Object.entries(op.requestBody?.content ?? {})) walk(d, c.schema, `${op.operationId} request (${ct})`);
  for (const [st, r] of Object.entries(op.responses ?? {})) for (const [ct, c] of Object.entries(r.content ?? {})) if (!c.schema?.$ref) walk(d, c.schema, `${op.operationId} ${st} (${ct})`);
}

// ---------- errors (O-5 and O-6 as amended by addendum 7, C1-C10) ----------
const codes = new Map();
if (codesFile) for (const line of readFileSync(codesFile, 'utf8').split('\n')) { const [st, code] = line.trim().split(/\s+/); if (code) codes.set(code, codes.get(code) ?? st); }
const NOT_AUTH = '403 `{"detail":"Authentication credentials were not provided."}`, byte-identical for every credential kind, no `WWW-Authenticate` (C2)';
const NO_PERM = '403 `{"detail":"You do not have permission to perform this action."}`; the reason (`role`, `store`, `scope`, `owner`) goes only to the internal `denied_by` log against `x-request-id` (C3)';
// code -> [new status and body, how a client tells it apart from other errors with that status]
const ERR = {
  unauthenticated: [NOT_AUTH, 'status 403, then `GET /me/` 403 (`isSignedOut`, C1)'],
  api_key_invalid: [NOT_AUTH, 'same (C2: one body)'],
  session_invalid: [NOT_AUTH, 'same (C2: one body)'],
  forbidden: [NO_PERM, 'status 403 with `GET /me/` 200; screens read role and store from `/me/` (C1)'],
  cross_origin_refused: ['403 `{"detail":"<its own same-site text>"}`, never the sign-in text', 'status 403 with `GET /me/` 200 (not signed out); never matched on text (C10)'],
  download_not_same_origin: ['403 `{"detail":"<its own same-site text>"}`', 'as above'],
  ambiguous_credentials: ['400 `["Send one credential: a session cookie or an API key, not both."]` (non-field list)', 'only 400 without a field key (ruling 3, A&S GO on conditions: decided on presence only, before any lookup, hash or compare; byte-identical for valid+valid, valid+bad and bad+bad; no side effects; collapses into the C2 403 if it ever moves after a credential check)'],
  invalid_request: ['400 field-keyed `{"<field>":["<message>"]}`: camelCase body fields, snake_case query names; zod messages mapped; values echoed only for choice fields, never for key/token/password/authorization/cookie/secret or over 64 chars (C6)', 'field key'],
  idempotency_key_missing: ['400 `{"Idempotency-Key":["This header is required."]}`', 'field key `Idempotency-Key` (ruling 4: the header name, as written)'],
  too_many_crops: ['400 `{"crop":["Send one crop per request."]}`', 'field key `crop` (the form file field)'],
  not_found: ['404 `{"detail":"Not found."}`, byte-identical for a missing id, another store\'s or another sorter\'s id, and unrouted `/api/v1/*` paths (JSON, not HTML) (C5)', 'status'],
  method_not_allowed: ['405 `{"detail":"Method \\"<M>\\" not allowed."}` + `Allow` (§6.1)', 'status'],
  body_too_large: ['413 `{"detail":"<today\'s message>"}`', 'SAME-STATUS (413)'],
  crop_too_large: ['413 `{"crop":["<today\'s message>"]}`', 'field key `crop`'],
  image_data_refused: ['415 `{"detail":"<today\'s message>"}`', 'SAME-STATUS (415)'],
  unsupported_media_type: ['415 `{"detail":"Unsupported media type \\"<type>\\" in request."}` (DRF text)', 'SAME-STATUS (415)'],
  constraint_violation: ['422 `{"detail":"<today\'s message>"}`', 'SAME-STATUS (422)'],
  idempotency_mismatch: ['422 `{"Idempotency-Key":["<today\'s message>"]}`', 'field key `Idempotency-Key` (ruling 4)'],
  write_conflict: ['409 `{"detail":"<today\'s message>"}` + `Retry-After`', 'the only 409 with `Retry-After` (ruling 5); api.js waits and retries (C7)'],
  open_batch_exists: ['409 `{"batch":["<today\'s message>"]}`', 'field key `batch` (ruling 5)'],
  cards_undecided: ['409 `{"card":["<today\'s message>"]}`', 'field key `card` (ruling 5)'],
  pieces_decided: ['409 `{"pieces":["<message with decided and total, for display only>"]}`', 'field key `pieces` (ruling 5; counts in the text only, never parsed)'],
  fig_in_flight: ['409 `{"fig":["<today\'s message>"]}`', 'field key `fig` (ruling 5)'],
  retry_not_needed: ['409 `{"card":["<today\'s message>"]}`', 'field key `card` (ruling 5)'],
  rate_limited: ['429 `{"detail":"Request was throttled. Expected available in N seconds."}` + `Retry-After`; `RateLimit-*` kept (addendum 1 §2, C7)', 'SAME-STATUS (429); clients only wait on `Retry-After`'],
  id_service_busy: ['429 `{"detail":"<today\'s message>"}` + `Retry-After`; `card_id` dropped (the client keys the retry on the card id in its own request path)', 'SAME-STATUS (429); clients only wait on `Retry-After`'],
  id_service_error: ['502 `{"detail":"<today\'s message>"}`', 'status'],
  id_service_timeout: ['504 `{"detail":"<today\'s message>"}`', 'status'],
  internal: ['500 `{"detail":"<today\'s message>"}`', 'status'],
  catalog_not_configured: ['503 `{"detail":"<today\'s message>"}` + `Retry-After` (C7)', 'SAME-STATUS (503)'],
  recognizer_not_configured: ['503 `{"detail":"<today\'s message>"}` + `Retry-After` (C7)', 'SAME-STATUS (503)'],
  decision_not_allowed: ['409 `{"state":["<today\'s message>"]}`', 'field key `state` (the request field)'],
};
const errNew = (code, st) => ERR[code] ?? (st === '409' ? ['409 `{"detail":"<today\'s message>"}`', 'SAME-STATUS (409): text only, never branched on (ruling 5)'] : [`${st} \`{"detail":"<today's message>"}\``, 'status']);
// Extra members clients use today (O-5: dropped; each needs a ruling or a field key)
const EXTRA = { open_batch_exists: '`batch_id` dropped: new-batch.js finds the open batch with `GET batch/?owner=ME&status=OPEN`', cards_undecided: '`first_card_id`, `count` dropped: finish-flow gets the first undecided card with `GET batch/{id}/card/?state=UNDECIDED` (first result in the list order)',
  pieces_decided: '`decided`, `total` dropped: in the message text only; a card re-read gives the numbers', write_conflict: '`retry_after_s` dropped (`Retry-After` only, C7)', batch_event_limit: '`limit` dropped', retry_not_needed: '`card_id` dropped: the card id is in the request path', fig_in_flight: 'fig-name.js treats it as "already naming"' };

// ---------- client places that read error-body members ----------
const clientHits = [];
if (clientDir) {
  const files = []; const walkDir = (dir) => { for (const n of readdirSync(dir)) { const f = join(dir, n); if (statSync(f).isDirectory()) walkDir(f); else if (f.endsWith('.js')) files.push(f); } };
  walkDir(clientDir);
  for (const f of files.sort()) readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    const m = [...line.matchAll(/problem\??\.(\w+)|problem\?\.\[|PROBLEM\[[^\]]*code\]|\.need\b/g)].map((x) => x[1] ?? x[0]);
    if (m.length) clientHits.push(`| \`${relative(join(clientDir, '..', '..', '..'), f)}:${i + 1}\` | ${[...new Set(m)].map((x) => `\`${x}\``).join(', ')} |`);
  });
}

// ---------- output ----------
const out = [];
const ver = [...new Set(docs.map((d) => d.info.version))].join(', ');
out.push('# Bricqer-shape rename map (platform job P)', '',
  `Generated by \`scripts/bricqer-shape-map.mjs\` from ${docs.length} contract file(s) (version ${ver}): ${sources ?? specs.map((f) => `\`${f.split('/').pop()}\``).join(', ')}.`,
  'Rules: API-STANDARDS-BRICQER-ALIGNED Rev 7 (C1, C2, C5) §1 (paths), §3 (paging, filters), §5 (fields, enums, money, times), §6 (errors); P brief and addenda 1, 2, 6 (rulings O-1 to O-9) and 7 (O-5 and O-6 as amended by A&S C1-C10; it wins). Clean rename: no aliases, no Deprecation headers; contract version 0.2.0-draft1.',
  'Our API is an independent product built on the same conventions as Bricqer\'s API. Database column names and stored values do not change; every name is mapped at the API edge (views) only. No D1 schema, migration, binding or delete change.', '');
out.push('## Contract', '', '| old | new |', '|---|---|', `| info.version ${ver} | 0.2.0-draft1 (pre-release minor bump, breaking; CHANGELOG says so) |`,
  '| `Authorization: Bearer <key>` (API keys) | `Authorization: Api-Key <key>` (A&S GO); session cookie unchanged |',
  '| `Content-Type: application/problem+json` on errors | `application/json` (DRF bodies, O-5) |',
  '| `x-request-id` header; `request_id` in error bodies | header kept; body member removed (O-5) |',
  '| 401 + `WWW-Authenticate` when not signed in | 403 one body, no `WWW-Authenticate` (O-6, C2) |',
  '| error headers | `Cache-Control: private, no-store`, `Vary: Cookie, Authorization`, `nosniff`, `x-request-id`; no ETag (C8) |', '');
out.push(`## Paths (${paths.size})`, '', 'Old paths stop routing. An unrouted `/api/v1/*` path answers the JSON 404 `{"detail":"Not found."}` (C5, not HTML). New: app root `GET /api/v1/scanner/` lists the resources; every route answers `OPTIONS` (DRF metadata + `Allow`); every GET answers `HEAD`. O-1: `openapi.json` is kept with no trailing slash. O-2: the three export routes are renamed only, same behavior (the one-request export is PR E after P).', '', '| operationId | old | new |', '|---|---|---|');
for (const [k, v] of [...paths].sort((a, b) => a[0].localeCompare(b[0]))) out.push(`| ${v.op} | \`${k}\` | \`${v.neu}\`${v.neu.endsWith('openapi.json') ? ' (kept, O-1)' : ''} |`);
out.push('', `## Query and header parameters (${params.size})`, '', 'Query names stay snake_case (§5.1). Cursor paging becomes page numbers (§3.1-3.2). Unknown query parameters are ignored (A&S GO). O-7: choice values are UPPER_CASE, the same values the responses use, with no case folding (`?state=HELD`; `?state=held` is a 400 field error); token values (O-4, e.g. `format=bsx`) stay lowercase.', '', '| parameter | used by | new |', '|---|---|---|');
for (const [k, v] of [...params].sort()) {
  const [where, name] = k.split(' ');
  const sch = deref(docs[0], v.schema); const items = deref(docs[0], sch?.items);
  const choices = sch?.enum ?? items?.enum; // F1 (#62 review): $ref enums too (listBatches `status` is $ref ScannerBatchStatus)
  const tok = /format/.test(name);
  const neu = name === 'cursor' ? '(removed) `page=N`' : name === 'limit' ? '(removed) page size fixed at 100; a `page_size` sent anyway is an unknown parameter and ignored (§3.2), so it is not documented'
    : name === 'Authorization' ? '`Api-Key <key>`' : name === 'after_seq' ? '`seq__gt` (O-3: same meaning, strictly greater; every client call moves in P, with a test)'
    : choices ? `${name} (unchanged); values ${tok ? 'kept as tokens' : 'UPPER_CASE (O-7)'}: ${choices.map((c) => `\`${tok || c.length === 1 ? c : upper(c)}\``).join(', ')}` : `${name} (unchanged)`;
  out.push(`| ${where} \`${name}\` | ${[...v.ops].sort().join(', ')} | ${neu} |`);
}
out.push('| (new) query `page` | every list | 1-based page number |', '');
out.push(`## Fields (${fields.size})`, '', 'camelCase keys (§5.1); `*_cents` integers become 2-decimal strings named without `Cents` plus `currency` (§5.4); times become ISO 8601 with the store offset (§5.5); lists become `{"page":{count,number,size,links{next,previous}},"results":[]}` (§3.1).', '', '| schema.field | new |', '|---|---|');
for (const [k, v] of [...fields].sort()) out.push(`| \`${k}\` | ${v.includes(' ') ? v : `\`${v}\``} |`);
out.push('', `## Enum values (${enums.size})`, '', 'States, kinds and choices become UPPER_CASE (§5.3). Protocol tokens and outside codes are kept as they are (O-4): scope names, `format` values, content MIME values, single-letter domain codes, identifier values, currency codes, icon tokens. Badge ids are choices, so UPPER_CASE (O-8). Event types follow O-9.', '', '| where | old | new | kept as token |', '|---|---|---|---|');
for (const [k, v] of [...enums].sort()) { const [w, old] = k.split('\t'); out.push(`| \`${w}\` | \`${old}\` | ${v.neu.includes(' ') ? v.neu : `\`${v.neu}\``} | ${v.token} |`); }
out.push('', `## Event types (${events.size}, O-9)`, '', '`<area>:<camelVerb>` with the app as the area. The same names go in the events list `type`, its filter and any later SSE stream. Stored event rows keep today\'s values; the mapping is at the API edge.', '', '| old | new |', '|---|---|');
for (const [o, n] of [...events].sort()) out.push(`| \`${o}\` | \`${n}\` |`);
out.push('', `## Errors (${codes.size})`, '', 'Codes from `slices/bricqer-shape-map-codes.txt` (every `problem(status, code)` call and registered problem title in `apps/scanner/src`). Bodies become exactly DRF: `{"detail":...}`, `{"<field>":[...]}` or `[...]`, with no other keys (O-5). Clients switch on status plus field key, never on `code` (gone) or `detail` text (C10).', '', '| old code | old status | new status and body | told apart by | extra members today (dropped) |', '|---|---|---|---|---|');
for (const [c, st] of [...codes].sort()) { const [b, t] = errNew(c, st); out.push(`| \`${c}\` | ${st} | ${b} | ${t} | ${EXTRA[c] ?? ''} |`); }
out.push('| drawer-code reasons (`drawer_code_too_long`, `drawer_code_invalid_character`, `drawer_code_blank`, L-64) | 400 | `{"code":["<today\'s message>"]}` under the drawer-code field key; shown inline, never branched on | field key | `errors[]` |');
out.push('| (unrouted `/api/v1/*` path) | 404 | `{"detail":"Not found."}` JSON (C5) | status | |', '');
const groups = new Map();
for (const [c, st] of codes) { const [b, t] = errNew(c, st); if (t.startsWith('SAME-STATUS')) { const s2 = b.slice(0, 3); groups.set(s2, [...(groups.get(s2) ?? []), c]); } }
out.push('## Same-status errors (ruling 5, API Manager review of #62)', '', 'Only six 409s are branched on by screens, each told apart by status plus field key (or `Retry-After`). Everything else below is `{"detail":...}` only: screens show the text and never branch (C10); 429 and 503 wait on `Retry-After`. Rule for later codes: within one operation no two 409s share a field key, and no error body carries data the client needs; the client re-reads it with a GET. P adds one contract test per code below (status plus key) and a check that no operation has two 409s with the same key.', '', '| code | operation | told apart by | client action |', '|---|---|---|---|');
const BRANCH = [
  ['write_conflict', 'any write', '409 + `Retry-After` (the only 409 that sends it)', 'api.js waits and retries with the same Idempotency-Key (C7)'],
  ['open_batch_exists', 'POST `batch/`', '`{"batch":[...]}`', 'new-batch.js finds the open batch with `GET batch/?owner=ME&status=OPEN`'],
  ['cards_undecided', 'POST `batch/{batch_id}/finish/`', '`{"card":[...]}`', 'finish-flow gets the first undecided card with `GET batch/{batch_id}/card/?state=UNDECIDED`'],
  ['pieces_decided', 'POST `card/{card_id}/part-out/`', '`{"pieces":[...]}` (the request field)', 'shows the text; decided and total are in the text only, never parsed'],
  ['fig_in_flight', 'POST `card/{card_id}/as-fig/`', '`{"fig":[...]}`', 'fig-name.js treats it as "already naming"'],
  ['retry_not_needed', 'POST `card/{card_id}/identify/`', '`{"card":[...]}`', 'identify-queue marks the job done (the card id is in its own path)'],
];
for (const [c, op, key, act] of BRANCH) out.push(`| \`${c}\` | ${op} | ${key} | ${act} |`);
out.push('', '| status | detail-only codes | client action |', '|---|---|---|');
for (const [s2, cs] of [...groups].sort()) out.push(`| ${s2} | ${cs.sort().map((c) => `\`${c}\``).join(', ')} | ${['429', '503'].includes(s2) ? 'wait on `Retry-After`, then retry' : 'show the text; never branch'} |`);
out.push('');
const flags = [...flagMap].map(([w, f]) => `\`${w}\` (${f.values.map((v) => `\`${v}\``).join(', ')}): ${f.text}`);
if (clientDir) {
  out.push(`## Client places that read error-body members today (${clientHits.length})`, '', 'Every one switches in P to status plus field key, `Retry-After`, or `GET /me/` (C1). `timeout` and status-0 are client-made problems (no server body) and stay inside `api.js`.', '', '| file:line | members |', '|---|---|', ...clientHits, '');
}
out.push('## A&S conditions (addendum 7), where P meets them', '',
  '- C1: `GET /me/` answers every signed-in caller (pending, store-less, unknown store) with role, scopes and `storeKnown`; exempt from the role and store steps, GET-only. One shared `isSignedOut(r)` (403, then `/me/` 403) in gate.js, the pages, finish-flow and batch-log; batch-log treats it as `signedOut`, never `gone`. (#61 adds `/me` 200 and `isSignedOut` on today\'s shape; P renames them.)',
  '- C2: one not-authenticated 403 body for every credential kind, no 401, no `WWW-Authenticate`; one test across all kinds.',
  '- C3: no `need` in body or headers; `denied_by: store|role|scope|owner` logged against `x-request-id`; LOCK tests assert it through the log hook.',
  '- C4: phone-join token failures (later PR, addendum 5) answer one byte-identical 400 `{"token":["This link has expired."]}`.',
  '- C5: one byte-identical JSON 404 for missing, other-store, other-sorter ids and unrouted `/api/v1/*` paths.',
  '- C6: field errors echo values only for choice fields; never credentials or values over 64 chars; zod messages mapped.',
  '- C7: every 429 and 503 keeps `Retry-After`; `api.js` auto-waits on 409 + `Retry-After`, not on `code`.',
  '- C8: error headers kept (no-store, Vary, nosniff, x-request-id), no ETag; a test.',
  '- C9: preview sign-in bad key gets the same 403 body; `sign-in.js`, `sign-in.spec.js`, `preview-auth.test.ts` change in the same PR (A&S updates its verify script).',
  '- C10: no client matches `detail` text (an `rg` check).', '');
out.push('## From the API Manager review of #61 and #60 (REVIEW-PR61-68227a74-PR60-4b656a40), folded into P', '',
  '- P1: `ScannerMe.store_known` (added by #61) becomes `storeKnown`. **Depends on #61** (open when this map was made): if #61 merges first, the walk above picks the field up; otherwise P adds it in this shape.',
  '- P2: roles are a state, so `ScannerMe.user.role` values become `SORTER`, `TEAM`, `ADMIN` and `PENDING` (#61 adds `pending`). `gate.js`\'s `=== \'pending\'` moves to `\'PENDING\'` in the same PR. `PENDING` also covers declined or any other non-scanner role, by design (no role leak).',
  '- P3: descriptions that say "401 means signed out" become 403 (O-6, C2).',
  '- P4: `isMe` matches `GET /api/v1/scanner/me/` exactly, with the trailing slash; a test that a pending `GET /me/` answers 200.',
  '- QA 7dec9a6f N1: the server sends `badges` in the same display order as `badgeDetails`, matched by position, and the spec says so on both fields; a test that `badges` equals `badgeDetails.map(id)`.',
  '- QA 7dec9a6f N2 (spec only): the badges `ETag` is described as an opaque validator that may arrive weak. No code change.', '');
out.push('## Rulings applied (addenda 6 and 7)', '',
  '- O-1 `openapi.json` kept, no trailing slash. O-2 the three export routes renamed only. O-3 `after_seq` becomes `seq__gt`. O-4 tokens and outside codes kept ("kept as token" column). O-5 DRF bodies only (C3-C8, C10). O-6 one 403 not-authenticated body (C1, C2, C9). O-7 query choices UPPER_CASE, no folding. O-8 badge ids UPPER_CASE, icon tokens lowercase. O-9 events `scanner:<camelVerb>`.',
  '- identify-queue: `card_id` dropped from the 429 body; the client keys the retry on the card id in its own request path.', '');
out.push('## Open-item rulings (API Manager review of #62)', '',
  '1. `ScannerMe.key.mode` (`test`, `live`): a token, kept lowercase. A&S agrees on condition: the server takes it from the stored key record, never from the request, and it is the only part of the key echoed back (no prefix, no hash, no last 4).',
  '2. `ScannerBadgeInfo.tone`: a token, kept lowercase, like the icon (O-8).',
  '3. `ambiguous_credentials`: stays the 400 non-field list. A&S GO on conditions: decided on presence only (a non-empty `Authorization` or `Api-Key` header plus the session cookie; empty headers defined and tested), before any lookup, hash or compare of either credential; byte-identical for valid+valid, valid+bad and bad+bad pairs (one test); no side effects (no last-used update, no per-key rate count, no audit row naming a key or user); a guard test or comment that it collapses into the C2 403 if it ever moves after a credential check.',
  '4. `idempotency_key_missing` (400) and `idempotency_mismatch` (422): `Idempotency-Key` is the field key for both.',
  '5. Same-status errors: only the six 409s above are told apart; see that section.', '');
if (flags.length) out.push(`## Still open (FLAG, ${flags.length})`, '', ...flags.map((f) => `- ${f}`), '');
process.stdout.write(out.join('\n'));
