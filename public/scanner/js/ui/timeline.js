// The batch IS the list (DESIGN-ROUND2 Concept A): drawers are dividers in one list, never pages of their own (v1 failure #17).
// Each photo is a row under its drawer; cards join the same list in slice 4.
import {h} from './dom.js';

const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;

/** One crop, whole, on a neutral mat (Chris's default picture style until he picks; BRIEF open question 1). */
function crop(c, i) {
  return h('li', {class: 'mat', 'data-empty': c.empty ? 'true' : null}, c.thumb,
    h('span', {class: 'mat-label'}, c.empty ? `Box ${i + 1} · Not a part?` : `Box ${i + 1}`));
}

function photoRow(p, crops) {
  return h('li', {class: 'photo-row', 'data-photo': p.id},
    h('p', {}, h('strong', {}, `Photo ${p.number}`), ` · ${plural(p.boxes, 'box', 'boxes')}`),
    crops ? h('ol', {class: 'plain mats', 'aria-label': `Boxes in photo ${p.number}`}, crops.map(crop)) : null);
}

/** cropsFor(photoId) gives this device's in-memory crops, or null (another device, or after a reload). */
export function timeline(state, cropsFor = () => null) {
  if (!state.drawers.length) return h('p', {class: 'muted', 'data-slot': 'no-drawers'}, 'No drawers yet.');
  return h('ol', {class: 'plain timeline', 'aria-label': 'Drawers in this batch'}, state.drawers.map(d => {
    const current = d.code === state.current_drawer;
    const photos = state.photo_list.filter(p => p.drawer === d.code);
    return h('li', {class: `divider${current ? ' divider-current' : ''}`, id: `drawer-${d.code.replace(/[^A-Z0-9_-]/g, '_')}`, 'data-drawer': d.code},
      h('div', {class: 'divider-head'},
        h('h3', {class: 'divider-name'}, 'Drawer ', h('span', {class: 'mono'}, d.code)),
        current ? h('span', {class: 'status status-open'}, 'Open now') : null,
        h('span', {class: 'muted'}, d.photos ? plural(d.photos, 'photo') : 'No photos yet')),
      photos.length ? h('ul', {class: 'plain photos'}, photos.map(p => photoRow(p, cropsFor(p.id)))) : null);
  }));
}
