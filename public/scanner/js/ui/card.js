// One card in the batch list, direction C (slice 6e.1, Chris's pick Nov 30): every card is a slim row (crop thumb, catalog
// thumb when the API sends one, part no + one-line name, the main badge, qty and a quick Approve). Tapping the row opens the
// full detail in place (aria-expanded); the open card is the "next" one. Decided cards are thin done rows with Undo or Reopen.
// Renders only from the card's API fields, so a third-party client can draw the same card. Controls look small (28 px, Approve
// 34 px) but keep a 44 px tap area (L-24). No prices, no vendor names (the part page link is an icon), no urgency words.
import {h} from './dom.js';
import {figValues, heldFigOrder} from './team-value.js';
import {figPieces, PART_PAGE} from './fig-pieces.js';
import {foundLines, heldText, holdChooser, matchNote, useForFigButton, usedText} from './fig-match.js';

// Card states, badges and naming errors are UPPER_CASE choices in the API (0.2.0-draft1, O-7, O-8). Class names and
// data-state stay lower case (lc), so the stylesheet and its badge colors are unchanged.
const STATE = {IDENTIFYING: 'Naming…', ERROR: 'Not named yet', NO_MATCH: 'No match', CHECK_BY_HAND: 'Check by hand', PENDING: 'Ready to check',
  APPROVED: 'Approved', DROPPED: 'Dropped', SET_ASIDE: 'Set aside', UNKNOWN: 'Unknown', PARTED_OUT: 'Parted out'};
const BADGE = {WANTED: 'Wanted', HELD_FIG: 'Finishes a held fig', PARTS_WE_NEED: 'Parts We Need', ORDER_NEEDS: 'Open order', NEW_LOT: 'New lot', CHECK_COLOR: 'Check color', CHECK_MOLD: 'Check mold', RARE_1: 'Rare', RARE_5: 'Very rare', RARE_20: 'Rarest'};
const ID_ERROR = {ID_SERVICE_BUSY: 'Naming was busy.', ID_SERVICE_ERROR: 'Naming failed.', ID_SERVICE_TIMEOUT: 'Naming took too long.'};
const lc = v => String(v ?? '').toLowerCase();
const pct = s => (typeof s === 'number' ? `${Math.round(s * 100)}% sure` : null);

const svg = (d, size = 16) => { const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); el.setAttribute('viewBox', '0 0 16 16'); el.setAttribute('width', size); el.setAttribute('height', size); el.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', d); path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.6'); el.append(path); return el; };
/** A small picture-frame mark where no crop is on this device (never a tall empty grey box: QA 03fdd52f). */
const NO_PIC = () => svg('M2.5 3.5h11v9h-11zM4 11l3-3.5 2 2 1.5-1.5L12.5 11', 20);
const CHEVRON = open => svg(open ? 'M3 10l5-5 5 5' : 'M3 6l5 5 5-5', 14);

/** Copies an in-memory crop canvas (a canvas can only sit in one place), or says the picture isn't on this device. */
export function picture(thumb, cls = 'card-pic', piece = false) {
  if (!thumb) return h('div', {class: `${cls} mat mat-none`}, NO_PIC(), h('span', {class: 'mat-label sr-only'}, piece ? 'Fig piece' : 'No picture on this device'));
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
const unsure = c => !c.chosen && c.state === 'CHECK_BY_HAND';

function title(c) {
  const p = shown(c);
  if (!p) return STATE[c.state] ?? 'Part';
  return [h('span', {class: 'mono part-no'}, p.partNo), ' ', h('span', {class: 'part-name'}, p.name),
    unsure(c) ? [' ', h('span', {class: 'tag-check'}, 'check')] : null];
}
/** Where a card came from. The server's display labels are used as sent, so the card line and the API text are the same
 *  ("Photo 2 · Box 2", "Drawer test-a1": the first typed spelling; QA e69e8c50 #2, #3). Raw fields only when there is no display. */
export const whereParts = c => [c.parentCardId ? 'Piece of a parted-out fig' : null,
  ...(c.display ? [c.display.photoLabel, c.display.drawerLabel]
    : [c.photoNumber ? `Photo ${c.photoNumber}` : null, c.box ? `Box ${c.box}` : null, c.drawerCode ? `Drawer ${c.drawerCode}` : null])].filter(Boolean);
export const where = c => whereParts(c).join(' · ');
/** A meta line whose items never break inside ("Drawer TEST-" / "01", QA eb24eee9 N4): lines break only between items. */
// Each separator stays with the item before it (no-break space, then the dot, inside that item's span), so a line never
// starts with a dot; the plain space after it is the only place the line may break (QA 28bd7fb N4).
const metaItems = items => items.flatMap((t, i) => [i ? ' ' : null, h('span', {class: 'nobreak'}, i < items.length - 1 ? `${t}\u00a0·` : t)]).filter(Boolean);

function stateRow(c, job, ro = false) {
  const a = (text, ...kids) => h('div', {class: 'row-note tone-warn', 'data-slot': 'card-state'}, h('p', {}, text), kids);
  if (c.state === 'IDENTIFYING') return h('p', {class: 'muted', 'data-slot': 'card-state'}, 'Naming this part…');
  if (c.state === 'ERROR') {
    const why = job?.reason ?? ID_ERROR[c.identify?.errorCode] ?? 'Naming failed.';
    if (job?.state === 'retrying' || job?.state === 'sending') return a(`${why} Trying again…`);
    return job?.hasCrop
      ? a(`${why} `, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'retry-identify', 'data-card': c.id}, 'Try naming again'))
      : a(`${why} The picture isn't on this device any more, so drop it or put it with the unknowns.`);
  }
  // Read-only (another sorter's batch, or a finished one) has no picks or buttons, so it never says "below" (QA 03fdd52f).
  if (c.state === 'NO_MATCH') return a(ro ? 'Naming found no match. Only the batch owner can drop it or put it with the unknowns.' : 'Naming found no match. Drop it, or put it with the unknowns.');
  if (c.state === 'CHECK_BY_HAND') return a(ro ? 'Naming isn\'t sure. Only the batch owner can pick the right part.' : 'Naming isn\'t sure. Check it against the part, pick the right one below, or drop it.');
  return null;
}

