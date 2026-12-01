// The only module that calls fetch (v1 failure #10). Every write gets an Idempotency-Key, reused when the call is retried,
// so a retry can never make a second batch. Nothing is turned into an empty result.
// The public scanner API (0.2.0-draft1, platform job P): singular paths with a trailing slash, camelCase JSON, UPPER choices,
// `?page=N` lists, and DRF error bodies with no error codes. A screen tells errors apart by status and field key only, never
// by message text (C10): see problemOf.
import {fromWire, toWire} from './shared/event-wire.js';

export const API = '/api/v1/scanner';
const WRITES = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
/** Longest Retry-After we wait out by ourselves; longer waits go back to the screen with the real reason. */
export const AUTO_RETRY_MAX_S = 5;

export const newKey = () => `web-${crypto.randomUUID()}`;

/**
 * A state-rule 409 (`{"detail":...}`, no field key, no Retry-After) after a timeout may mean the earlier try already landed;
 * the caller's landed() check on the fresh state decides. The write conflict (Retry-After) never does: nothing was saved.
 */
export const isRuleRefusal = r => r?.status === 409 && !r.problem?.field && r.retryAfterS === null;
/** Outbox refusals that, after a timeout, may mean the earlier send landed (the contract's UPPER_CASE rejection reasons). */
export const ALREADY_DONE = new Set(['BATCH_FINISHED', 'CARD_DECIDED', 'DECISION_NOT_ALLOWED']);

/**
 * One Idempotency-Key for one tap (finish, hold, part-out, keep, this is a minifig), reused on every retry of that tap.
 * A 409 after a timeout is success only when `landed()` reads the fresh state and finds what the sorter tapped.
 * Otherwise it is a real conflict, shown as one.
 */
export function stickyAction() {
  let key = null;
  let timedOut = false;
  let used = false;
  return {
    key() { return (key ??= newKey()); },
    timedOut() { return timedOut; },
    markTimeout() { timedOut = true; },
    markUsed() { used = true; },
    /** This key has gone out once, so a later tap that is not its retry needs a new one (Keep, Reopen, Keep). */
    used() { return used; },
    async run(fn, landed = async () => false) {
      const r = await fn(key ??= newKey());
      if (r?.problem?.kind === 'timeout') { timedOut = true; return r; }
      if (timedOut && isRuleRefusal(r)) {
        key = null; timedOut = false;
        return (await landed(r)) ? {ok: true, status: 200, data: null, already: true} : r;
      }
      if (r?.ok) { key = null; timedOut = false; }
      return r;
    },
  };
}

/** A hung request must end, or Finish stays on "Finishing…" with its buttons off. Photo uploads get longer on a slow phone link. */
export const CALL_TIMEOUT_MS = 25000;
export const UPLOAD_TIMEOUT_MS = 60000;
/** A request that never answers. Not the same as no connection: the write may have landed. */
export const SLOW_CONNECTION = 'Slow connection, still saving. Try again.';
const TIMED_OUT = () => ({ok: false, status: 0, problem: {kind: 'timeout', field: null, detail: SLOW_CONNECTION, fields: {}}, retryAfterS: null});
const OFFLINE = (detail = 'No connection to the server.') => ({ok: false, status: 0, problem: {kind: 'offline', field: null, detail, fields: {}}, retryAfterS: null});

/**
 * A refused answer as the screens read it: {kind: 'http', field, detail, fields}. `field` is the body's one field key
 * (`card`, `pieces`, `Idempotency-Key`, `meta.photoId`…) or null for `{"detail":...}` and the non-field list; `detail` is
 * text to show, never to match on (C10). Client-made kinds: 'timeout', 'offline', 'not_an_export'.
 */
export function problemOf(status, data, statusText = '') {
  if (Array.isArray(data)) return {kind: 'http', field: null, detail: String(data[0] ?? ''), fields: {}};
  if (data && typeof data === 'object') {
    if (typeof data.detail === 'string') return {kind: 'http', field: null, detail: data.detail, fields: {}};
    const keys = Object.keys(data);
    if (keys.length) {
      const first = data[keys[0]];
      return {kind: 'http', field: keys[0], detail: String(Array.isArray(first) ? first[0] ?? '' : first ?? ''), fields: data};
    }
  }
  return {kind: 'http', field: null, detail: statusText || (status >= 500 ? 'Server error' : 'Request failed'), fields: {}};
}
/** AbortSignal.timeout where the browser has it (Safari before 16 does not), else an AbortController and a timer. */
function deadline(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return {signal: AbortSignal.timeout(ms), done() {}};
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  return {signal: c.signal, done() { clearTimeout(t); }};
}

