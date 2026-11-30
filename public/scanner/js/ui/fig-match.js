// Slice 6c.4 (L-56): a held fig names its missing pieces, and a later scan of one of them offers to finish that fig.
// Hold without naming still works in one tap ("Not sure which"). Choosing pieces is screen-only until Hold is tapped.
// No values here: the order-or-part-out numbers for a held fig are team and admin only, shown by the one team-value file.
import {h} from './dom.js';

const pieceText = p => `${p.name || p.part_no} (${p.color_name})`;

/** The pieces chooser under a fig, after "Hold: a piece is missing". picked: the chosen indexes of card.fig_pieces. */
export function holdChooser(c, picked, busy) {
  const off = Boolean(busy);
  return h('fieldset', {class: 'hold-chooser'},
    h('legend', {}, 'Which piece is missing?'),
    h('div', {class: 'chips', role: 'group', 'aria-label': 'Missing pieces'}, c.fig_pieces.map((p, i) =>
      h('button', {type: 'button', class: 'chip', 'data-action': 'missing-piece', 'data-card': c.id, 'data-index': i, 'aria-pressed': String(picked.has(i)), disabled: off},
        h('span', {class: 'mono'}, p.part_no), ' ', pieceText(p)))),
    h('div', {class: 'row-inline card-actions'},
      h('button', {type: 'button', class: 'btn btn-gold', 'data-action': 'hold-confirm', 'data-card': c.id, disabled: off || !picked.size}, 'Hold'),
      h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'hold-unsure', 'data-card': c.id, disabled: off}, 'Not sure which')));
}

/** The pieces a hold names, for the server: only pieces of this fig. */
export const missingFrom = (c, picked) => [...picked].sort((a, b) => a - b).map(i => c.fig_pieces[i]).filter(Boolean)
  .map(p => ({part_no: p.part_no, color_id: p.color_id, qty: 1}));

/** "Held: missing ..." for a held fig that named its pieces. */
export const heldText = c => (c.missing_pieces?.length ? `Held: missing ${c.missing_pieces.map(pieceText).join(', ')}` : null);

const where = m => `batch ${m.batch_name}, drawer ${m.drawer_code}`;
/** On an undecided part that finishes one of this sorter's held figs. */
export function matchNote(c) {
  const m = c.fig_match;
  if (!m) return null;
  return h('p', {class: 'row-note', 'data-slot': 'fig-match'}, `This finishes held fig ${m.fig_name} (${where(m)}). Use it for that fig, or keep it as a part.`);
}
export const useForFigButton = (c, busy) => (c.fig_match && c.allowed_decisions.includes('set_aside')
  ? h('button', {type: 'button', class: 'btn btn-gold', 'data-action': 'use-for-fig', 'data-card': c.id, disabled: Boolean(busy)}, 'Use for that fig') : null);

/** One line per missing piece that was found: where it was set aside. The fig itself stays held. */
export const foundLine = m => `Missing piece found: ${m.name || m.part_no} (${m.color_name}), set aside in batch ${m.batch_name}, drawer ${m.drawer_code}`;
/** On a held fig's own card (the owner, and team and admin reading that batch). */
export const foundLines = c => (c.missing_found?.length ? c.missing_found.map(m => h('p', {class: 'muted', 'data-slot': 'missing-found'}, foundLine(m))) : null);

/** A piece set aside for a held fig. */
export const usedText = c => (c.completes ? `Set aside for held fig ${c.completes.fig_name}` : null);