function picks(c) {
  const list = c.identify?.candidates ?? [];
  if (c.state !== 'CHECK_BY_HAND' || !list.length) return null;
  return h('ul', {class: 'plain picks', 'aria-label': 'Which part is it?'}, list.map((x, i) => h('li', {},
    h('button', {type: 'button', class: 'btn btn-line pick', 'data-action': 'pick', 'data-card': c.id, 'data-index': i, 'aria-pressed': String(c.pick === i)},
      h('span', {class: 'mono'}, x.partNo), h('span', {class: 'pick-name'}, x.name), h('span', {class: 'muted'}, pct(x.score))))));
}

const colorButton = (c, x, cls, grid = false) => h('button', {type: 'button', class: cls, ...(grid ? {'data-action': 'grid-color'} : {'data-action': 'color'}), 'data-card': c.id, 'data-color': x.colorId, 'aria-pressed': String(c.colorId === x.colorId)},
  swatch(x.colorId), x.name);

/** The best three guesses as chips, then "More colors": every color that exists for this part, in a compact grid right here (never a pop-up). */
function colors(c, open) {
  if (c.itemType !== 'P' || !c.chosen) return null;
  if (!c.colors.length) return h('p', {class: 'muted'}, 'Colors load once this is saved.');
  const all = c.validColors ?? [];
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
  const can = d => c.allowedDecisions.includes(d);
  const off = Boolean(busy);
  if (holdPicked && can('SET_ASIDE')) return holdChooser(c, holdPicked, busy);
  return h('div', {class: 'row-inline card-actions'},
    can('APPROVED') ? h('button', {type: 'button', class: 'btn btn-gold', 'data-action': 'keep-fig', 'data-card': c.id, disabled: off}, 'Keep as fig') : null,
    can('APPROVED') && c.figPieceCount ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'part-out', 'data-card': c.id, disabled: off}, 'Part out') : null,
    can('SET_ASIDE') ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'hold-fig', 'data-card': c.id, disabled: off}, 'Hold: a piece is missing') : null,
    can('DROPPED') ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'drop', 'data-card': c.id, disabled: off}, 'Drop') : null,
    can('UNKNOWN') ? h('button', {type: 'button', class: 'btn btn-quiet', 'data-action': 'unknown', 'data-card': c.id, disabled: off}, 'Unknown') : null);
}

const WANTED = ['WANTED', 'PARTS_WE_NEED', 'ORDER_NEEDS'];
const wanted = c => WANTED.some(b => c.badges?.includes(b));
/** Quiet, in the card: a wanted part is set aside and stays out of the drawer. A sorter's card never says which list wants it (A&S #43 I1). */
function wantedNote(c) {
  const order = c.badges?.includes('ORDER_NEEDS');
  if (!wanted(c)) return null;
  const text = order
    ? "Wanted part found. Set it aside: don't put this in the drawer. An open order needs this part."
    : "Wanted part found. Set it aside: don't put this in the drawer.";
  return h('p', {class: 'muted', 'data-slot': 'wanted-flag'}, text);
}

