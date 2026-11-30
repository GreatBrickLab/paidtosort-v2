// Slice 6d.1: the browser ranks the palette colors by how close each is to the crop's color (public/scanner/js/shared/color-guess.js)
// and sends that ranking with the crop. Here it is limited to the colors that exist for the part the card names, which decides the
// pre-picked color, the three chips and whether the card still says "Check color". Pure; the ranking is untrusted input, so it is
// re-read defensively and never decides anything the Catalog's valid colors don't allow.

/** One color in a ranking: how close it looks to the part (1 = same, near 0 = far off). */
export interface RankedColor { color_id: number; fit: number }
export interface ColorGuess { ranked: RankedColor[]; printed?: RankedColor[] }

/** The top color is trusted only at or above this fit... */
export const SURE_FIT = 0.4;
/** ...and only while the runner-up is not within this share of it (0.8: a runner-up at 80% of the top fit or better means "check"). */
export const CLOSE_RATIO = 0.8;
/** At most this many colors per ranking are kept. */
export const MAX_RANKED = 12;
const PRINTED = /(pb|pr|pat)\d/;

const rankedOf = (v: unknown): RankedColor[] => (Array.isArray(v) ? v : []).slice(0, MAX_RANKED)
  .filter((x) => x && Number.isInteger(x.color_id) && x.color_id >= 0 && typeof x.fit === 'number' && x.fit >= 0 && x.fit <= 1)
  .map((x) => ({ color_id: x.color_id, fit: x.fit }));

/** What the card event stores: only well-formed entries, capped. null when there is nothing to keep. */
export function cleanGuess(raw: unknown): ColorGuess | null {
  const g = raw as { ranked?: unknown; printed?: unknown } | null;
  if (!g || typeof g !== 'object') return null;
  const ranked = rankedOf(g.ranked); const printed = rankedOf(g.printed);
  return ranked.length ? { ranked, ...(printed.length ? { printed } : {}) } : null;
}

export interface ColorChoices {
  /** Every valid color: the guesses that exist for this part, best first, then the rest in catalog order (fit null). */
  ordered: { color_id: number; fit: number | null }[];
  /** False when the card should still say "Check color". */
  sure: boolean;
}

export function colorChoices(guess: ColorGuess | null, partNo: string, valid: number[]): ColorChoices {
  const rank = guess ? (PRINTED.test(partNo) && guess.printed?.length ? guess.printed : guess.ranked) : [];
  const ok = new Set(valid); const seen = new Set<number>();
  const ordered: ColorChoices['ordered'] = [];
  for (const r of rank) if (ok.has(r.color_id) && !seen.has(r.color_id)) { seen.add(r.color_id); ordered.push({ color_id: r.color_id, fit: r.fit }); }
  for (const id of valid) if (!seen.has(id)) { seen.add(id); ordered.push({ color_id: id, fit: null }); }
  const [a, b] = ordered;
  const sure = Boolean(guess) && ordered.length > 0 && (ordered.length === 1
    || (a.fit !== null && a.fit >= SURE_FIT && (b.fit === null || b.fit <= CLOSE_RATIO * a.fit)));
  return { ordered, sure };
}
