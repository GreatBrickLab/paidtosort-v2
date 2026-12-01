// After a timeout, the fresh state decides whether a 409 means "already done". And what a second tap on Keep does with
// its outbox event: the client_event_id is the idempotency key.
import {ALREADY_DONE} from './api.js';

/** What the server shows once each tap has landed. A 409 after a timeout counts as done only when this matches. */
export const LANDED = {
  finish: b => b?.status === 'FINISHED',
  hold: c => c?.held === true,
  'hold-named': c => c?.held === true,
  'use-for-fig': c => Boolean(c?.completes),
  'part-out': c => c?.state === 'PARTED_OUT',
  'undo-part-out': c => c?.itemType === 'M' && c?.state !== 'PARTED_OUT',
  keep: c => c?.itemType === 'M' && c?.state === 'APPROVED',
  'as-fig': c => c?.itemType === 'M',
};

/**
 * @returns {'send' | 'retry' | 'new' | 'done' | 'leave'}
 * send: first tap. retry: that same event is still waiting and is the card's latest, so send it again.
 * new: a later change to this card came after it, or it already went out: a new event with a new id (Keep, Reopen, Drop, Keep).
 * done: refused after a timeout, and the fresh card shows it kept. leave: a real refusal, kept until the sorter taps OK.
 */
export function keepPlan({id, cardId, used, waiting, rejected, timedOut, landed}) {
  const hit = rejected.find(e => e.client_event_id === id);
  if (hit) return timedOut && ALREADY_DONE.has(String(hit.rejected?.reason ?? hit.reason).toUpperCase()) && landed ? 'done' : 'leave';
  const mine = waiting.filter(e => e.payload?.card_id === cardId);
  if (mine.some(e => e.client_event_id === id)) return mine.at(-1).client_event_id === id ? 'retry' : 'new';
  return used ? 'new' : 'send';
}
