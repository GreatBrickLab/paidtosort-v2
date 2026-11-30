// The only scanner file that may show money (L-40 scope note, Web Boss Nov 29). The server sends a batch's
// estimated_value_cents to team and admin only and leaves it out for sorters, so this shows nothing unless it came.
// A minifig card's own values (whole fig, each piece, the parts total, the suggestion) go to sorters too (Chris, Nov 29
// 9:16 PM; L-54). They are shown only when the server sent card.minifig.
import {h} from './dom.js';

/** The amount in words for the screen. A currency code Intl refuses still shows the amount, never an error. */
export function valueText(cents, currency) {
  const amount = cents / 100;
  try { return new Intl.NumberFormat('en-US', {style: 'currency', currency}).format(amount); }
  catch { return new Intl.NumberFormat('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(amount); }
}

/** from = a finish summary or a batch view. Returns null when the server sent no value. */
export function teamValue(from) {
  const cents = from?.estimated_value_cents;
  if (!Number.isInteger(cents) || typeof from.currency !== 'string') return null;
  return h('li', {'data-slot': 'team-value'}, `Estimated value: ${valueText(cents, from.currency)}`);
}

const SUGGEST = {keep: 'keep as fig', part_out: 'part out'};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** Why the suggestion is what it is: a close call says so, and how many pieces would be new lots. */
function why(m) {
  if (m.suggestion_reason !== 'close') return null;
  return Number.isInteger(m.new_lot_pieces) && m.new_lot_pieces > 0 ? `(close: ${plural(m.new_lot_pieces, 'piece')} would be new lots)` : '(close)';
}
/** A minifig card's values and the keep / part-out suggestion, only when the server sent card.minifig. */
export function figValues(card) {
  const m = card?.minifig;
  if (!m || typeof m.currency !== 'string') return null;
  const fig = Number.isInteger(m.fig_value_cents) ? `As a fig: ${valueText(m.fig_value_cents, m.currency)}` : null;
  const parts = Number.isInteger(m.part_out_value_cents) ? `Parted out: ${valueText(m.part_out_value_cents, m.currency)}` : null;
  const say = SUGGEST[m.suggestion] ? [`Suggested: ${SUGGEST[m.suggestion]}`, why(m)].filter(Boolean).join(' ') : 'Not enough value data to suggest.';
  return h('p', {class: 'muted', 'data-slot': 'fig-values'}, [fig, parts, say].filter(Boolean).join(' · '));
}

/** One piece's value in the piece list (index i of card.fig_pieces), only when the server sent it. */
export function pieceValue(card, i) {
  const m = card?.minifig; const v = m?.piece_values?.[i];
  if (!m || !v || !Number.isInteger(v.value_cents) || typeof m.currency !== 'string') return null;
  return h('span', {class: 'piece-value', 'data-slot': 'piece-value'}, valueText(v.value_cents, m.currency));
}

/** A held fig that named its missing pieces (L-56): what ordering them costs, the fig after ordering vs the pieces here parted out. Team and admin only: the server sends these fields to no one else. */
export function heldFigOrder(card) {
  const m = card?.minifig;
  if (!m || typeof m.currency !== 'string' || !('order_suggestion' in m)) return null;
  const v = c => valueText(c, m.currency);
  const cost = Number.isInteger(m.missing_value_cents) ? `Missing piece: ${v(m.missing_value_cents)}` : null;
  const both = Number.isInteger(m.net_if_ordered_cents) && Number.isInteger(m.present_parts_value_cents)
    ? `fig after ordering ${v(m.net_if_ordered_cents)} vs parted out ${v(m.present_parts_value_cents)}` : null;
  const say = m.order_suggestion === 'order_piece' ? `Order the missing piece: ${both}`
    : m.order_suggestion === 'part_out' ? `Suggested: part it out (${both})` : 'Not enough value data to suggest.';
  return h('p', {class: 'muted', 'data-slot': 'held-fig-order'}, [cost, say].filter(Boolean).join(' · '));
}
