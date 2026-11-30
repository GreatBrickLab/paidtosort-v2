// Sends this device's crops for naming, one crop per request, at most 3 at a time (BRIEF slice 4). Crops live only in
// memory here and are released once their card is named; a crop is never stored. A photo's crops wait until its
// photo.taken event has reached the server (the server checks the photo exists).
//   429 from our own limit (no card yet): wait Retry-After, then send the same request again.
//   429 / 502 / 504 from the namer: the server saved the card as `error`; retry after 1 s, 2 s, 4 s (plus jitter, or
//   Retry-After when longer), at most 3 tries, then stop and show Retry with the real reason.
//   No connection: wait until the device is back online, then resend with the same key (never a second card).
import {createCard, retryIdentify, newKey, reason} from './api.js';

export const MAX_IN_FLIGHT = 3;
export const MAX_TRIES = 3;
const BACKOFF_S = [1, 2, 4];
const ID_ERRORS = {id_service_busy: 'Naming is busy right now', id_service_error: 'Naming failed', id_service_timeout: 'Naming took too long'};

/** Plain words for why a crop isn't named, naming the real cause. */
export function namingReason(r) {
  const code = r.problem?.code;
  if (code === 'recognizer_not_configured') return 'Part naming isn\'t switched on here yet.';
  if (ID_ERRORS[code]) return `${ID_ERRORS[code]} (${r.status}).`;
  if (code === 'rate_limited') return `Too many parts named in a short time (${r.status}).`;
  return reason(r);
}

/**
 * deps: {api: {createCard, retryIdentify}, isSent(eventId), isOnline(), onChange(), onCard(card | null), now, setTimer, random, makeKey}
 * Job: {id, photoId, box, drawer, state: waiting | sending | retrying | done | failed, tries, cardId, reason, retryAt}
 */
export function createIdentifyQueue(batchId, {api = {createCard, retryIdentify}, isSent = () => true, isOnline = () => globalThis.navigator?.onLine !== false,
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
    const meta = {photo_id: job.photoId, box: job.box, drawer_code: job.drawer, ...(job.guess ? {color_guess: job.guess} : {})};
    const r = job.cardId ? await api.retryIdentify(job.cardId, job.blob, job.key) : await api.createCard(batchId, job.blob, meta, job.key);
    inFlight--;
    if (r.ok) finish(job, r.data);
    else if (r.status === 0) { job.tries--; job.state = 'waiting'; }
    else if (r.status === 409 && r.problem.code === 'retry_not_needed') { job.state = 'done'; job.blob = null; onCard(null); }
    else if (r.status === 429 && !r.problem.card_id) { job.tries--; job.reason = namingReason(r); schedule(job, r.retryAfterS ?? 30); }
    else if (r.problem.card_id && [429, 502, 504].includes(r.status)) {
      job.cardId = r.problem.card_id; job.reason = namingReason(r); job.key = makeKey(); onCard(null);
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
