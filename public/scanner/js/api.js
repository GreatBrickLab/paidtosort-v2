// The only module that calls fetch (v1 failure #10). Every write gets an Idempotency-Key, reused when the call is retried,
// so a retry can never make a second batch. Errors come back as RFC 9457 problems; nothing is turned into an empty result.
export const API = '/api/v1/scanner';
const WRITES = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
/** Longest Retry-After we wait out by ourselves; longer waits go back to the screen with the real reason. */
export const AUTO_RETRY_MAX_S = 5;

export const newKey = () => `web-${crypto.randomUUID()}`;

/** A 409 with one of these, after a timeout, means the earlier try already landed. write_conflict does not: nothing was saved. */
export const ALREADY_DONE = new Set(['batch_finished', 'card_decided', 'decision_not_allowed']);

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
      if (r?.problem?.code === 'timeout') { timedOut = true; return r; }
      if (timedOut && r?.status === 409 && ALREADY_DONE.has(r?.problem?.code)) {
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
const TIMED_OUT = () => ({ok: false, status: 0, problem: {code: 'timeout', title: SLOW_CONNECTION, detail: 'The server did not answer in time.'}, retryAfterS: null});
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
  const headers = {accept: 'application/json, application/problem+json'};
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
      return limit.signal.aborted ? TIMED_OUT() : {ok: false, status: 0, problem: {code: 'offline', detail: 'No connection to the server.'}, retryAfterS: null};
    }
    const retryAfterS = retryAfterSeconds(res.headers.get('retry-after'));
    let data = null;
    try { data = await res.json(); } catch { /* empty or not JSON */ }
    limit.done();
    if (limit.signal.aborted && data === null) return TIMED_OUT();
    if (res.ok) return {ok: true, status: res.status, data};
    const waitable = res.status === 429 || res.status === 503 || (res.status === 409 && data?.code === 'write_conflict');
    if (waitable && retryAfterS !== null && retryAfterS <= AUTO_RETRY_MAX_S && attempt < tries) { await sleep(retryAfterS * 1000); continue; }
    const problem = data && typeof data.code === 'string' ? data : {code: `http_${res.status}`, title: res.statusText || 'Server error'};
    return {ok: false, status: res.status, problem, retryAfterS};
  }
}

/** Plain words for a failed call, naming the real cause. */
export function reason(r) {
  if (r.problem?.code === 'timeout') return SLOW_CONNECTION;
  if (r.status === 0) return 'No connection to the server.';
  const what = r.problem?.title || 'Server error';
  return `${what} (${r.status}).`;
}

export const getMe = o => call('GET', '/me', o);

