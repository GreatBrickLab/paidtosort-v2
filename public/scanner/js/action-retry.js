// What a second tap on Keep does with the one outbox event for that card. The client_event_id is the idempotency key.
import {ALREADY_DONE} from './api.js';

/**
 * @returns {'send' | 'retry' | 'done' | 'leave'}
 * send: no event yet. retry: the same event is still waiting. done: a refusal after a timeout means it already landed.
 * leave: the server refused it for real, so it stays until the sorter taps OK.
 */
export function keepPlan({id, waiting, rejected, timedOut}) {
  const hit = rejected.find(e => e.client_event_id === id);
  const why = hit?.rejected?.reason ?? hit?.reason;
  if (hit && timedOut && ALREADY_DONE.has(why)) return 'done';
  if (waiting.some(e => e.client_event_id === id)) return 'retry';
  if (hit) return 'leave';
  return 'send';
}
