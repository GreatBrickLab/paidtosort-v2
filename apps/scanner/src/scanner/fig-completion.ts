// Slice 6c.4 (L-56): a found piece that finishes a held fig. The match is worked out when a card is read, because the color
// can change after the card is added. Only the scanning batch owner's held figs count (Web Boss, Nov 30: "same team" is the
// same owner). Nothing here writes, stores or caches anything.
import { pieceNames } from './display-names';
import type { Catalog } from './adapters/catalog';
import { type BatchState, type Card, cardColorId, chosen, isUndecided, itemType } from './reducer';
import { CLOSE_ABS, CLOSE_PCT } from './fig-value';

/** One missing piece of one held fig. */
export interface HeldPiece { fig_card_id: string; fig_batch_id: string; fig_name: string; batch_name: string; drawer_code: string; part_no: string; color_id: number; at: string }
/** Where a found piece was set aside: its own batch and drawer (never money). */
export interface Filled { part_no: string; color_id: number; batch_name: string; drawer_code: string }
/** The owner's held missing pieces in OTHER batches, and the slots already filled (fig|part|color), with where each piece went. */
export interface FigIndex { pieces: HeldPiece[]; found: Map<string, Filled> }
export const EMPTY_INDEX: FigIndex = { pieces: [], found: new Map() };

export const foundKey = (fig: string, part: string, color: number) => `${fig}|${part}|${color}`;

/** Held figs in this batch that named their missing pieces. */
export function heldPieces(s: BatchState, cat: Catalog): HeldPiece[] {
  const out: HeldPiece[] = [];
  for (const c of s.cards) {
    if (!c.held || !c.missing?.length) continue;
    const p = chosen(c);
    for (const m of c.missing) out.push({ fig_card_id: c.id, fig_batch_id: s.batch.id, fig_name: p?.name || (p ? cat.part(p.part_no)?.name ?? '' : '') || p?.part_no || 'Held fig',
      batch_name: s.batch.name, drawer_code: c.drawer, part_no: m.part_no, color_id: m.color_id, at: c.updated_at });
  }
  return out;
}

/** Pieces in this batch already used for a held fig. */
export function foundPieces(s: BatchState): [string, Filled][] {
  return s.cards.filter((c) => !c.held && c.decision === 'set_aside' && c.completes).map((c) => [foundKey(c.completes!.card_id, c.completes!.part_no, c.completes!.color_id),
    { part_no: c.completes!.part_no, color_id: c.completes!.color_id, batch_name: s.batch.name, drawer_code: c.drawer }]);
}

/** The missing pieces of a held card that were found and set aside, with where they went (the owner's own card, and team and admin). */
export function missingFound(c: Card, cat: Catalog, found: Map<string, Filled>) {
  if (!c.held || !c.missing?.length) return null;
  const out = c.missing.flatMap((m) => { const f = found.get(foundKey(c.id, m.part_no, m.color_id)); if (!f) return [];
    const v = { part_no: m.part_no, name: cat.part(m.part_no)?.name ?? '', color_id: m.color_id, color_name: cat.colorName(m.color_id) };
    return [{ ...v, ...pieceNames(v), batch_name: f.batch_name, drawer_code: f.drawer_code }]; });
  return out.length ? out : null;
}

/** The held fig this undecided part card would finish, newest held first, or null. */
export function figMatch(s: BatchState, c: Card, cat: Catalog, idx: FigIndex): HeldPiece | null {
  const p = chosen(c);
  if (!p || itemType(c) !== 'P' || !isUndecided(c)) return null;
  const color = cardColorId(c, cat);
  if (color === null) return null;
  const found = new Map([...idx.found, ...foundPieces(s)]);
  const all = [...heldPieces(s, cat), ...idx.pieces].filter((x) => x.fig_card_id !== c.id && x.part_no === p.part_no && x.color_id === color
    && !found.has(foundKey(x.fig_card_id, x.part_no, x.color_id)));
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return all[0] ?? null;
}

/** Team and admin only (Chris R2 2:15 PM): what the missing pieces cost, the fig after ordering them, the pieces still here, and which way to go. */
export function orderSuggestion(fig: number | null, partOut: number | null, missingCost: number | null) {
  if (fig === null || partOut === null || missingCost === null) return { net: null, present: null, suggestion: null };
  const net = Math.round((fig - missingCost) * 100) / 100; const present = Math.round((partOut - missingCost) * 100) / 100;
  const margin = Math.max(CLOSE_ABS, CLOSE_PCT * Math.max(net, present));
  return { net, present, suggestion: net - present > margin + 1e-9 ? 'order_piece' as const : 'part_out' as const };
}
