// One card in the batch list, in one fixed template (DESIGN-ROUND2 #16): the whole crop on a mat beside the info, the picture
// column exactly as tall as the info, badges and chips in rows that fill the width. Three sizes (Concept A): the next card is
// big, other undecided cards are compact rows (tap to make one next), decided cards are thin rows with Undo or Reopen.
// No prices, no vendor names (the part page link is an icon), no urgency words. Each card renders inside a guard.
import {h} from './dom.js';
import {figValues, heldFigOrder} from './team-value.js';
import {figPieces, PART_PAGE} from './fig-pieces.js';
import {foundLines, heldText, holdChooser, matchNote, useForFigButton, usedText} from './fig-match.js';

const STATE = {identifying: 'Naming…', error: 'Not named yet', no_match: 'No match', check_by_hand: 'Check by hand', pending: 'Ready to check',
  approved: 'Approved', dropped: 'Dropped', set_aside: 'Set aside', unknown: 'Unknown', parted_out: 'Parted out'};
const BADGE = {wanted: 'Wanted', held_fig: 'Finishes a held fig', parts_we_need: 'Parts We Need', order_needs: 'Open order', new_lot: 'New lot', check_color: 'Check color', check_mold: 'Check mold', rare_1: 'Rare', rare_5: 'Very rare', rare_20: 'Rarest'};
const ID_ERROR = {id_service_busy: 'Naming was busy.', id_service_error: 'Naming failed.', id_service_timeout: 'Naming took too long.'};
const pct = s => (typeof s === 'number' ? `${Math.round(s * 100)}% sure` : null);

/** Copies an in-memory crop canvas (a canvas can only sit in one place), or says the picture isn't on this device. */
export function picture(thumb, cls = 'card-pic', piece = false) {
  if (!thumb) return h('div', {class: `${cls} mat mat-none`}, h('span', {class: 'mat-label'}, piece ? 'Fig piece' : 'No picture on this device'));
  const cv = document.createElement('canvas'); cv.width = thumb.width; cv.height = thumb.height;
  cv.getContext('2d')?.drawImage(thumb, 0, 0);
  cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'The part as photographed');
  return h('div', {class: `${cls} mat`}, cv);
}

/** Always ringed (DESIGN-ROUND2 #15), so black shows in dark mode and white in light mode. */
export const swatch = id => h('span', {class: `swatch${id === null || id === undefined ? ' swatch-none' : ` part-${id}`}`, 'aria-hidden': 'true'});

/** The part shown: the chosen one, else naming's top match. A name we have is never hidden (preview, Nov 29). */
const shown = c => c.chosen ?? c.identify?.candidates?.[0] ?? null;
/** Below the auto-pick cutoff (server: top score under 0.70, or the top two within 0.05) the top match is marked "check". */
const unsure = c => !c.chosen && c.state === 'check_by_hand';

function title(c) {
  const p = shown(c);
  if (!p) return STATE[c.state] ?? 'Part';
  return [h('span', {class: 'mono part-no'}, p.part_no), ' ', h('span', {class: 'part-name'}, p.name),
    unsure(c) ? [' ', h('span', {class: 'tag-check'}, 'check')] : null];
}
const where = c => [c.parent_card_id ? 'Piece of a parted-out fig' : null, c.photo_number ? `Photo ${c.photo_number}` : null, c.box ? `Box ${c.box}` : null, c.drawer_code ? `Drawer ${c.drawer_code}` : null].filter(Boolean).join(' · ');

function stateRow(c, job) {
  const a = (text, ...kids) => h('div', {class: 'row-note tone-warn', 'data-slot': 'card-state'}, h('p', {}, text), kids);
  if (c.state === 'identifying') return h('p', {class: 'muted', 'data-slot': 'card-state'}, 'Naming this part…');
  if (c.state === 'error') {
    const why = job?.reason ?? ID_ERROR[c.identify?.error_code] ?? 'Naming failed.';
    if (job?.state === 'retrying' || job?.state === 'sending') return a(`${why} Trying again…`);
    return job?.hasCrop
      ? a(`${why} `, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'retry-identify', 'data-card': c.id}, 'Try naming again'))
      : a(`${why} The picture isn't on this device any more, so drop it or put it with the unknowns.`);
  }
  if (c.state === 'no_match') return a('Naming found no match. Drop it, or put it with the unknowns.');
  if (c.state === 'check_by_hand') return a('Naming isn\'t sure. Check it against the part, pick the right one below, or drop it.');
  return null;
}