/**
 * The one "signed out?" check for any refused call (A&S API-O5-O6 C1; P reuses it). GET /me answers every signed-in caller,
 * pending and store-less too, so: 401 means signed out (today), and a 403 means signed out only when /me is refused as well
 * (after P, signed out is a 403). Otherwise it is "not allowed", and the screen reads role and store from /me. Never `need`.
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
    return {ok: false, status: 0, problem: {code: 'offline', detail: 'No connection to the server.'}, retryAfterS: null};
  }
  let data = null;
  try { data = await res.json(); } catch { /* 204 or not JSON */ }
  if (res.ok) return {ok: true, status: res.status, data};
  return {ok: false, status: res.status, problem: data && typeof data.code === 'string' ? data : {code: `http_${res.status}`, title: res.statusText || 'Server error'},
    retryAfterS: retryAfterSeconds(res.headers.get('retry-after'))};
}
export const previewSignIn = (key, fetchImpl) => authCall('/preview-sign-in', {key}, fetchImpl);
export const signOut = fetchImpl => authCall('/sign-out', null, fetchImpl);
export function listBatches({owner = 'me', status, cursor, limit = 50} = {}, o) {
  const q = new URLSearchParams({owner, limit: String(limit)});
  if (status) q.set('status', status);
  if (cursor) q.set('cursor', cursor);
  return call('GET', `/batches?${q}`, o);
}
const inCard = (id, tail) => `/cards/${encodeURIComponent(id)}${tail}`;
/** Parts out a minifig with its known pieces: the pieces come back as cards. Needs the server (it makes the piece cards). */
export const partOutFig = (cardId, o) => call('POST', inCard(cardId, '/part-out'), {...o, body: {}});
/** Puts a parted-out fig back together: its piece cards go. Refused (409 pieces_decided) while any piece is decided. */
export const undoPartOut = (cardId, o) => call('POST', inCard(cardId, '/undo-part-out'), o);
/** Holds a minifig that is missing a piece (admins see it on Held figs). */
export const holdFig = (cardId, o, missing) => call('POST', inCard(cardId, '/hold'), {...o, body: missing?.length ? {reason: 'missing_piece', missing} : {reason: 'missing_piece'}});
/** Sets this piece aside for one of the sorter's held figs (fig: the card's fig_match). Never changes the fig's own batch. */
export const useForFig = (cardId, fig, o) => call('POST', inCard(cardId, '/use-for-fig'), {...o, body: {fig_card_id: fig.fig_card_id, fig_batch_id: fig.fig_batch_id}});
/** Team and admin lists. type is `held`, `parts_we_need` (Wanted found) or `fig_completion` (pieces found for held figs). The answer has no value or amount. */
export function listFinds(type, {cursor, limit = 50} = {}, o) {
  const q = new URLSearchParams({type, limit: String(limit)});
  if (cursor) q.set('cursor', cursor);
  return call('GET', `/finds?${q}`, o);
}
export const createBatch = ({condition}, o) => call('POST', '/batches', {...o, body: {condition}});
export const renameBatch = (id, name, o) => call('PATCH', `/batches/${encodeURIComponent(id)}`, {...o, body: {name}});
export const getBatch = (id, o) => call('GET', `/batches/${encodeURIComponent(id)}`, o);
const inBatch = (id, tail) => `/batches/${encodeURIComponent(id)}${tail}`;
export const finishBatch = (id, o) => call('POST', inBatch(id, '/finish'), o);
export const reopenBatch = (id, o) => call('POST', inBatch(id, '/reopen'), o);
export const markProcessed = (id, o) => call('POST', inBatch(id, '/processed'), o);
/** format: 'bsx' | 'csv'. Each call makes a new file; the server never overwrites an earlier export. */
export const createExport = (id, format, o) => call('POST', inBatch(id, '/exports'), {...o, body: {format}});
const EXPORT_TYPES = ['application/xml', 'text/xml', 'text/csv', 'application/json'];
/** An export file as a Blob, from its download_url: {ok: true, status, blob} or {ok: false, status, problem}, like call(). */
export async function downloadFile(url, {fetchImpl = globalThis.fetch} = {}) {
  let res;
  try { res = await fetchImpl(url, {credentials: 'same-origin', headers: {accept: '*/*'}}); }
  catch { return {ok: false, status: 0, problem: {code: 'offline', detail: 'No connection to the server.'}, retryAfterS: null}; }
  if (res.ok) {
    let blob;
    try { blob = await res.blob(); }
    catch { return {ok: false, status: 0, problem: {code: 'offline', detail: 'The connection dropped during the download.'}, retryAfterS: null}; }
    // A captive portal or proxy can answer 200 with its own page: save only what the server says an export is.
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const xml = type === 'application/xml' || type === 'text/xml';
    // A file that starts with a byte-order mark (EF BB BF) fails the `<?xml` check on purpose: our own server never sends one, so a BOM means
    // something else wrote the file. Keep it strict.
    const looksRight = EXPORT_TYPES.includes(type) && (!xml || (await blob.slice(0, 5).text()) === '<?xml');
    if (!looksRight) return {ok: false, status: res.status, problem: {code: 'not_an_export', title: 'That was not the export file'}, retryAfterS: null};
    return {ok: true, status: res.status, blob};
  }
  let data = null; try { data = await res.json(); } catch { /* not JSON */ }
  return {ok: false, status: res.status, problem: data && typeof data.code === 'string' ? data : {code: `http_${res.status}`, title: res.statusText || 'Server error'}, retryAfterS: null};
}

export function listCards(batchId, {cursor} = {}, o) {
  const q = new URLSearchParams({limit: '100'}); if (cursor) q.set('cursor', cursor);
  return call('GET', `/batches/${encodeURIComponent(batchId)}/cards?${q}`, o);
}
/**
 * Naming (A&S, slice 4: as narrow as possible): one crop per request, a JPEG of at most 1024 px and 300 KB made by
 * capture.js, plus which photo box it came from. Never the photo. The same key is reused on every retry of this crop.
 */
export function createCard(batchId, crop, {photo_id, box, drawer_code, color_guess}, key, o) {
  const form = new FormData();
  form.append('crop', crop, 'crop.jpg');
  form.append('meta', JSON.stringify({photo_id, box, drawer_code, kind: 'part', ...(color_guess ? {color_guess} : {})}));
  return call('POST', `/batches/${encodeURIComponent(batchId)}/cards`, {...o, form, key, tries: 1});
}
export function retryIdentify(cardId, crop, key, o) {
  const form = new FormData(); form.append('crop', crop, 'crop.jpg');
  return call('POST', `/cards/${encodeURIComponent(cardId)}/identify`, {...o, form, key, tries: 1});
}
/** The same crop, searched once as a minifig. The crop is still only in memory on this device. */
export function nameAsFig(cardId, crop, key, o) {
  const form = new FormData(); form.append('crop', crop, 'crop.jpg');
  return call('POST', `/cards/${encodeURIComponent(cardId)}/as-fig`, {...o, form, key, tries: 1});
}
export function listEvents(id, {afterSeq = 0, cursor} = {}, o) {
  const q = new URLSearchParams({after_seq: String(afterSeq), limit: '500'});
  if (cursor) q.set('cursor', cursor);
  return call('GET', `/batches/${encodeURIComponent(id)}/events?${q}`, o);
}
/** Each event's client_event_id is its own idempotency key on the server, so a resend is always safe. */
export const appendEvents = (id, events, o) => call('POST', `/batches/${encodeURIComponent(id)}/events`, {...o, body: {events}});
