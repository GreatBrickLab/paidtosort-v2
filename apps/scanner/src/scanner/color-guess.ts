// Slice 6d.1: the browser ranks the palette colors by how close each is to the crop's color (public/scanner/js/shared/color-guess.js)
// and sends that ranking with the crop. Here it is limited to the colors that exist for the part the card names, which decides the
// pre-picked color, the three chips and whether the card still says "Check color". Pure; the ranking is untrusted input, so it is
// re-read defensively and never decides anything the Catalog's valid colors don't allow.

/** One color in a ranking: how close it looks to the part (1 = same, near 0 = far off). */
export interface RankedColor { color_id: number; fit: number }
/** What a client sends. `algo` names the method that made the fits; the thresholds below are calibrated for the algos in ALGOS only. */
export interface ColorGuessInput { algo: string; ranked: RankedColor[]; printed?: RankedColor[] }
/** What the card event stores: the same, stamped by the server as the client's own unverified reading. algo is null on events stored before it existed. */
export interface ColorGuess { algo: string | null; source: 'client'; ranked: RankedColor[]; printed?: RankedColor[] }

/** The methods whose fit values SURE_FIT and CLOSE_RATIO were calibrated for. gbl-lab-v1: exp(-d/40), d = Lab distance (8-bit) to a 14-color palette. */
export const ALGOS: readonly string[] = ['gbl-lab-v1'];
/**
 * Whether a confident guess may take "Check color" off a card the sorter has not touched. Pending Chris and A&S; true is the behavior
 * since 6d.1. Set to false and every unconfirmed card keeps "Check color" however sure the guess is. This is the only place to change it.
 */
export const GUESS_MAY_HIDE_CHECK_COLOR = true;

/** The top color is trusted only at or above this fit... */
export const SURE_FIT = 0.4;
/** ...and only while the runner-up is not within this share of it (0.8: a runner-up at 80% of the top fit or better means "check"). */
export const CLOSE_RATIO = 0.8;
/** At most this many colors per ranking are kept. */
export const MAX_RANKED = 12;
const PRINTED = /(pb|pr|pat)\d/;

const rankedOf = (v: unknown): RankedColor[] => {
  const seen = new Set<number>();
  return (Array.isArray(v) ? v : []).slice(0, MAX_RANKED)
    .filter((x) => x && Number.isInteger(x.color_id) && x.color_id >= 0 && typeof x.fit === 'number' && x.fit >= 0 && x.fit <= 1)
    .filter((x) => !seen.has(x.color_id) && seen.add(x.color_id))
    .map((x) => ({ color_id: x.color_id, fit: x.fit }));
};

/** What the card event reads back: only well-formed entries, capped, a color's first entry only. null when there is nothing to keep. */
export function cleanGuess(raw: unknown): ColorGuess | null {
  const g = raw as { algo?: unknown; ranked?: unknown; printed?: unknown } | null;
  if (!g || typeof g !== 'object') return null;
  const ranked = rankedOf(g.ranked); const printed = rankedOf(g.printed);
  return ranked.length ? { algo: typeof g.algo === 'string' && g.algo ? g.algo : null, source: 'client', ranked, ...(printed.length ? { printed } : {}) } : null;
}

/** The guess as the server stores it: the client's fields, and `source: client` that no request can set. */
export const stampGuess = (g: ColorGuessInput): ColorGuess => ({ algo: g.algo, source: 'client', ranked: g.ranked, ...(g.printed ? { printed: g.printed } : {}) });

export interface ColorChoices {
  /** Every valid color: the guesses that exist for this part, best first, then the rest in catalog order (fit null). */
  ordered: { color_id: number; fit: number | null }[];
  /** False when the card should still say "Check color". */
  sure: boolean;
}

export function colorChoices(guess: Pick<ColorGuess, 'ranked' | 'printed'> & { algo?: string | null } | null, partNo: string, valid: number[]): ColorChoices {
  const rank = guess ? (PRINTED.test(partNo) && guess.printed?.length ? guess.printed : guess.ranked) : [];
  const ok = new Set(valid); const seen = new Set<number>();
  const ordered: ColorChoices['ordered'] = [];
  for (const r of rank) if (ok.has(r.color_id) && !seen.has(r.color_id)) { seen.add(r.color_id); ordered.push({ color_id: r.color_id, fit: r.fit }); }
  for (const id of valid) if (!seen.has(id)) { seen.add(id); ordered.push({ color_id: id, fit: null }); }
  const [a, b] = ordered;
  const sure = Boolean(guess) && ALGOS.includes(guess?.algo ?? '') && ordered.length > 0 && (ordered.length === 1
    || (a.fit !== null && a.fit >= SURE_FIT && (b.fit === null || b.fit <= CLOSE_RATIO * a.fit)));
  return { ordered, sure };
}

/** Does the card still say "Check color"? Only for a card the sorter has not touched, and not when a confident guess may hide it. */
export const checkColorShown = (edited: boolean, choices: ColorChoices | null, mayHide: boolean = GUESS_MAY_HIDE_CHECK_COLOR): boolean =>
  !edited && !(mayHide && choices?.sure);

export type ColorSource = 'sorter' | 'guess' | 'catalog';
/** Who chose the card's color: the sorter (any pick, even of the same color), the device's guess, or the first catalog color (no guess for this part). */
export function colorSourceOf(edited: boolean, choices: ColorChoices | null): ColorSource | null {
  if (edited) return 'sorter';
  const first = choices?.ordered[0];
  return first ? (first.fit !== null ? 'guess' : 'catalog') : null;
}
/** The weakest of several sources, for a lot built from more than one card: catalog, then guess, then sorter. */
export const weakestSource = (a: ColorSource | null, b: ColorSource | null): ColorSource | null =>
  a === null || b === null ? a ?? b : (['catalog', 'guess', 'sorter'] as const).find((x) => x === a || x === b)!;