export function retryAfterSeconds(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (Number.isFinite(n)) return Math.max(0, Math.ceil(n));
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/**
 * Returns {ok: true, status, data} or {ok: false, status, problem, retryAfterS}. status 0 = no connection.
 * One automatic retry (same key) when the server asks for a short wait (429, 503, 409 write_conflict).
 */
export async function call(method, path, {body, form, key, fetchImpl = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)), tries = 2, timeoutMs = form ? UPLOAD_TIMEOUT_MS : CALL_TIMEOUT_MS} = {}) {
  const headers = {accept: 'application/json'};
  if (WRITES.has(method)) headers['idempotency-key'] = key ?? newKey();
  if (body !== undefined) headers['content-type'] = 'application/json';
  const payload = form ?? (body === undefined ? undefined : JSON.stringify(body));
  for (let attempt = 1; ; attempt++) {
    let res;
    const limit = deadline(timeoutMs);
    try {
      res = await fetchImpl(API + path, {method, headers, credentials: 'same-origin', body: payload, signal: limit.signal});
    } catch {
      limit.done();
      return limit.signal.aborted ? TIMED_OUT() : OFFLINE();
    }
    const retryAfterS = retryAfterSeconds(res.headers.get('retry-after'));
    let data = null;
    try { data = await res.json(); } catch { /* empty or not JSON */ }
    limit.done();
    if (limit.signal.aborted && data === null) return TIMED_OUT();
    if (res.ok) return {ok: true, status: res.status, data};
    const problem = problemOf(res.status, data, res.statusText);
    // Only the write conflict among 409s carries Retry-After (C7), so a 409 with it is a wait, like 429 and 503.
    const waitable = res.status === 429 || res.status === 503 || (res.status === 409 && !problem.field);
    if (waitable && retryAfterS !== null && retryAfterS <= AUTO_RETRY_MAX_S && attempt < tries) { await sleep(retryAfterS * 1000); continue; }
    return {ok: false, status: res.status, problem, retryAfterS};
  }
}

/** Plain words for a failed call, naming the real cause. */
export function reason(r) {
  if (r.problem?.kind === 'timeout') return SLOW_CONNECTION;
  if (r.status === 0) return 'No connection to the server.';
  const what = String(r.problem?.detail || 'Server error').replace(/[.\s]+$/, '');
  return `${what} (${r.status}).`;
}

export const getMe = o => call('GET', '/me/', o);

/**
 * The one "signed out?" check for any refused call (A&S API-O5-O6 C1, P C2). GET /me/ answers every signed-in caller,
 * pending and store-less too, and the scanner never answers 401, so a 403 means signed out only when /me/ is refused as well.
 * Otherwise it is "not allowed", and the screen reads role and store from /me/. Never the message text.
 * (A 401 can still come from A&S's own sign-in routes under /api/v1/auth, which this reads as signed out too.)
 */
export async function isSignedOut(r, me = getMe) {
  if (r.status === 401) return true;
  if (r.status !== 403) return false;
  const m = await me();
  return m.status === 401 || m.status === 403;
}

