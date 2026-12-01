// Sends this device's crops for naming, one crop per request, at most 3 at a time (BRIEF slice 4). Crops live only in
// memory here and are released once their card is named; a crop is never stored. A photo's crops wait until its
// photo.taken event has reached the server (the server checks the photo exists).
//   429 from our own limit (no card yet): wait Retry-After, then send the same request again.
//   429 / 502 / 504 from the namer: the server saved the card as `ERROR`; retry after 1 s, 2 s, 4 s (plus jitter, or
//   Retry-After when longer), at most 3 tries, then stop and show Retry with the real reason.
//   The public answer carries no card id or error code (0.2.0-draft1), so whether the card was saved is read from the card
//   list (this photo and box): status and that lookup decide, never the message text (C10).
//   No connection: wait until the device is back online, then resend with the same key (never a second card).
import {createCard, retryIdentify, findCardFor, newKey, reason} from './api.js';

export const MAX_IN_FLIGHT = 3;
export const MAX_TRIES = 3;
const BACKOFF_S = [1, 2, 4];
const NAMER = {429: 'Naming is busy right now', 502: 'Naming failed', 504: 'Naming took too long'};

/** Plain words for why a crop isn't named, naming the real cause. saved: the server kept the card (the namer answered). */
export function namingReason(r, saved = false) {
  if (r.status === 503) return 'Part naming isn\'t switched on here yet.';
  if (r.status === 429 && !saved) return `Too many parts named in a short time (${r.status}).`;
  if (NAMER[r.status]) return `${NAMER[r.status]} (${r.status}).`;
  return reason(r);
}

/**
 * deps: {api: {createCard, retryIdentify, findCardFor}, isSent(eventId), isOnline(), onChange(), onCard(card | null), now, setTimer, random, makeKey}
 * Job: {id, photoId, box, drawer, state: waiting | sending | retrying | done | failed, tries, cardId, reason, retryAt}
 */
export function createIdentifyQueue(batchId, {api = {createCard, retryIdentify, findCardFor}, isSent = () => true, isOnline = () => globalThis.navigator?.onLine !== false,
  onChange = () => {}, onCard = () => {}, now = () => Date.now(), setTimer = (fn, ms) => setTimeout(fn, ms), random = Math.random, makeKey = newKey,
  colorGuess = null} = {}) {
  const jobs = []; let inFlight = 0;
  // Crops are read one after another, so the requests still go out in the order the crops were queued.
  let reading = Promise.resolve();
  const inOrder = blob => { const p = reading.then(() => colorGuess(blob)); reading = p.catch(() => null); return p; };

  function schedule(job, waitS) {
    job.state = 'retrying'; job.retryAt = now() + waitS * 1000;
    setTimer(() => { if (job.state === 'retrying') { job.state = 'waiting'; job.retryAt = null; pump(); } }, waitS * 1000);
  }
  function finish(job, card) { job.state = 'done'; job.cardId = card.id; job.blob = null; job.guess = null; job.reason = null; onCard(card); }

  async function run(job) {
    job.state = 'sending'; job.tries++; inFlight++; onChange();
    // The color guess reads this crop once, before it is sent; a retry of an existing card keeps the guess it already has.
    if (colorGuess && !job.cardId && job.guess === undefined) job.guess = await inOrder(job.blob);
    const meta = {photoId: job.photoId, box: job.box, drawerCode: job.drawer, ...(job.guess ? {colorGuess: job.guess} : {})};
    const r = job.cardId ? await api.retryIdentify(job.cardId, job.blob, job.key) : await api.createCard(batchId, job.blob, meta, job.key);
    // 429, 502 and 504 can come after the card was saved: a retry knows its card; a first send looks it up by photo and box.
    const saved = r.ok || ![429, 502, 504].includes(r.status) ? null : job.cardId ?? (await api.findCardFor(batchId, {photoId: job.photoId, box: job.box}))?.id ?? null;
    inFlight--;
    if (r.ok) finish(job, r.data);
    else if (r.status === 0) { job.tries--; job.state = 'waiting'; }
    else if (r.status === 409 && r.problem.field === 'card') { job.state = 'done'; job.blob = null; onCard(null); } // already named: nothing to retry
    else if (r.status === 429 && !saved) { job.tries--; job.reason = namingReason(r); schedule(job, r.retryAfterS ?? 30); }
    else if (saved) {
      job.cardId = saved; job.reason = namingReason(r, true); job.key = makeKey(); onCard(null);
      if (job.tries >= MAX_TRIES) job.state = 'failed';
      else schedule(job, Math.max(r.status === 429 ? r.retryAfterS ?? 0 : 0, BACKOFF_S[job.tries - 1] * (1 + 0.25 * random())));
    } else { job.state = 'failed'; job.reason = namingReason(r); }
    onChange(); pump();
  }

  function pump() {
    if (!isOnline()) return;
    for (const job of jobs) {
      if (inFlight >= MAX_IN_FLIGHT) break;
      if (job.state === 'waiting' && isSent(job.eventId)) run(job);
    }
  }

  return {
    /** Queues the non-empty crops of one photo. Empty crops ("Not a part?") are never sent. */
    add({photoId, eventId, drawer, crops}) {
      crops.forEach((c, i) => { if (!c.empty && c.blob) jobs.push({id: `${photoId}#${i + 1}`, photoId, eventId, box: i + 1, drawer, blob: c.blob, key: makeKey(), state: 'waiting', tries: 0, cardId: null, reason: null, retryAt: null}); });
      onChange(); pump();
    },
    pump,
    /** The sorter's Retry: the same crop, a fresh set of tries. */
    retry(id) {
      const job = jobs.find(j => j.id === id || j.cardId === id);
      if (!job?.blob || job.state === 'sending') return false;
      job.state = 'waiting'; job.tries = 0; job.reason = null; if (job.cardId) job.key = makeKey();
      onChange(); pump(); return true;
    },
    jobs: () => jobs.map(({blob, key, guess, ...j}) => ({...j, hasCrop: Boolean(blob)})),
    /** Jobs not finished yet (waiting, sending, retrying or failed without a card). */
    open: () => jobs.filter(j => j.state !== 'done').length,
  };
}
