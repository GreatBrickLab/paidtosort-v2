// Slice 6c.2 (L-54): keep a minifig whole or part it out. Pure; the numbers come from the Catalog (figValue, partOutValue).
// A close call is |F - P| <= max(0.50, 10% of the larger); it goes to part out only when a piece would be a new lot
// (Chris R2 #18: by higher value + new lots). With a value missing there is no suggestion: never guess.
export const CLOSE_ABS = 0.5;
export const CLOSE_PCT = 0.1;

export type FigSuggestion = { suggestion: 'keep' | 'part_out' | null; reason: 'higher' | 'close' | 'missing_values' };

export function figSuggestion(o: { fig: number | null; partOut: number | null; piecesKnown: number; newLotPieces: number }): FigSuggestion {
  const { fig, partOut } = o;
  if (fig === null || partOut === null || o.piecesKnown === 0) return { suggestion: null, reason: 'missing_values' };
  if (Math.abs(fig - partOut) <= Math.max(CLOSE_ABS, CLOSE_PCT * Math.max(fig, partOut)) + 1e-9) return { suggestion: o.newLotPieces > 0 ? 'part_out' : 'keep', reason: 'close' };
  return { suggestion: fig > partOut ? 'keep' : 'part_out', reason: 'higher' };
}

/** Chris, Nov 29 9:16 PM: "Sorters can see the fig and part prices too." Only a minifig card's own values; roles named here, so any other role gets null. */
export const FIG_VALUE_ROLES: readonly string[] = ['sorter', 'team', 'admin'];
export const seesFigValues = (role: string) => FIG_VALUE_ROLES.includes(role);