/** A part or a no-match box, while its crop is still on this device: the sorter can send that same crop to the minifig search. A wanted card can only be set aside. */
function nameAsFig(c, hasCrop, busy) {
  if (!hasCrop || c.itemType === 'M' || c.parentCardId || wanted(c)) return null;
  if (!['NO_MATCH', 'PENDING', 'CHECK_BY_HAND'].includes(c.state)) return null;
  return h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'name-as-fig', 'data-card': c.id, disabled: Boolean(busy)}, 'This is a minifig');
}

function decisions(c, hasCrop, busy) {
  const can = d => c.allowedDecisions.includes(d);
  return h('div', {class: 'row-inline card-actions'},
    nameAsFig(c, hasCrop, busy),
    useForFigButton(c, busy),
    can('APPROVED') ? h('button', {type: 'button', class: `btn ${c.figMatch ? 'btn-line' : 'btn-gold'}`, 'data-action': 'approve', 'data-card': c.id}, c.figMatch ? 'Keep as part' : 'Approve') : null,
    can('SET_ASIDE') ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'set-aside', 'data-card': c.id}, 'Set aside') : null,
    can('DROPPED') ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'drop', 'data-card': c.id}, 'Drop') : null,
    can('UNKNOWN') ? h('button', {type: 'button', class: 'btn btn-quiet', 'data-action': 'unknown', 'data-card': c.id}, 'Unknown') : null,
    c.chosen && c.itemType === 'P' ? h('a', {class: 'btn btn-line icon-link', href: PART_PAGE(c.chosen.partNo), target: '_blank', rel: 'noopener noreferrer',
      'data-action': 'part-page', 'aria-label': 'Open part page', title: 'Open part page'}, h('span', {'aria-hidden': 'true'}, '↗')) : null);
}

/** The catalog picture (openapi imageUrl, API-RULES §21.1), its URL used exactly as sent. CSP img-src stays 'self' (no CSP
 * change), so it is drawn only from this origin's picture path (the prefix checked below); any backslash is refused
 * (browsers read it as a slash).
 * Anything refused collapses the box, the same as null or a picture that fails to load (review of #50 F2, A&S L1).
 * TODO(card-data 7c, BRIEF-image-url): the API sends no imageUrl yet. */
export function pictureUrl(url, origin = location.origin) {
  if (typeof url !== 'string' || url.includes('\\')) return null;
  let u; try { u = new URL(url, origin); } catch { return null; }
  return u.origin === origin && u.pathname.startsWith('/img/') ? url : null;
}
function catalogPic(c, cls) {
  const url = pictureUrl(shown(c)?.imageUrl);
  if (!url) return null;
  const img = h('img', {src: url, alt: '', width: 56, height: 56, loading: 'lazy', decoding: 'async'});
  const box = h('div', {class: `${cls} mat`, 'data-slot': 'catalog-pic'}, img);
  img.addEventListener('error', () => box.remove(), {once: true});
  return box;
}
const media = (c, thumb, piece, cls) => h('div', {class: 'c-media'}, picture(thumb, cls, piece), catalogPic(c, cls));

/** The one badge a collapsed row has room for: the one that changes what the sorter does first. */
const FIRST = ['WANTED', 'PARTS_WE_NEED', 'ORDER_NEEDS', 'HELD_FIG', 'CHECK_COLOR', 'CHECK_MOLD', 'RARE_20', 'RARE_5', 'RARE_1', 'NEW_LOT'];
const mainBadge = c => { const b = FIRST.find(x => c.badges?.includes(x)) ?? c.badges?.[0]; return b ? h('span', {class: `badge badge-${lc(b)}`}, BADGE[b] ?? b) : null; };
/** A collapsed row's quick Approve: a sure part that can be approved as it stands (not check by hand, not a fig, not a fig
 * match). A card with Check color or Check mold has no quick Approve: the row shows one badge, so the sorter opens it to see
 * the check (API-RULES §8.5.5, L-59, L-62; API Manager review of #50, F1). */
const CHECKS = ['CHECK_COLOR', 'CHECK_MOLD'];
const quick = c => c.itemType === 'P' && c.chosen && !c.figMatch && c.state === 'PENDING' && c.allowedDecisions.includes('APPROVED')
  && !CHECKS.some(b => c.badges?.includes(b));