function picks(c) {
  const list = c.identify?.candidates ?? [];
  if (c.state !== 'check_by_hand' || !list.length) return null;
  return h('ul', {class: 'plain picks', 'aria-label': 'Which part is it?'}, list.map((x, i) => h('li', {},
    h('button', {type: 'button', class: 'btn btn-line pick', 'data-action': 'pick', 'data-card': c.id, 'data-index': i, 'aria-pressed': String(c.pick === i)},
      h('span', {class: 'mono'}, x.part_no), h('span', {class: 'pick-name'}, x.name), h('span', {class: 'muted'}, pct(x.score))))));
}

const colorButton = (c, x, cls, grid = false) => h('button', {type: 'button', class: cls, ...(grid ? {'data-action': 'grid-color'} : {'data-action': 'color'}), 'data-card': c.id, 'data-color': x.color_id, 'aria-pressed': String(c.color_id === x.color_id)},
  swatch(x.color_id), x.name);

/** The best three guesses as chips, then "More colors": every color that exists for this part, in a compact grid right here (never a pop-up). */
function colors(c, open) {
  if (c.item_type !== 'P' || !c.chosen) return null;
  if (!c.colors.length) return h('p', {class: 'muted'}, 'Colors load once this is saved.');
  const all = c.valid_colors ?? [];
  const more = all.length > c.colors.length;
  return h('div', {class: 'color-picker', 'data-slot': 'colors'},
    h('div', {class: 'chips', role: 'group', 'aria-label': 'Color'}, c.colors.map(x => colorButton(c, x, 'chip')),
      more ? h('button', {type: 'button', class: 'chip chip-more', 'data-action': 'more-colors', 'data-card': c.id, 'aria-expanded': String(Boolean(open)), 'aria-controls': `colors-all-${c.id}`}, 'More colors') : null),
    more && open ? h('div', {id: `colors-all-${c.id}`, class: 'color-grid', role: 'group', 'aria-label': `All colors for this part, ${all.length}`, tabindex: '0', 'data-slot': 'color-grid'},
      all.map(x => colorButton(c, x, 'chip chip-grid', true))) : null);
}

function qty(c) {
  return h('div', {class: 'qty', role: 'group', 'aria-label': 'How many'},
    h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'qty-minus', 'data-card': c.id, disabled: c.qty <= 1, 'aria-label': 'One fewer'}, '−'),
    h('output', {class: 'qty-n', 'aria-live': 'polite', 'aria-label': `${c.qty} of this part`}, `× ${c.qty}`),
    h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'qty-plus', 'data-card': c.id, disabled: c.qty >= 9999, 'aria-label': 'One more'}, '+'));
}

/** A minifig: Keep as fig, Part out or Hold (missing piece), then Drop or Unknown (Chris, Nov 23). No Set aside of its own. */
function figDecisions(c, busy, holdPicked) {
  const can = d => c.allowed_decisions.includes(d);
  const off = Boolean(busy);
  if (holdPicked && can('set_aside')) return holdChooser(c, holdPicked, busy);
  return h('div', {class: 'row-inline card-actions'},
    can('approved') ? h('button', {type: 'button', class: 'btn btn-gold', 'data-action': 'keep-fig', 'data-card': c.id, disabled: off}, 'Keep as fig') : null,
    can('approved') && c.fig_piece_count ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'part-out', 'data-card': c.id, disabled: off}, 'Part out') : null,
    can('set_aside') ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'hold-fig', 'data-card': c.id, disabled: off}, 'Hold: a piece is missing') : null,
    can('dropped') ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'drop', 'data-card': c.id, disabled: off}, 'Drop') : null,
    can('unknown') ? h('button', {type: 'button', class: 'btn btn-quiet', 'data-action': 'unknown', 'data-card': c.id, disabled: off}, 'Unknown') : null);
}

