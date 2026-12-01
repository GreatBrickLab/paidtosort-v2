// What a failed fig route (part out, hold, undo, use for a fig, name as a minifig) says on the batch screen.
// Part out and Hold are their own routes: the event log refuses a decision that carries held, or that makes new cards (route_only).
// Signed out is the shared isSignedOut check (401, or 403 with /me refused too, A&S API-O5-O6 C1), never a status test of its own.
import {isSignedOut, reason} from './api.js';

const FIG_PROBLEM = {
  not_a_minifig: 'This card is not a minifig.',
  decision_not_allowed: 'That choice is not allowed for this card right now.',
  fig_in_flight: 'Still looking for a minifig. Wait a moment, then tap again.',
  invalid_request: 'This fig has no known pieces, so it cannot be parted out.',
  no_fig_match: 'This piece no longer finishes that held fig. Keep it as a part or set it aside.',
};

/** me: for tests (defaults to GET /me inside isSignedOut). */
export async function figSay(r, me) {
  if (r.problem?.code === 'timeout') return reason(r);
  if (r.problem?.code === 'pieces_decided') return `Some of this fig's pieces are already decided (${r.problem.decided} of ${r.problem.total} pieces). Reopen them first, then undo.`;
  if (r.status === 0) return 'Parting out and holding need the server. Try again when you are back online.';
  if (await isSignedOut(r, me)) return 'You are signed out. Sign in again, then try again.';
  return FIG_PROBLEM[r.problem?.code] ?? `That didn't work. ${reason(r)}`;
}
