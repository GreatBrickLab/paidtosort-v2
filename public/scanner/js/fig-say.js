// What a failed fig route (part out, hold, undo, use for a fig, name as a minifig) says on the batch screen.
// Part out and Hold are their own routes: the event log refuses a decision that carries held, or that makes new cards (route_only).
// Signed out is the shared isSignedOut check (403 with /me/ refused too, A&S API-O5-O6 C1, P C2), never a status test of its own.
// Errors are told apart by status and field key only (C10): `pieces` and `fig` are the two fig 409s with a field key;
// any other refusal shows the server's own words.
import {isSignedOut, reason} from './api.js';

/** me: for tests (defaults to GET /me/ inside isSignedOut). ctx.pieces: {decided, total} for this fig's pieces on this screen. */
export async function figSay(r, me, ctx = {}) {
  if (r.problem?.kind === 'timeout') return reason(r);
  if (r.status === 409 && r.problem?.field === 'pieces') {
    const p = ctx.pieces;
    return p?.total ? `Some of this fig's pieces are already decided (${p.decided} of ${p.total} pieces). Reopen them first, then undo.`
      : 'Some of this fig\'s pieces are already decided. Reopen them first, then undo.';
  }
  if (r.status === 409 && r.problem?.field === 'fig') return 'Still looking for a minifig. Wait a moment, then tap again.';
  if (r.status === 0) return 'Parting out and holding need the server. Try again when you are back online.';
  if (await isSignedOut(r, me)) return 'You are signed out. Sign in again, then try again.';
  return `That didn't work. ${reason(r)}`;
}