const WANTED = ['wanted', 'parts_we_need', 'order_needs'];
const wanted = c => WANTED.some(b => c.badges?.includes(b));
/** Quiet, in the card: a wanted part is set aside and stays out of the drawer. A sorter's card never says which list wants it (A&S #43 I1). */
function wantedNote(c) {
  const order = c.badges?.includes('order_needs');
  if (!wanted(c)) return null;
  const text = order
    ? "Wanted part found. Set it aside: don't put this in the drawer. An open order needs this part."
    : "Wanted part found. Set it aside: don't put this in the drawer.";
  return h('p', {class: 'muted', 'data-slot': 'wanted-flag'}, text);
}

/** A part or a no-match box, while its crop is still on this device: the sorter can send that same crop to the minifig search. A wanted card can only be set aside. */
function nameAsFig(c, hasCrop, busy) {
  if (!hasCrop || c.item_type === 'M' || c.parent_card_id || wanted(c)) return null;
  if (!['no_match', 'pending', 'check_by_hand'].includes(c.state)) return null;
  return h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'name-as-fig', 'data-card': c.id, disabled: Boolean(busy)}, 'This is a minifig');
}

function decisions(c, hasCrop, busy) {
  const can = d => c.allowed_decisions.includes(d);
  return h('div', {class: 'row-inline card-actions'},
    nameAsFig(c, hasCrop, busy),
    useForFigButton(c, busy),
    can('approved') ? h('button', {type: 'button', class: `btn ${c.fig_match ? 'btn-line' : 'btn-gold'}`, 'data-action': 'approve', 'data-card': c.id}, c.fig_match ? 'Keep as part' : 'Approve') : null,
    can('set_aside') ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'set-aside', 'data-card': c.id}, 'Set aside') : null,
    can('dropped') ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'drop', 'data-card': c.id}, 'Drop') : null,
    can('unknown') ? h('button', {type: 'button', class: 'btn btn-quiet', 'data-action': 'unknown', 'data-card': c.id}, 'Unknown') : null,
    c.chosen && c.item_type === 'P' ? h('a', {class: 'btn btn-line icon-link', href: PART_PAGE(c.chosen.part_no), target: '_blank', rel: 'noopener noreferrer',
      'data-action': 'part-page', 'aria-label': 'Open part page', title: 'Open part page'}, h('span', {'aria-hidden': 'true'}, '↗')) : null);
}

/** The next card: everything needed to decide it, nothing else. */
export function bigCard(c, {thumb, piece, job, ro, busy, figNote, hasCrop, piecesOpen, moreOpen, holdPicked} = {}) {
  const sure = c.state === 'pending' || unsure(c) ? pct(shown(c)?.score) : null;
  return h('article', {class: 'card card-next', 'data-card': c.id, 'data-state': c.state, 'aria-labelledby': `card-h-${c.id}`},
    picture(thumb, 'card-pic', piece),
    h('div', {class: 'card-info'},
      h('h3', {id: `card-h-${c.id}`, class: 'card-title', tabindex: '-1'}, title(c)),
      h('p', {class: 'muted card-where'}, [where(c), sure].filter(Boolean).join(' · ')),
      stateRow(c, job),
      c.badges.length ? h('ul', {class: 'plain badges', 'aria-label': 'Notes'}, c.badges.map(b => h('li', {class: `badge badge-${b}`}, BADGE[b] ?? b))) : null,
      wantedNote(c),
      matchNote(c),
      c.merges_into ? h('p', {class: 'muted'}, 'Same part and color as an earlier card in this drawer: they count as one lot.') : null,
      c.item_type === 'M' ? figValues(c) : null,
      figPieces(c, piecesOpen),
      figNote ? h('p', {class: 'row-note tone-bad', role: 'status', 'data-slot': 'fig-status'}, figNote) : null,
      ro ? h('p', {class: 'muted'}, `× ${c.qty}`)
        : [picks(c), colors(c, moreOpen), c.chosen ? qty(c) : null, c.item_type === 'M' && c.chosen ? figDecisions(c, busy, holdPicked) : decisions(c, hasCrop, busy)]));
}