// A&S preview-only test sign-in (HANDOFF 0005). The key goes once in the POST body and nowhere else; the session is the
// HttpOnly cookie the server sets. Never an Authorization header, never stored.
const AUTH = '/api/v1/auth';
async function authCall(path, body, fetchImpl = globalThis.fetch) {
  let res;
  try {
    res = await fetchImpl(AUTH + path, {method: 'POST', credentials: 'same-origin', headers: {accept: 'application/json, application/problem+json', ...(body ? {'content-type': 'application/json'} : {})},
      body: body ? JSON.stringify(body) : undefined});
  } catch {
    return OFFLINE();
  }
  let data = null;
  try { data = await res.json(); } catch { /* 204 or not JSON */ }
  if (res.ok) return {ok: true, status: res.status, data};
  // A&S's sign-in routes answer problem+json; the screens read only the status (C10), and show its title.
  return {ok: false, status: res.status, problem: {kind: 'http', field: null, detail: (data && (data.detail || data.title)) || res.statusText || 'Server error', fields: {}},
    retryAfterS: retryAfterSeconds(res.headers.get('retry-after'))};
}
export const previewSignIn = (key, fetchImpl) => authCall('/preview-sign-in', {key}, fetchImpl);
export const signOut = fetchImpl => authCall('/sign-out', null, fetchImpl);
/** One page of a list: `{page: {count, number, size, links: {next, previous}}, results}`. page counts from 1. */
const pageQuery = (q, page) => { if (page && page > 1) q.set('page', String(page)); return q.toString() ? `?${q}` : ''; };
/** status: 'OPEN' | 'FINISHED' | 'PROCESSED'; owner: 'ME' | 'ALL'. */
export function listBatches({owner = 'ME', status, page} = {}, o) {
  const q = new URLSearchParams({owner});
  if (status) q.set('status', status);
  return call('GET', `/batch/${pageQuery(q, page)}`, o);
}
const inCard = (id, tail) => `/card/${encodeURIComponent(id)}${tail}`;
/** Parts out a minifig with its known pieces: the pieces come back as cards. Needs the server (it makes the piece cards). */
export const partOutFig = (cardId, o) => call('POST', inCard(cardId, '/part-out/'), {...o, body: {}});
/** Puts a parted-out fig back together: its piece cards go. Refused (409 `{"pieces":[...]}`) while any piece is decided. */
export const undoPartOut = (cardId, o) => call('POST', inCard(cardId, '/undo-part-out/'), o);
/** Holds a minifig that is missing a piece (admins see it on Held figs). missing: [{partNo, colorId, qty}]. */
export const holdFig = (cardId, o, missing) => call('POST', inCard(cardId, '/hold/'), {...o, body: missing?.length ? {reason: 'MISSING_PIECE', missing} : {reason: 'MISSING_PIECE'}});
/** Sets this piece aside for one of the sorter's held figs (fig: the card's figMatch). Never changes the fig's own batch. */
export const useForFig = (cardId, fig, o) => call('POST', inCard(cardId, '/use-for-fig/'), {...o, body: {figCardId: fig.figCardId, figBatchId: fig.figBatchId}});
/** Team and admin lists. type is `HELD`, `PARTS_WE_NEED` (Wanted found) or `FIG_COMPLETION` (pieces found for held figs). The answer has no value or amount. */
export function listFinds(type, {page} = {}, o) {
  return call('GET', `/find/${pageQuery(new URLSearchParams({type}), page)}`, o);
}
export const createBatch = ({condition}, o) => call('POST', '/batch/', {...o, body: {condition}});
export const renameBatch = (id, name, o) => call('PATCH', `/batch/${encodeURIComponent(id)}/`, {...o, body: {name}});
export const getBatch = (id, o) => call('GET', `/batch/${encodeURIComponent(id)}/`, o);
const inBatch = (id, tail) => `/batch/${encodeURIComponent(id)}${tail}`;
export const finishBatch = (id, o) => call('POST', inBatch(id, '/finish/'), o);
export const reopenBatch = (id, o) => call('POST', inBatch(id, '/reopen/'), o);
export const markProcessed = (id, o) => call('POST', inBatch(id, '/processed/'), o);
/** format: 'bsx' | 'csv'. Each call makes a new file; the server never overwrites an earlier export. */
export const createExport = (id, format, o) => call('POST', inBatch(id, '/export/'), {...o, body: {format}});
const EXPORT_TYPES = ['application/xml', 'text/xml', 'text/csv', 'application/json'];
/** An export file as a Blob, from its downloadUrl: {ok: true, status, blob} or {ok: false, status, problem}, like call(). */
export async function downloadFile(url, {fetchImpl = globalThis.fetch} = {}) {
  let res;
  try { res = await fetchImpl(url, {credentials: 'same-origin', headers: {accept: '*/*'}}); }
  catch { return OFFLINE(); }
  if (res.ok) {
    let blob;
    try { blob = await res.blob(); }
    catch { return OFFLINE('The connection dropped during the download.'); }
    // A captive portal or proxy can answer 200 with its own page: save only what the server says an export is.
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const xml = type === 'application/xml' || type === 'text/xml';
    // A file that starts with a byte-order mark (EF BB BF) fails the `<?xml` check on purpose: our own server never sends one, so a BOM means
    // something else wrote the file. Keep it strict.
    const looksRight = EXPORT_TYPES.includes(type) && (!xml || (await blob.slice(0, 5).text()) === '<?xml');
    if (!looksRight) return {ok: false, status: res.status, problem: {kind: 'not_an_export', field: null, detail: 'That was not the export file', fields: {}}, retryAfterS: null};
    return {ok: true, status: res.status, blob};
  }
  let data = null; try { data = await res.json(); } catch { /* not JSON */ }
  return {ok: false, status: res.status, problem: problemOf(res.status, data, res.statusText), retryAfterS: null};
}

