// The API edge for the Bricqer-aligned shape (platform job P; API-STANDARDS-BRICQER-ALIGNED Rev 7, addenda 1, 2, 6, 7; the
// merged rename map slices/bricqer-shape-map.md with its rulings O-1 to O-9 and open items 1-5).
// Our API is an independent product built on the same conventions as Bricqer's API. The zod schemas, views and the database
// keep their internal names; every public name is mapped here, once, by the same rules for the spec and for live answers:
// camelCase keys, no `object`, `*_cents` as 2-decimal strings without `Cents`, choices UPPER_CASE (protocol tokens and outside
// codes kept, O-4), event types `scanner:<camelVerb>` (O-9), singular paths with a trailing slash (O-1, O-2), paged lists.
import { CLIENT_EVENT_TYPES } from '../scanner/reducer';
type J = Record<string, any>;

export const camel = (s: string) => s.replace(/[_-]([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
export const upper = (v: string) => v.toUpperCase().replace(/[-.\s]/g, '_');
/** O-9: `card.parted_out` -> `scanner:cardPartedOut`. */
export const eventNew = (v: string) => `scanner:${v.split(/[._]/).map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('')}`;
const SCOPES = /^[a-z_]+:[a-z_]+$/;
export const PAGE_SIZE = 100;

/** Public value of an enum value at `where` (schema path, as in slices/bricqer-shape-map.md). Tokens are kept (O-4). */
export function publicEnum(where: string, v: string): string {
  if (v.length === 1) return v; // single-letter domain codes (U, N, P, M)
  if (SCOPES.test(v)) return v; // scope names
  if (/\.currency$/.test(where)) return v; // ISO 4217
  if (/format$/i.test(where)) return v; // format values (`format=bsx`)
  if (/Version$|algo/i.test(where)) return v; // identifier values
  if (/\.tone$/.test(where)) return v; // presentation token, like the icon (ruling 2)
  if (/key\.mode$/.test(where)) return v; // key environment token, from the stored key record (ruling 1, A&S)
  if (/CardEditedPayload\.field$/.test(where)) return camel(v); // a field name (N5): `color_id` -> `colorId`
  if (/EventType$/.test(where) || /^query type@events$/.test(where)) return eventNew(v);
  return upper(v);
}

const SINGULAR: Record<string, string> = { batches: 'batch', cards: 'card', drawers: 'drawer', photos: 'photo', exports: 'export', events: 'event', finds: 'find', badges: 'badge' };
/** `/scanner/batches/{batch_id}/cards` -> `/scanner/batch/{batch_id}/card/`; `openapi.json` kept (O-1). Idempotent. */
export function newPath(p: string): string {
  if (p.endsWith('/openapi.json')) return p;
  const s = p.split('/').map((seg) => SINGULAR[seg] ?? seg).join('/');
  return s.endsWith('/') ? s : `${s}/`;
}

const MONEY = { type: 'string', pattern: '^-?\\d+\\.\\d{2}$' };
const TIME_NOTE = 'ISO 8601 with the store\'s UTC offset (e.g. 2026-11-30T06:41:00-06:00).';

/** A paged list body (§3.1): {"page":{count,number,size,links{next,previous}},"results":[...]} plus any list-level extras. */
function pagedSchema(items: J, extras: J, extraRequired: string[]) {
  const link = { type: ['string', 'null'], format: 'uri', description: 'Absolute URL of the next or previous page, built from the request host; null at the end.' };
  return {
    type: 'object',
    properties: {
      page: {
        type: 'object', description: `Page info. Every list is paged at ${PAGE_SIZE} items.`,
        properties: { count: { type: 'integer', minimum: 0, description: 'All matching items (one indexed COUNT per call).' }, number: { type: 'integer', minimum: 1 },
          size: { type: 'integer', enum: [PAGE_SIZE] }, links: { type: 'object', properties: { next: link, previous: link }, required: ['next', 'previous'] } },
        required: ['count', 'number', 'size', 'links'],
      },
      ...extras,
      results: items,
    },
    required: ['page', ...extraRequired, 'results'],
  };
}

/** Public JSON schema for an internal one. `where` is the schema path used by publicEnum. */
export function publicSchema(s: J, where: string): J {
  if (!s || typeof s !== 'object') return s;
  if (s.$ref) return s;
  const o: J = { ...s };
  if (Array.isArray(s.enum)) o.enum = s.enum.map((v: unknown) => (typeof v === 'string' ? publicEnum(where, v) : v));
  if (typeof s.const === 'string') o.const = publicEnum(where, s.const);
  for (const k of ['allOf', 'anyOf', 'oneOf']) if (Array.isArray(s[k])) o[k] = s[k].map((x: J) => publicSchema(x, where));
  if (s.items) o.items = publicSchema(s.items, `${where}[]`);
  if (s.additionalProperties && typeof s.additionalProperties === 'object') o.additionalProperties = publicSchema(s.additionalProperties, `${where}{}`);
  // F4: event types are public names everywhere in the document: the device subset as the request enum, payload docs keyed by them.
  if (/AppendEventsRequest\.events\[\]\.type$/.test(where)) {
    o.enum = [...CLIENT_EVENT_TYPES].map(eventNew);
    o.description = 'The event types a device may send. Any other type comes back in `rejected` (`ROUTE_ONLY` for a type only a route writes, `UNKNOWN_EVENT_TYPE` otherwise). The list is extensible: a later version may add types, so a client must not treat it as closed.';
    o['x-extensible'] = true; // N11: a vendor extension, so Spectral and Redocly accept it as is
  }
  if (s['x-payload-by-type'] && typeof s['x-payload-by-type'] === 'object') {
    delete o['x-payload-by-type'];
    o['x-payload-by-event'] = Object.fromEntries(Object.entries<J>(s['x-payload-by-type']).map(([k, v]) => [eventNew(k), publicSchema(v, `${where}{}`)]));
  }
  if (s.format === 'date-time') o.description = [s.description, TIME_NOTE].filter(Boolean).join(' ');
  if (s.properties) {
    const props: J = {}; const rename = new Map<string, string>();
    for (const [k, sub] of Object.entries<J>(s.properties)) {
      if (k === 'object') continue; // objects drop `object` (§5.2)
      if (k.endsWith('_cents')) {
        const nk = camel(k.slice(0, -6)); rename.set(k, nk);
        const nullable = Array.isArray(sub.type) && sub.type.includes('null');
        props[nk] = { ...MONEY, ...(nullable ? { type: ['string', 'null'] } : {}), description: [sub.description, 'Money as a 2-decimal string, with `currency`.'].filter(Boolean).join(' ') };
        continue;
      }
      const nk = camel(k); rename.set(k, nk);
      props[nk] = publicSchema(sub, `${where}.${k}`);
    }
    o.properties = props;
    if (Array.isArray(s.required)) o.required = s.required.filter((k: string) => k !== 'object').map((k: string) => rename.get(k) ?? camel(k));
    if ('data' in s.properties && ('has_more' in s.properties || 'count' in s.properties)) {
      const extras: J = {}; const req: string[] = [];
      for (const [k, v] of Object.entries<J>(props)) if (!['data', 'hasMore', 'nextCursor', 'count', 'number'].includes(k)) { extras[k] = v; if (o.required?.includes(k)) req.push(k); }
      return { ...(s.description ? { description: s.description } : {}), ...pagedSchema(props.data, extras, req) };
    }
  }
  return o;
}

/** DRF error bodies (O-5, C3): exactly `{"detail": ...}`, a field-keyed map of message lists, or a bare list. */
export const ERROR_SCHEMA = {
  description: 'DRF error body (application/json): `{"detail":"…"}`, `{"<field>":["…"]}` (body fields camelCase, query names snake_case, headers as written) or `["…"]`. No other members; the request id is the `x-request-id` header and the wait is `Retry-After`. Clients branch on status and field key only, never on text (C10).',
  oneOf: [
    { type: 'object', properties: { detail: { type: 'string' } }, required: ['detail'], additionalProperties: false },
    { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } }, minProperties: 1 },
    { type: 'array', items: { type: 'string' }, minItems: 1 },
  ],
};

/** The one not-authenticated body (O-6, C2): every missing, unknown, expired or bad credential, by key or by cookie. */
export const NOT_AUTHENTICATED = { detail: 'Authentication credentials were not provided.' };
/** The one not-allowed body (C3): the reason (`role`, `store`, a scope, `owner`) goes only to the `denied_by` log line. */
export const NO_PERMISSION = { detail: 'You do not have permission to perform this action.' };
export const NOT_FOUND = { detail: 'Not found.' };
/** ambiguous_credentials (ruling 3, A&S): a non-field list, decided on presence only, before any credential is looked at. */
export const AMBIGUOUS = ['Send one credential: a session cookie or an API key, not both.'];

/**
 * The six 409s a client tells apart (ruling 5, API Manager review of #62). Every other 409 is `{"detail":...}` only and is
 * shown, never branched on. Within one operation no two 409s share a field key (tests/public-contract.test.ts).
 */
export const BRANCHED_409: Record<string, { ops: string[] | 'writes'; key: string | null; message: string; client: string }> = {
  write_conflict: { ops: 'writes', key: null, message: 'Other changes to this batch landed first. Nothing was saved; retry with the same Idempotency-Key.', client: 'the only 409 with `Retry-After`: wait, then retry with the same Idempotency-Key' },
  open_batch_exists: { ops: ['scannerCreateBatch', 'scannerReopenBatch'], key: 'batch', message: 'You already have an open batch. Resume it, or finish it first.', client: 'find it with `GET batch/?owner=ME&status=OPEN`' },
  cards_undecided: { ops: ['scannerFinishBatch'], key: 'card', message: 'Some cards still need Approve, Drop, Set aside or Unknown.', client: 'the first one is `GET batch/{batch_id}/card/?state=UNDECIDED`, first result' },
  pieces_decided: { ops: ['scannerUndoPartOut'], key: 'pieces', message: 'Some of this fig\'s pieces are already decided. Reopen them first, then undo.', client: 'show the text; a card re-read gives the numbers' },
  fig_in_flight: { ops: ['scannerNameAsFig'], key: 'fig', message: 'A minifig search for this card is already running. Wait a moment, then tap again.', client: '"already naming"' },
  retry_not_needed: { ops: ['scannerRetryIdentify'], key: 'card', message: 'This card does not need a retry.', client: 'the job is done' },
};
export const branched409For = (opId: string, method: string) => Object.entries(BRANCHED_409)
  .filter(([, b]) => (b.ops === 'writes' ? ['post', 'patch'].includes(method) : b.ops.includes(opId)));

const ERROR_TEXT: Record<string, string> = {
  400: 'Field errors keyed by the field (`Idempotency-Key` for a missing key; `crop` for more than one crop, `{"crop":["Send 1 crop per request (got N)."]}`; the drawer-code field for a bad label), or the non-field list `["Send one credential: a session cookie or an API key, not both."]` when a session cookie and an API key both come on one request (decided on presence only, before either is checked). A JSON body that cannot be parsed is `{"detail":"JSON parse error."}`.',
  403: 'Not signed in (`{"detail":"Authentication credentials were not provided."}`, the same body for every credential kind, no `WWW-Authenticate`), or not allowed (`{"detail":"You do not have permission to perform this action."}`). A client tells them apart with `GET /scanner/me/`: 403 there means signed out (C1). Cookie calls from another site get their own same-site text.',
  404: '`{"detail":"Not found."}`, the same for a missing id, another store\'s or another sorter\'s id, and any unrouted `/api/v1/` path (C5).',
  409: 'A state rule refused the write. Only the codes listed in the examples have a field key; every other 409 is `{"detail":...}`, shown and never branched on. Only the write conflict sends `Retry-After`.',
  413: '`{"detail":...}`, or `{"crop":[...]}` for a crop over 300 KB or over 1024 px on its long side.',
  415: '`{"detail":"Unsupported media type in request."}`: only the naming routes accept image data, as `multipart/form-data`. Request values are never echoed.',
  422: '`{"Idempotency-Key":[...]}` when that key was used with a different request, or `{"detail":...}` when a value broke a storage rule (nothing saved).',
  429: '`{"detail":"Request was throttled. Expected available in N seconds."}` with `Retry-After` (and `RateLimit-*`). Wait, then retry.',
  502: '`{"detail":...}`: the namer failed. The card is saved as `ERROR`; Retry works.',
  503: '`{"detail":...}` with `Retry-After`: part naming or the part catalog is not switched on here. Nothing is saved.',
  504: '`{"detail":...}`: the namer took too long. The card is saved as `ERROR`; Retry works.',
};
const ERROR_HEADERS = {
  'x-request-id': { schema: { type: 'string' }, description: 'The request id; the server log line for this request carries it (and, for a 403, the internal `denied_by` reason).' },
  'Cache-Control': { schema: { type: 'string', enum: ['private, no-store'] } },
  Vary: { schema: { type: 'string' }, description: '`Cookie, Authorization`' },
  'X-Content-Type-Options': { schema: { type: 'string', enum: ['nosniff'] } },
};

/**
 * Descriptions follow the rename too: field names camelCase, choice values as sent, no 401, no cursor, and no error codes
 * (there are none in the public API): a backticked code becomes its plain words, or its field key for the six branched 409s.
 * Query names stay snake_case (§5.1).
 */
const QUERY_NAMES = new Set(['after_seq', 'page_size', 'include', 'expand', 'denied_by', 'owner', 'status', 'state', 'type', 'format']);
const pubName = (name: string) => (name.endsWith('_cents') ? camel(name.slice(0, -6)) : camel(name));
interface Names { fields: Set<string>; enums: Map<string, string> }
/** Stored (dotted) event names as they may appear in internal descriptions; the public text uses `scanner:camelCase` (F4). */
const OLD_EVENT = /\b(?:batch|drawer|photo|card)\.[a-z]+(?:_[a-z]+)*\b/g;
function textRenamer({ fields, enums }: Names) {
  const snakeFields = [...fields].filter((n) => n.includes('_'));
  const bare = snakeFields.length ? new RegExp(`\\b(${snakeFields.sort((x, y) => y.length - x.length).join('|')})\\b`, 'g') : null;
  const snakeEnums = [...enums.keys()].filter((v) => v.includes('_'));
  const bareEnum = snakeEnums.length ? new RegExp(`\\b(${snakeEnums.sort((x, y) => y.length - x.length).join('|')}|rare_\\*)`, 'g') : null;
  const tick = (m: string, name: string, arr = '') => {
    if (QUERY_NAMES.has(name)) return m;
    if (fields.has(name)) return `\`${pubName(name)}${arr}\``;
    if (enums.has(name)) return `\`${enums.get(name)}${arr}\``;
    if (!name.includes('_')) return m;
    const b = BRANCHED_409[name];
    if (b) return b.key ? `\`{"${b.key}":[…]}\`` : '(with `Retry-After`)';
    return `(${name.replace(/_/g, ' ')})`;
  };
  return (t: unknown) => {
    if (typeof t !== 'string') return t;
    let out = t.replace(/`after_seq`/g, '`seq__gt`').replace(/`cursor` pages/g, '`page=N` pages')
      .replace(/`([a-z][a-z0-9]*(?:_[a-z0-9*]+)*)(\[\])?`/g, tick)
      .replace(/application\/problem\+json/g, 'application/json').replace(/\b401\b/g, '403');
    if (bare) out = out.replace(bare, (n) => pubName(n));
    if (bareEnum) out = out.replace(bareEnum, (v) => enums.get(v.replace(/\*$/, '')) ?? v.toUpperCase());
    out = out.replace(OLD_EVENT, (m) => eventNew(m)).replace(/\/scanner\/badges\b/g, '/scanner/badge/').replace(/\/scanner\/me\b(?!\/)/g, '/scanner/me/');
    return out.replace(/`(\w+(?:\[\])?)=([a-z][a-z_]*)`/g, (m, k: string, v: string) => (enums.has(v) ? `\`${k}=${enums.get(v)}\`` : m));
  };
}
function renameText(x: any, rn: (t: unknown) => unknown): any {
  if (Array.isArray(x)) return x.map((y) => renameText(y, rn));
  if (!x || typeof x !== 'object') return x;
  const o: J = {};
  for (const [k, v] of Object.entries(x)) o[k] = k === 'description' || k === 'summary' ? rn(v) : k === 'example' && typeof v === 'string' && v.startsWith('{') ? camelJsonText(v) : renameText(v, rn);
  return o;
}
/** A JSON example kept as text (a form field), with its keys camelCase. */
function camelJsonText(t: string) {
  const deep = (x: any): any => (Array.isArray(x) ? x.map(deep) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [pubName(k), deep(v)])) : x);
  try { return JSON.stringify(deep(JSON.parse(t))); } catch { return t; }
}
/** Every internal field name, and every choice value whose public spelling is the same wherever it appears. */
function internalNames(d: J): Names {
  const fields = new Set<string>(); const seen = new Map<string, Set<string>>();
  const walk = (x: any, where: string) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x.enum)) for (const v of x.enum) if (typeof v === 'string') { const p = publicEnum(where, v); (seen.get(v) ?? seen.set(v, new Set()).get(v)!).add(p); }
    for (const k of ['allOf', 'anyOf', 'oneOf']) for (const y of x[k] ?? []) walk(y, where);
    if (x.items) walk(x.items, `${where}[]`);
    if (x.properties) for (const [k, v] of Object.entries(x.properties)) { if (!QUERY_NAMES.has(k)) fields.add(k); walk(v, `${where}.${k}`); }
  };
  for (const [n, sc] of Object.entries<J>(d.components?.schemas ?? {})) if (n !== 'Problem') walk(sc, n);
  for (const item of Object.values<J>(d.paths ?? {})) for (const op of Object.values<J>(item)) for (const pr of op?.parameters ?? []) {
    const sc = pr.schema?.$ref ? null : pr.schema;
    if (pr.in === 'query' && sc) { walk(sc, `query ${pr.name}`); if (sc.items) walk(sc.items, `query ${pr.name}`); }
  }
  const enums = new Map<string, string>();
  for (const [v, ps] of seen) if (ps.size === 1 && v.length > 1 && !fields.has(v)) enums.set(v, [...ps][0]);
  return { fields, enums };
}

