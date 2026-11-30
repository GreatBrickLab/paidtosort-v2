// Slice 6c.2 (L-54, Chris Nov 29 9:15 PM): "Pieces in this fig", opened in place under a minifig card. Each piece has its
// color, qty and an icon-only part page link; values come from team-value.js only when the server sent them. Opening the
// list is screen-only: it writes nothing and changes no card state. Part out and Undo stay their own buttons.
import {h} from './dom.js';
import {pieceValue} from './team-value.js';

export const PART_PAGE = p => `https://www.bricklink.com/v2/catalog/catalogitem.page?${new URLSearchParams({P: p})}`;
const FIG_PAGE = m => `https://www.bricklink.com/v2/catalog/catalogitem.page?${new URLSearchParams({M: m})}`;
const swatch = id => h('span', {class: `swatch part-${id}`, 'aria-hidden': 'true'});
const pageLink = (act, href, label) => h('a', {class: 'btn btn-line icon-link', href, target: '_blank', rel: 'noopener noreferrer', ...act, 'aria-label': label, title: label},
  h('span', {'aria-hidden': 'true'}, '↗'));

/** The fig's own part page link, the toggle, and (when open) the list. Nothing at all for a part card. */
export function figPieces(c, open) {
  if (c.item_type !== 'M' || !c.chosen || !Array.isArray(c.fig_pieces)) return null;
  const link = pageLink({'data-action': 'fig-page'}, FIG_PAGE(c.chosen.part_no), `Open the fig's page: ${c.chosen.part_no}`);
  if (!c.fig_pieces.length) return h('div', {class: 'row-inline fig-pieces'}, h('p', {class: 'muted', 'data-slot': 'no-pieces'}, 'Piece list not known yet'), link);
  const id = `fig-pieces-${c.id}`;
  return h('div', {class: 'fig-pieces'},
    h('div', {class: 'row-inline'},
      h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'fig-pieces', 'data-card': c.id, 'aria-expanded': String(Boolean(open)), 'aria-controls': id},
        `Pieces in this fig (${c.fig_pieces.length})`),
      link),
    open ? h('ul', {class: 'plain piece-list', id, 'aria-label': 'Pieces in this fig'}, c.fig_pieces.map((p, i) => h('li', {class: 'piece-row'},
      swatch(p.color_id),
      h('span', {class: 'piece-name'}, h('span', {class: 'mono'}, p.part_no), ' ', p.name),
      h('span', {class: 'piece-meta'}, h('span', {class: 'muted'}, `${p.color_name} · × ${p.qty}`), pieceValue(c, i)),
      pageLink({'data-action': 'fig-piece-page'}, PART_PAGE(p.part_no), `Open part page: ${p.part_no}`)))) : null);
}
