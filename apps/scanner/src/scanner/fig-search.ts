// One extra naming, and only then: the parts search said nothing useful, so try the minifig search once on the same crop.
// The fig answer is kept only when it would be auto-picked (L-10) and its top match is a minifig. Anything else stays "no match".
import type { Identify } from './reducer';
import { needsHand } from './reducer';

/** A parts answer this weak is treated like no match: try the minifig search. At or above this, the part answer stands. */
export const FIG_TRY_BELOW = 0.3;

export function partsWorthAFigSearch(id: Identify): boolean {
  if (id.status === 'none') return true;
  if (id.status !== 'ok' || !id.candidates?.length) return false;
  return id.candidates[0].score < FIG_TRY_BELOW;
}

/** True when the fig answer clears L-10 (top at least 0.70, and not within 0.05 of the next) and is a minifig. */
export function figClearsCutoff(id: Identify): boolean {
  const top = id.candidates?.[0];
  return id.status === 'ok' && !!top && top.item_type === 'M' && !needsHand(id);
}