/** The open card ("next"): the row on top, then everything needed to decide it in place. */
export function bigCard(c, {thumb, piece, job, ro, busy, figNote, hasCrop, piecesOpen, moreOpen, holdPicked} = {}) {
  const sure = c.state === 'PENDING' || unsure(c) ? pct(shown(c)?.score) : null;
  const no = shown(c)?.partNo ?? 'card';
  return h('article', {class: 'card card-next', 'data-card': c.id, 'data-state': lc(c.state), 'aria-labelledby': `card-h-${c.id}`},
    h('div', {class: 'c-head'},
      media(c, thumb, piece, 'card-pic'),
      h('div', {class: 'card-info'},
        h('h3', {id: `card-h-${c.id}`, class: 'card-title', tabindex: '-1'}, title(c)),
        h('p', {class: 'muted card-where'}, metaItems([...whereParts(c), sure, `× ${c.qty}`].filter(Boolean))),
        c.badges.length ? h('ul', {class: 'plain badges', 'aria-label': 'Notes'}, c.badges.map(b => h('li', {class: `badge badge-${lc(b)}`}, BADGE[b] ?? b))) : null),
      h('button', {type: 'button', class: 'btn c-tog', 'data-action': 'collapse', 'data-card': c.id, 'aria-expanded': 'true', 'aria-label': `Close ${no} details`}, CHEVRON(true))),
    h('div', {class: 'c-more'},
      stateRow(c, job, ro),
      wantedNote(c),
      matchNote(c),
      c.mergesInto ? h('p', {class: 'muted'}, 'Same part and color as an earlier card in this drawer: they count as one lot.') : null,
      c.itemType === 'M' ? figValues(c) : null,
      figPieces(c, piecesOpen),
      figNote ? h('p', {class: 'row-note tone-bad', role: 'status', 'data-slot': 'fig-status'}, figNote) : null,
      ro ? null : [picks(c), colors(c, moreOpen), c.chosen ? qty(c) : null, c.itemType === 'M' && c.chosen ? figDecisions(c, busy, holdPicked) : decisions(c, hasCrop, busy)]));
}

/** An undecided card that isn't open: one slim row (about 74 px). Tap it to open it in place; a sure part has a quick Approve. */
export function compactCard(c, {thumb, piece, ro} = {}) {
  const meta = [where(c), c.state === 'PENDING' || unsure(c) ? pct(shown(c)?.score) : null, STATE[c.state]].filter(Boolean).join(' · ');
  const no = shown(c)?.partNo ?? 'card';
  return h('div', {class: 'card card-compact', 'data-card': c.id, 'data-state': lc(c.state)},
    h('button', {type: 'button', class: 'card-open', 'data-action': 'expand', 'data-card': c.id, 'aria-expanded': 'false'},
      media(c, thumb, piece, 'card-pic-sm'),
      h('span', {class: 'card-line'},
        h('span', {class: 'card-title-sm c-l1'}, h('span', {class: 'sr-only'}, 'Open: '), title(c)),
        h('span', {class: 'c-l2'}, mainBadge(c), h('span', {class: 'muted c-meta'}, meta), h('span', {class: 'c-qty'}, `× ${c.qty}`))),
      h('span', {class: 'c-chev'}, CHEVRON(false))),
    !ro && quick(c) ? h('button', {type: 'button', class: 'btn btn-gold c-quick', 'data-action': 'approve', 'data-card': c.id, 'aria-label': `Approve ${no}`}, 'Approve') : null);
}

/** What a decided card says. A kept fig is "Kept as fig"; a held fig names why; a parted-out fig points at its pieces. */
function thinState(c) {
  if (c.itemType === 'M' && c.state === 'APPROVED') return 'Kept as fig';
  if (c.held) return heldText(c) ?? (c.holdReason === 'MISSING_PIECE' ? 'Held: a piece is missing' : 'Held');
  if (c.completes && c.state === 'SET_ASIDE') return usedText(c);
  if (c.state === 'PARTED_OUT') return 'Parted out: its pieces are below';
  return STATE[c.state];
}

/** A decided card: picture, qty, swatch, part, and its way back (a parted-out fig's is Undo part out, which needs the server). */
export function thinCard(c, {thumb, piece, ro, busy, figNote} = {}) {
  const muted = c.state !== 'APPROVED';
  return h('div', {class: `card card-thin${muted ? ' is-muted' : ''}`, 'data-card': c.id, 'data-state': lc(c.state)},
    picture(thumb, 'card-pic-xs', piece),
    h('p', {class: 'card-line'},
      h('span', {class: 'card-title-sm'}, c.chosen ? [c.itemType === 'M' ? null : swatch(c.colorId), ' ', title(c)] : shown(c) ? title(c) : where(c)),
      h('span', {class: 'muted'}, [`× ${c.qty}`, thinState(c), c.badges.includes('NEW_LOT') && c.state === 'APPROVED' ? 'New lot' : null].filter(Boolean).join(' · '))),
    ro ? null : c.state === 'PARTED_OUT'
      ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'undo-part-out', 'data-card': c.id, disabled: Boolean(busy)}, 'Undo part out')
      : c.state === 'APPROVED'
        ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'reopen', 'data-card': c.id, 'aria-label': `Reopen ${c.chosen?.partNo ?? 'card'}`}, 'Reopen')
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
