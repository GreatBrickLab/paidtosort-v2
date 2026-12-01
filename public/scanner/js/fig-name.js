// "This is a minifig": one Idempotency-Key per tap, reused on every retry of that tap (a timeout can leave the write landed).
import {nameAsFig, stickyAction} from './api.js';

export const NO_FIG = 'No minifig found. Pick a part, or drop it.';

/** deps: {landed(cardId) → does the fresh card show a minifig?, api}. Returns name(cardId, crop, o) → the API result. */
export function createFigNamer({landed = async () => false, api = {nameAsFig}} = {}) {
  const taps = new Map();
  return async function name(cardId, crop, o) {
    const tap = taps.get(cardId) ?? taps.set(cardId, stickyAction()).get(cardId);
    const r = await tap.run(key => api.nameAsFig(cardId, crop, key, o), () => landed(cardId));
    // A request that never got an answer, or was told the same search is still running, keeps its key. Any other answer ends the tap (the server remembers a failed search by key).
    if (r.ok || (r.status > 0 && !(r.status === 409 && r.problem?.field === 'fig'))) taps.delete(cardId);
    return r;
  };
}

/** True when the answer is a card that was not turned into a minifig (the part and its candidates are as they were). */
export const stayedPart = r => r.ok && !r.already && r.data?.itemType !== 'M';