export function listCards(batchId, {page} = {}, o) {
  return call('GET', `/batch/${encodeURIComponent(batchId)}/card/${pageQuery(new URLSearchParams(), page)}`, o);
}
/** The card a crop made, found by its photo and box (a 429, 502 or 504 can come after the card was saved; the answer has no card id). */
export async function findCardFor(batchId, {photoId, box}, o) {
  for (let page = 1; page < 1000; page++) {
    const r = await listCards(batchId, {page}, o);
    if (!r.ok) return null;
    const hit = r.data.results.find(c => c.photoId === photoId && c.box === box);
    if (hit) return hit;
    if (!r.data.page.links.next) return null;
  }
  return null;
}
/**
 * Naming (A&S, slice 4: as narrow as possible): one crop per request, a JPEG of at most 1024 px and 300 KB made by
 * capture.js, plus which photo box it came from. Never the photo. The same key is reused on every retry of this crop.
 */
export function createCard(batchId, crop, {photoId, box, drawerCode, colorGuess}, key, o) {
  const form = new FormData();
  form.append('crop', crop, 'crop.jpg');
  form.append('meta', JSON.stringify({photoId, box, drawerCode, kind: 'PART', ...(colorGuess ? {colorGuess} : {})}));
  return call('POST', `/batch/${encodeURIComponent(batchId)}/card/`, {...o, form, key, tries: 1});
}
export function retryIdentify(cardId, crop, key, o) {
  const form = new FormData(); form.append('crop', crop, 'crop.jpg');
  return call('POST', inCard(cardId, '/identify/'), {...o, form, key, tries: 1});
}
/** The same crop, searched once as a minifig. The crop is still only in memory on this device. */
export function nameAsFig(cardId, crop, key, o) {
  const form = new FormData(); form.append('crop', crop, 'crop.jpg');
  return call('POST', inCard(cardId, '/as-fig/'), {...o, form, key, tries: 1});
}
/**
 * Events after seq, one page (100) at a time; results come back in the outbox's stored form (shared/event-wire.js), so the
 * shared reducer reads the same events the server's reducer does. Follow `next` (an absolute link) for the rest.
 */
export async function listEvents(id, {afterSeq = 0, next} = {}, o) {
  const u = next ? new URL(next, 'http://scanner.invalid') : null; // the server's absolute link, fetched on this origin
  const path = u ? u.pathname.slice(API.length) + u.search : `/batch/${encodeURIComponent(id)}/event/?${new URLSearchParams({seq__gt: String(afterSeq)})}`;
  const r = await call('GET', path, o);
  return r.ok ? {...r, data: {...r.data, results: r.data.results.map(fromWire)}} : r;
}
/** Each event's clientEventId is its own idempotency key on the server, so a resend is always safe. events: stored form. */
export async function appendEvents(id, events, o) {
  const r = await call('POST', `/batch/${encodeURIComponent(id)}/event/`, {...o, body: {events: events.map(toWire)}});
  return r.ok ? {...r, data: {acks: r.data.acks.map(a => ({client_event_id: a.clientEventId, seq: a.seq, replayed: a.replayed})),
    rejected: r.data.rejected.map(x => ({client_event_id: x.clientEventId, reason: x.reason})), last_seq: r.data.lastSeq}} : r;
}
