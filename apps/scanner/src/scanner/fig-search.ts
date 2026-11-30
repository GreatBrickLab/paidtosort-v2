// One extra naming, and only then, on the same crop: the minifig search runs once when the parts search said nothing useful (L-49),
// or when its top part is a minifig component (slice 6a.2, L-52). Never after a parts error, never more than once, same slot and caps.
import type { Candidate } from './adapters/recognizer';
import type { Identify } from './reducer';
import { LOW, needsHand } from './reducer';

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

/**
 * Slice 6a.2 (L-52). A box drawn around a whole minifig often comes back from the parts search as a confident minifig PART (torso,
 * legs, head, hair ...), so the weak-answer fallback never runs. The rule for "this part is a minifig component", either of:
 *  1. The namer's own category starts with "Minifigure" and the part after the comma is a body part: head, hair, headgear, torso, legs,
 *     hips, arm, hand, neckwear, body wear. Utensils, weapons, capes and other accessories are not triggers: they are sorted loose.
 *  2. The part number matches a small vetted list of body-part molds: torso 973 (973pb0001c01, 973c01, 973b...), 76382, 88585; legs 970
 *     (970c00, 970d01, 970x, 970b...), 41879, 37364, 16709; hips 971; hips and legs 3815 / 3816 / 3817 (3815c01, 3815pr...); head 3626,
 *     28621; arms 981 / 982; hands 983; hair 3625 / 3901 / 62810 / 6093 / 92081. 3818 to 3820 stay off it (our names number arms and hands 981 to 983).
 */
const COMPONENT_CATEGORY = /^minifig(?:ure)?s?\s*,\s*(?:head|hair|headgear|torso|legs|hips|arm|arms|hand|hands|neckwear|body wear)\b/i;
// Exact part numbers plus letter-led print and variant suffixes (973pb0001c01, 970c00, 3626bpb0123, 3815c01). A digit right after the base
// number is a different part (36260, 39010, 9730), so it never matches.
const COMPONENT_ID = /^(?:973(?:[pcb][a-z0-9]*)?|970(?:[cdxb][a-z0-9]*)?|971(?:x[a-z0-9]*)?|381[567](?:(?:c|pr)[a-z0-9]*)?|98[123](?:[cp][a-z0-9]*)?|(?:3626|28621|76382|88585|41879|37364|16709|3625|3901|62810|6093|92081)(?:[a-z][a-z0-9]*)?)$/i;
export function isMinifigComponent(c: Pick<Candidate, 'part_no' | 'category'>): boolean {
  return (typeof c.category === 'string' && COMPONENT_CATEGORY.test(c.category.trim())) || COMPONENT_ID.test(c.part_no);
}

/** The parts answer is confident enough to stand on its own (at or above FIG_TRY_BELOW) but its top match is a minifig component. */
export function topIsMinifigComponent(raw: { status: string; candidates?: Candidate[] }): boolean {
  const top = raw.status === 'ok' ? raw.candidates?.[0] : undefined;
  return !!top && top.item_type === 'P' && top.score >= FIG_TRY_BELOW && isMinifigComponent(top);
}

/** A whole standing or lying minifig is a long box: its long side is 1.5 to 2.4 times its short side. A loose torso (about 1.3), head or legs (about 1) is not. */
export const WHOLE_FIG_ASPECT = { min: 1.5, max: 2.4 } as const;
export function fitsWholeFig(size?: { w: number; h: number } | null): boolean {
  if (!size || size.w <= 0 || size.h <= 0) return false;
  const r = Math.max(size.w, size.h) / Math.min(size.w, size.h);
  return r >= WHOLE_FIG_ASPECT.min && r <= WHOLE_FIG_ASPECT.max;
}

/**
 * After a component trigger: what the card becomes. Chris (Nov 23): LOOSE minifig pieces stay normal part cards, so the part wins unless
 * the figure is clearly the better answer. The card becomes a fig card only when:
 *   1. the fig answer clears L-10 (top at least 0.70, top is a minifig, not within 0.05 of the next), AND
 *   2. the fig top score is strictly higher than the top part score (an equal score stays a part), OR the crop's shape fits a whole fig (fitsWholeFig).
 * The check-by-hand fig path (a fig that does not clear L-10) is used only when the part is not confident either (top part under 0.70) and the
 * fig scores higher: it never turns a card with a confident part into a fig. Anything else, including a fig error or no fig, leaves the part
 * card exactly as the parts search made it (L-51).
 */
export function componentFigChoice(parts: Identify, fig: Identify, crop?: { w: number; h: number } | null): 'fig' | 'part' {
  const top = fig.candidates?.[0];
  if (fig.status !== 'ok' || !top || top.item_type !== 'M') return 'part';
  const partTop = parts.candidates?.[0]?.score ?? 0;
  if (figClearsCutoff(fig)) return top.score > partTop || fitsWholeFig(crop) ? 'fig' : 'part';
  return partTop < LOW && top.score > partTop ? 'fig' : 'part';
}