// `page_size` is not documented: a value sent anyway is an unknown parameter and ignored (§3.2, #62 review N3).
const LIST_PARAMS = [
  { name: 'page', in: 'query', required: false, schema: { type: 'integer', minimum: 1, default: 1 }, description: `1-based page number. Pages are always ${PAGE_SIZE} items.` },
];
const LIST_PARAMS_NOTE = 'Unknown query parameters are ignored.';

/** The app root (§1): what this section offers. */
const ROOT_PATH = {
  get: {
    operationId: 'scannerRoot', tags: ['scanner-me'], summary: 'The Part Scanner section: its resources',
    description: 'Lists the section\'s top-level resources as absolute URLs, so a client can start here. Needs a credential like every other route.',
    responses: {
      200: { description: 'Resource URLs', content: { 'application/json': { schema: { type: 'object', additionalProperties: { type: 'string', format: 'uri' } } } } },
      403: { description: ERROR_TEXT[403], headers: ERROR_HEADERS, content: { 'application/json': { schema: { $ref: '#/components/schemas/ScannerApiError' } } } },
    },
  },
};

/** The public contract from the internal OpenAPI document (paths, parameters, schemas, errors, security, text). */
export function publicDoc(internal: J, description: string): J {
  const d: J = JSON.parse(JSON.stringify(internal));
  const rn = textRenamer(internalNames(d));
  const schemas: J = {};
  for (const [name, sc] of Object.entries<J>(d.components?.schemas ?? {})) if (name !== 'Problem') schemas[name] = publicSchema(sc, name);
  schemas.ScannerApiError = ERROR_SCHEMA;
  const errRef = { $ref: '#/components/schemas/ScannerApiError' };
  const paths: J = { '/scanner/': ROOT_PATH };
  for (const [p, item] of Object.entries<J>(d.paths ?? {})) {
    const out: J = {};
    for (const [m, op] of Object.entries<J>(item)) {
      if (!op || typeof op !== 'object' || !op.operationId) { out[m] = op; continue; }
      let paged = false;
      const params: J[] = [];
      for (const pr of op.parameters ?? []) {
        if (pr.in === 'query' && (pr.name === 'cursor' || pr.name === 'limit' || pr.name === 'page')) { paged = true; continue; }
        const q = { ...pr, schema: pr.schema ? { ...pr.schema } : pr.schema };
        if (pr.in === 'query' && pr.name === 'after_seq') { q.name = 'seq__gt'; q.description = 'Only events with `seq` greater than this (O-3).'; }
        const where = `query ${pr.name}${pr.name === 'type' && /events/.test(p) ? '@events' : ''}`;
        const deref = (sc: J) => (sc?.$ref ? d.components.schemas[sc.$ref.split('/').pop()] : sc);
        const fix = (sc: J) => { const r = deref(sc); return r && Array.isArray(r.enum) ? { type: 'string', enum: r.enum.map((v: string) => publicEnum(where, v)), ...(typeof r.default === 'string' ? { default: publicEnum(where, r.default) } : {}) } : sc; };
        if (q.in === 'query' && q.schema) { q.schema = fix(q.schema); if (q.schema.items) q.schema = { ...q.schema, items: fix(q.schema.items) }; }
        params.push(q);
      }
      if (paged) params.push(...LIST_PARAMS);
      const responses: J = {};
      for (const [st, r] of Object.entries<J>(op.responses ?? {})) {
        if (st === '401') continue; // no 401 anywhere (O-6, C2)
        const rr: J = { ...r };
        if (Number(st) >= 400) {
          rr.description = ERROR_TEXT[st] ?? r.description;
          rr.headers = { ...ERROR_HEADERS, ...(st === '429' || st === '503' || st === '409' ? { 'Retry-After': { schema: { type: 'integer', minimum: 0 }, description: st === '409' ? 'Only on the write conflict: seconds to wait before retrying with the same Idempotency-Key (C7)' : 'Seconds to wait (C7)' } } : {}) };
          rr.content = { 'application/json': { schema: errRef } };
          if (st === '409') {
            const examples: J = {};
            for (const [code, b] of branched409For(op.operationId, m)) examples[camel(code)] = { summary: b.client, value: b.key ? { [b.key]: [b.message] } : { detail: b.message } };
            examples.otherRule = { summary: 'any other state rule: show the text, never branch', value: { detail: 'This batch is finished.' } };
            rr.content['application/json'].examples = examples;
          }
        }
        responses[st] = rr;
      }
      if (!responses['403']) responses['403'] = { description: ERROR_TEXT[403], headers: ERROR_HEADERS, content: { 'application/json': { schema: errRef } } };
      if (paged) op.description = [op.description, LIST_PARAMS_NOTE].filter(Boolean).join(' ');
      out[m] = { ...op, responses };
      if (params.length) out[m].parameters = params; else delete out[m].parameters;
    }
    paths[newPath(p)] = out;
  }
  d.info = { ...d.info, version: '0.2.0-draft1', description };
  d.paths = paths;
  d.components.schemas = schemas;
  d.components.securitySchemes = { api_key: { type: 'apiKey', in: 'header', name: 'Authorization', description: 'Scripts send `Authorization: Api-Key <key>`, issued and verified by the platform account service. Keys carry scopes; every query is scoped to the key owner. Browsers use the session cookie instead; one credential per request.' } };
  if (d.components.parameters && !Object.keys(d.components.parameters).length) delete d.components.parameters;
  return renameText(d, rn);
}
