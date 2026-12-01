// The batch IS the list (DESIGN-ROUND2 Concept A): drawers are dividers in one list, never pages of their own (v1 failure #17).
// Each photo is a row under its drawer, and its boxes sit under it: a card once the server has one, otherwise the box's
// naming job, otherwise the crop itself ("Not a part?" boxes are never sent).
import {h} from './dom.js';
import {bigCard, compactCard, thinCard, jobRow, guarded} from './card.js';
import {isDecided} from '../shared/cards.js';
import {drawerLabel} from '../shared/reducer.js';

const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;

/** One crop, whole, on a neutral mat (Chris's default picture style until he picks; BRIEF open question 1). */
function crop(c, i) {
  return h('li', {class: 'mat', 'data-empty': c.empty ? 'true' : null}, c.thumb,
    h('span', {class: 'mat-label'}, c.empty ? `Box ${i + 1} · Not a part?` : `Box ${i + 1}`));
}

function boxes(p, crops, ctx) {
  const cards = ctx.cards.filter(c => c.photoId === p.id);
  const jobs = ctx.jobs.filter(j => j.photoId === p.id);
  const items = [];
  for (let box = 1; box <= p.boxes; box++) {
    const thumb = crops?.[box - 1]?.thumb ?? null;
    const job = jobs.find(j => j.box === box);
    const here = cards.filter(c => c.box === box);
    // A parted-out fig's pieces share its box and come right after it; they have no picture of their own.
    for (const card of here) {
      const view = card.id === ctx.nextId ? bigCard : isDecided(card) ? thinCard : compactCard;
      const fig = ctx.figs?.[card.id];
      items.push(h('li', {}, guarded(view, card, {thumb: card.parentCardId ? null : thumb, piece: Boolean(card.parentCardId), job, ro: ctx.ro, busy: ctx.figBusy === card.id, figNote: fig, piecesOpen: ctx.piecesOpen?.has(card.id), moreOpen: ctx.moreOpen?.has(card.id), holdPicked: ctx.holdOpen?.get(card.id), hasCrop: Boolean(crops?.[box - 1]?.blob) && !ctx.figTried?.has(card.id)})));
    }
    if (!here.length && job) items.push(h('li', {}, jobRow(job, {thumb})));
  }
  const loose = crops ? crops.map((c, i) => [c, i]).filter(([, i]) => !cards.some(c => c.box === i + 1) && !jobs.some(j => j.box === i + 1)) : [];
  return [items.length ? h('ol', {class: 'plain cards', 'data-picture': 'mat', 'aria-label': `Parts in photo ${p.number}`}, items) : null,
    loose.length ? h('ol', {class: 'plain mats', 'aria-label': `Boxes in photo ${p.number}`}, loose.map(([c, i]) => crop(c, i))) : null];
}

function photoRow(p, crops, ctx) {
  return h('li', {class: 'photo-row', 'data-photo': p.id},
    h('p', {}, h('strong', {}, `Photo ${p.number}`), ` · ${plural(p.boxes, 'box', 'boxes')}`), boxes(p, crops, ctx));
}

/**
 * cropsFor(photoId) gives this device's in-memory crops, or null (another device, or after a reload).
 * ctx: {cards (server views with this device's waiting events laid on top), jobs (naming jobs), nextId (the big card), ro (read-only: no card controls)}.
 */
export function timeline(state, cropsFor = () => null, ctx = {cards: [], jobs: [], nextId: null, ro: false}) {
  if (!state.drawers.length) return h('p', {class: 'muted', 'data-slot': 'no-drawers'}, 'No drawers yet.');
  return h('ol', {class: 'plain timeline', 'aria-label': 'Drawers in this batch'}, state.drawers.map(d => {
    const current = d.code === state.current_drawer;
    const photos = state.photo_list.filter(p => p.drawer === d.code);
    return h('li', {class: `divider${current ? ' divider-current' : ''}`, id: `drawer-${d.code.replace(/[^A-Z0-9_-]/g, '_')}`, 'data-drawer': d.code},
      h('div', {class: 'divider-head'},
        h('h3', {class: 'divider-name'}, 'Drawer ', h('span', {class: 'mono'}, drawerLabel(state, d.code))),
        current ? h('span', {class: 'status status-open'}, 'Open now') : null,
        h('span', {class: 'muted'}, d.photos ? plural(d.photos, 'photo') : 'No photos yet')),
      photos.length ? h('ul', {class: 'plain photos'}, photos.map(p => photoRow(p, cropsFor(p.id), ctx))) : null);
  }));
}

/** The cards (API views) in list order (drawer, photo, box) from the reducer's state: the order "next card" walks. */
export function listOrder(state, cards) {
  const drawerAt = new Map(state.drawers.map((d, i) => [d.code, i]));
  const photoAt = new Map(state.photo_list.map(p => [p.id, p.number]));
  return [...cards].sort((a, b) => (drawerAt.get(a.drawerCode) ?? 1e9) - (drawerAt.get(b.drawerCode) ?? 1e9)
    || (photoAt.get(a.photoId) ?? 1e9) - (photoAt.get(b.photoId) ?? 1e9) || (a.box ?? 0) - (b.box ?? 0));
}
