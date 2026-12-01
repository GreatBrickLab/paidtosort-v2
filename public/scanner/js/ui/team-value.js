// The only scanner file that may show money (L-40 scope note, Web Boss Nov 29). The server sends a batch's
// estimatedValue to team and admin only and leaves it out for sorters, so this shows nothing unless it came.
// A minifig card's own values (whole fig, each piece, the parts total, the suggestion) go to sorters too (Chris, Nov 29
// 9:16 PM; L-54). They are shown only when the server sent card.minifig.
import {h} from './dom.js';

/** Money in the API is a 2-decimal string ("12.34", 0.2.0-draft1); anything else is not shown. */
export const isMoney = v => typeof v === 'string' && /^-?\d+\.\d{2}$/.test(v);
/** The amount in words for the screen. A currency code Intl refuses still shows the amount, never an error. */
export function valueText(money, currency) {
  const amount = Number(money);
  try { return new Intl.NumberFormat('en-US', {style: 'currency', currency}).format(amount); }
  catch { return new Intl.NumberFormat('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(amount); }
}

/** from = a finish summary or a batch view. Returns null when the server sent no value. */
export function teamValue(from) {
  const v = from?.estimatedValue;
  if (!isMoney(v) || typeof from.currency !== 'string') return null;
  return h('li', {'data-slot': 'team-value'}, `Estimated value: ${valueText(v, from.currency)}`);
}

const SUGGEST = {KEEP: 'keep as fig', PART_OUT: 'part out'};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** Why the suggestion is what it is: a close call says so, and how many pieces would be new lots. */
function why(m) {
  if (m.suggestionReason !== 'CLOSE') return null;
  return Number.isInteger(m.newLotPieces) && m.newLotPieces > 0 ? `(close: ${plural(m.newLotPieces, 'piece')} would be new lots)` : '(close)';
}
/** A minifig card's values and the keep / part-out suggestion, only when the server sent card.minifig. */
export function figValues(card) {
  const m = card?.minifig;
  if (!m || typeof m.currency !== 'string') return null;
  const fig = isMoney(m.figValue) ? `As a fig: ${valueText(m.figValue, m.currency)}` : null;
  const parts = isMoney(m.partOutValue) ? `Parted out: ${valueText(m.partOutValue, m.currency)}` : null;
  const say = SUGGEST[m.suggestion] ? [`Suggested: ${SUGGEST[m.suggestion]}`, why(m)].filter(Boolean).join(' ') : 'Not enough value data to suggest.';
  return h('p', {class: 'muted', 'data-slot': 'fig-values'}, [fig, parts, say].filter(Boolean).join(' · '));
}

/** One piece's value in the piece list (index i of card.figPieces), only when the server sent it. */
export function pieceValue(card, i) {
  const m = card?.minifig; const v = m?.pieceValues?.[i];
  if (!m || !v || !isMoney(v.value) || typeof m.currency !== 'string') return null;
  return h('span', {class: 'piece-value', 'data-slot': 'piece-value'}, valueText(v.value, m.currency));
}

/** A held fig that named its missing pieces (L-56): what ordering them costs, the fig after ordering vs the pieces here parted out. Team and admin only: the server sends these fields to no one else. */
export function heldFigOrder(card) {
  const m = card?.minifig;
  if (!m || typeof m.currency !== 'string' || !('orderSuggestion' in m)) return null;
  const v = x => valueText(x, m.currency);
  const cost = isMoney(m.missingValue) ? `Missing piece: ${v(m.missingValue)}` : null;
  const both = isMoney(m.netIfOrdered) && isMoney(m.presentPartsValue)
    ? `fig after ordering ${v(m.netIfOrdered)} vs parted out ${v(m.presentPartsValue)}` : null;
  const say = m.orderSuggestion === 'ORDER_PIECE' ? `Order the missing piece: ${both}`
    : m.orderSuggestion === 'PART_OUT' ? `Suggested: part it out (${both})` : 'Not enough value data to suggest.';
  return h('p', {class: 'muted', 'data-slot': 'held-fig-order'}, [cost, say].filter(Boolean).join(' · '));
}