/** An undecided card that isn't next: tap to open it in place. */
export function compactCard(c, {thumb, piece} = {}) {
  return h('div', {class: 'card card-compact', 'data-card': c.id, 'data-state': c.state},
    h('button', {type: 'button', class: 'card-open', 'data-action': 'expand', 'data-card': c.id},
      picture(thumb, 'card-pic-sm', piece),
      h('span', {class: 'card-line'}, h('span', {class: 'card-title-sm'}, h('span', {class: 'sr-only'}, 'Open: '), title(c)), h('span', {class: 'muted'}, [where(c), c.state === 'pending' || unsure(c) ? pct(shown(c)?.score) : null, STATE[c.state]].filter(Boolean).join(' · ')))));
}

/** What a decided card says. A kept fig is "Kept as fig"; a held fig names why; a parted-out fig points at its pieces. */
function thinState(c) {
  if (c.item_type === 'M' && c.state === 'approved') return 'Kept as fig';
  if (c.held) return heldText(c) ?? (c.hold_reason === 'missing_piece' ? 'Held: a piece is missing' : 'Held');
  if (c.completes && c.state === 'set_aside') return usedText(c);
  if (c.state === 'parted_out') return 'Parted out: its pieces are below';
  return STATE[c.state];
}

/** A decided card: picture, qty, swatch, part, and its way back (a parted-out fig's is Undo part out, which needs the server). */
export function thinCard(c, {thumb, piece, ro, busy, figNote} = {}) {
  const muted = c.state !== 'approved';
  return h('div', {class: `card card-thin${muted ? ' is-muted' : ''}`, 'data-card': c.id, 'data-state': c.state},
    picture(thumb, 'card-pic-xs', piece),
    h('p', {class: 'card-line'},
      h('span', {class: 'card-title-sm'}, c.chosen ? [c.item_type === 'M' ? null : swatch(c.color_id), ' ', title(c)] : shown(c) ? title(c) : where(c)),
      h('span', {class: 'muted'}, [`× ${c.qty}`, thinState(c), c.badges.includes('new_lot') && c.state === 'approved' ? 'New lot' : null].filter(Boolean).join(' · '))),
    ro ? null : c.state === 'parted_out'
      ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'undo-part-out', 'data-card': c.id, disabled: Boolean(busy)}, 'Undo part out')
      : c.state === 'approved'
        ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'reopen', 'data-card': c.id, 'aria-label': `Reopen ${c.chosen?.part_no ?? 'card'}`}, 'Reopen')
        : h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'undo', 'data-card': c.id, 'aria-label': `Undo ${thinState(c).toLowerCase()}`}, 'Undo'),
    c.held ? [foundLines(c), heldFigOrder(c)] : null,
    figNote ? h('p', {class: 'row-note tone-bad', role: 'status', 'data-slot': 'fig-status'}, figNote) : null);
}

/** A kept box with no card yet (waiting, naming, or stopped before the server made a card). */
export function jobRow(job, {thumb} = {}) {
  const text = job.state === 'failed' ? job.reason : job.state === 'retrying' ? `${job.reason ?? 'Waiting'} Trying again soon…` : job.state === 'sending' ? 'Naming…' : 'Waiting to send…';
  return h('div', {class: `card card-thin${job.state === 'failed' ? ' is-failed' : ''}`, 'data-job': job.id},
    picture(thumb, 'card-pic-xs'),
    h('p', {class: 'card-line'}, h('span', {class: 'card-title-sm'}, `Box ${job.box}`), h('span', {class: 'muted'}, text)),
    job.state === 'failed' && job.hasCrop ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'retry-identify', 'data-job': job.id}, 'Try naming again') : null);
}

/** One bad card shows an error row; the rest of the list still renders (DESIGN-ROUND2 #13). */
export function guarded(render, c, ctx) {
  try { return render(c, ctx); } catch {
    return h('div', {class: 'row-note tone-bad', 'data-card': c?.id ?? null}, h('p', {}, 'This card couldn\'t be shown. Reload the page to try again.'));
  }
}
